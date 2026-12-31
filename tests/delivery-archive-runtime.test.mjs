import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';

test('production image saves private measurements and runs the operator report without npm or network', {
  skip: process.env.LINKY_ARCHIVE_RUNTIME_TEST !== 'true',
}, async () => {
  assert.notEqual(process.getuid(), 0);
  const directory = await mkdtemp('/app/data/archive-smoke-');
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { DeliveryArchive } = require('./dist/services/DeliveryArchive.js');
  const archive = new DeliveryArchive({ directory });
  try {
    await archive.ready;
    assert(archive.record({ id: 'd4c5030e-9fb3-48a7-98f1-911e14f56743', startedAt: Date.now(),
      platform: 'instagram', mode: 'automatic', path: 'native', outcome: 'confirmed', durationMs: 750,
      stages: [{ stage: 'preview', outcome: 'ok', durationMs: 500 }],
      requesterId: '111111111111111111', sourceUrl: 'https://example.invalid/private-source',
      caption: 'Never archive this sample caption' }));
    assert(await archive.close());
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    const files = await readdir(directory);
    assert(files.some(file => file.endsWith('.jsonl')));
    for (const file of files) {
      assert.equal((await stat(join(directory, file))).mode & 0o777, 0o600);
      const content = await readFile(join(directory, file), 'utf8');
      assert(!/111111111111111111|private-source|sample caption|requesterId|sourceUrl/.test(content));
    }
    const output = execFileSync(process.execPath, ['ops/delivery-archive-report.mjs',
      '--directory', directory, '--days', '7', '--json'], { encoding: 'utf8', timeout: 10_000 });
    const report = JSON.parse(output);
    assert.equal(report.scope, 'operator-local-archive');
    assert.equal(report.confirmation.confirmed, 1);
    assert.equal(report.confirmation.denominator, 1);
    assert.equal(report.confirmation.playbackVerified, false);
    assert(!/d4c5030e|111111111111111111|private-source|sample caption/.test(output));
  } finally {
    await archive.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('production image writes a private Wrapped snapshot and exports it without credentials or npm', {
  skip: process.env.LINKY_ARCHIVE_RUNTIME_TEST !== 'true',
}, async () => {
  assert.notEqual(process.getuid(), 0);
  const root = await mkdtemp('/app/data/wrapped-smoke-');
  const directory = join(root, 'usage-daily');
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { UsageLedger } = require('./dist/services/UsageLedger.js');
  const year = new Date().getUTCFullYear() - 1;
  const ledger = new UsageLedger({ directory, now: () => Date.UTC(year, 0, 1) });
  try {
    ledger.sample();
    ledger.call('slash.fix');
    ledger.delivery({ platform: 'linkedin', mode: 'manual', outcome: 'confirmed', durationMs: 420, path: 'explicit' });
    assert(await ledger.close());
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(join(directory, year + '-01-01.json'))).mode & 0o777, 0o600);
    const run = format => execFileSync(process.execPath, ['dist/ops/wrapped.js', '--year', String(year), format], {
      env: { LINK_SETTINGS_PATH: join(root, 'servers.json') }, encoding: 'utf8', timeout: 10_000,
    });
    const report = JSON.parse(run('--json'));
    assert.equal(report.totals.actions['slash.fix'], 1);
    assert.equal(report.totals.confirmedByPlatform.linkedin, 1);
    assert.equal(report.coverage.observedDays, 1);
    assert.match(run('--csv'), /attempt\.manual\.linkedin\.confirmed,1/);
  } finally {
    await ledger.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('production image privately restores and deletes an encrypted opt-in without contributing personal data to a report', {
  skip: process.env.LINKY_ARCHIVE_RUNTIME_TEST !== 'true',
}, async () => {
  assert.notEqual(process.getuid(), 0);
  const root = await mkdtemp('/app/data/recap-smoke-');
  const directory = join(root, 'wrapped-accounts');
  const file = join(directory, 'accounts.enc');
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { PersonalWrapped } = require('./dist/services/PersonalWrapped.js');
  const { WrappedSnapshot } = require('./dist/services/WrappedSnapshot.js');
  const key = randomBytes(32).toString('hex');
  const id = '111111111111111111';
  let now = Date.parse('2026-12-31T23:59:59Z');
  const options = { directory, key, now: () => now };
  let store = new PersonalWrapped(options);
  try {
    await store.ready;
    assert.equal(store.view(id, 2026).status, 'inactive');
    assert(await store.enable(id));
    store.call(id, 'slash.fix');
    const finish = store.begin(id, 'manual');
    now += 1000;
    finish(true);
    assert(await store.close());
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const data = await readFile(file);
    assert(!data.includes(id) && !data.includes('confirmed') && !data.includes('2026-12-31'));
    assert.deepEqual(await readdir(root), ['wrapped-accounts']);
    store = new PersonalWrapped(options);
    await store.ready;
    assert.equal(store.view(id, 2026).totals.slash, 1);
    assert.equal(store.view(id, 2027).totals.confirmed, 1);
    assert(await store.remove(id));
    const codec = new WrappedSnapshot(key);
    assert.equal(codec.open(await readFile(file), '2027-01-01').size, 0);
  } finally {
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
});
