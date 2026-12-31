import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { atomicWrite } from '../src/services/AtomicWrite';
import { createDeliveryAttempt, deliveryLabels } from '../src/services/DeliveryAttempt';
import { ARTICLE_SOURCES } from '../src/services/DeliveryContext';
import { DeliveryDiagnostics, type DeliverySummary } from '../src/services/DeliveryDiagnostics';
import { attemptKeys, isUsageDay, readUsageDay, utcDate } from '../src/services/UsageCounts';
import { UsageLedger } from '../src/services/UsageLedger';

const day = '2027-01-02';
const now = () => Date.parse(day + 'T00:20:10Z');
const summary: DeliverySummary = { mode: 'automatic', platform: 'instagram', outcome: 'confirmed',
  path: 'attachment', cache: 'hit', durationMs: 2_390 };

async function temp(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'linky-usage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return join(root, 'usage-daily');
}

test('only daily, fixed categories and readiness slots survive a restart, even with extra event fields', async t => {
  const directory = await temp(t);
  const privateValue = 'https://secret.example/123456789012345678';
  const ledger = new UsageLedger({ directory, now });
  ledger.sample(); ledger.sample();
  ledger.call('slash.fix'); ledger.call('button.youtube-stats'); ledger.call(privateValue as never);
  const source = { ...summary, requesterId: privateValue, content: privateValue, url: privateValue };
  ledger.delivery(source);
  ledger.delivery({ ...summary, platform: privateValue as never });
  ledger.delivery({ ...summary, mode: privateValue as never });
  ledger.delivery({ ...summary, outcome: privateValue as never });
  assert.equal(await ledger.close(), true);
  ledger.call('slash.fix');
  const file = join(directory, day + '.json');
  const original = await readFile(file, 'utf8');
  assert.doesNotMatch(original, /secret|123456|requesterId|content|url|2390/);
  assert.deepEqual(JSON.parse(original), { day, version: 1, samples: [1], counts: {
    'call.slash.fix': 1, 'call.button.youtube-stats': 1, 'attempt.automatic.instagram.confirmed': 1,
    'cache.hit': 1, 'path.attachment': 1, 'latency.1-to-3s': 1,
  } });
  if (process.platform !== 'win32') {
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    await chmod(directory, 0o755);
  }
  const restarted = new UsageLedger({ directory, now });
  restarted.sample(); restarted.call('slash.fix');
  await Promise.all([restarted.flush(), restarted.flush(), restarted.close()]);
  const restored = await readUsageDay(directory, day);
  assert.deepEqual(restored.samples, [1]);
  assert.equal(restored.counts['call.slash.fix'], 2);
  assert.equal(restored.counts['attempt.automatic.instagram.confirmed'], 1);
  if (process.platform !== 'win32') assert.equal((await stat(directory)).mode & 0o777, 0o700);
});

test('a live finish counts once, archive replay, interrupted restoration and discarded work count zero times', async t => {
  const directory = await temp(t);
  const ledger = new UsageLedger({ directory, now });
  const path = join(directory, '..', 'diagnostics.json');
  const request = { requesterId: '710000000000000001', channelId: '710000000000000002', guildId: '710000000000000003',
    mode: 'manual', platform: 'youtube' } as const;
  const seen: DeliverySummary[] = [];
  const onFinalized = (entry: DeliverySummary) => { seen.push(entry); ledger.delivery(entry); };
  const diagnostics = new DeliveryDiagnostics({ path, onFinalized, monotonicNow: () => 7,
    archive: { record() { throw Error('unavailable'); } } });
  await diagnostics.ready;
  const trace = diagnostics.begin(request);
  trace.setCache?.('miss'); trace.setPath('explicit'); trace.finish('partial'); trace.finish('confirmed');
  const ignored = createDeliveryAttempt(request, diagnostics);
  ignored.discard(); ignored.close();
  diagnostics.begin(request);
  assert.equal(await diagnostics.close(), true);
  let archived = 0;
  const restarted = new DeliveryDiagnostics({ path, onFinalized, archive: { record() { archived++; return true; } } });
  await restarted.ready;
  await restarted.close();
  assert.equal(archived, 2);
  assert.deepEqual(seen, [{ mode: 'manual', platform: 'youtube', outcome: 'partial', durationMs: 0, path: 'explicit', cache: 'miss' }]);
  await ledger.close();
  assert.equal((await readUsageDay(directory, day)).counts['attempt.manual.youtube.partial'], 1);
  const failing = new DeliveryDiagnostics({ path, onFinalized() { throw Error('no storage'); } });
  await failing.ready;
  assert.doesNotThrow(() => failing.begin(request).finish('confirmed'));
  assert.equal(await failing.close(), true);
});

test('specialized article links get fixed Wrapped labels without changing the diagnostic platform or saving a host', async t => {
  const directory = await temp(t);
  const examples: Record<typeof ARTICLE_SOURCES[number], string> = {
    linkedin: 'https://www.linkedin.com/posts/turn-bold-engineering-ideas-into-real-world-ugcPost-7500720889349464064-tWFx/',
    'truth-social': 'https://truthsocial.com/@example/117497314507062631',
    mastodon: 'https://mastodon.social/@Mastodon/117746010667745733',
    leetify: 'https://leetify.com/public/match-details/0a1b2c3d-1111-4222-8333-444455556666/overview',
    myanimelist: 'https://myanimelist.net/manga/112/Name',
    'pdf-link': 'https://publisher.example.com/report.PDF?secret=untrusted',
  };
  const usage = new UsageLedger({ directory, now });
  const path = join(directory, '..', 'details.json');
  const diagnostics = new DeliveryDiagnostics({ path, onFinalized: value => usage.delivery(value) });
  await diagnostics.ready;
  for (const [label, url] of Object.entries(examples)) {
    const labels = deliveryLabels(url);
    assert.deepEqual(labels, { platform: 'articles', articleSource: label });
    const attempt = createDeliveryAttempt({ requesterId: '710000000000000001', channelId: '710000000000000002',
      mode: 'automatic', ...labels }, diagnostics);
    attempt.finish('confirmed'); attempt.close();
  }
  const generic = 'https://linkedin.unrelated.example.com/123';
  assert.deepEqual(deliveryLabels(generic), { platform: 'articles' });
  assert.deepEqual(deliveryLabels(examples.linkedin + ' ' + generic), { platform: 'articles', articleSource: 'mixed' });
  assert.deepEqual(deliveryLabels(examples.linkedin + ' https://x.com/test/status/13'), { platform: 'mixed' });
  await diagnostics.close();
  await usage.close();
  const { counts } = await readUsageDay(directory, day);
  for (const label of ARTICLE_SOURCES) assert.equal(counts['attempt.automatic.' + label + '.confirmed'], 1);
  assert.equal(counts['attempt.automatic.articles.confirmed'], undefined);
  assert.doesNotMatch(JSON.stringify(counts), /\.com|secret|https:|750072088/);
  const details = await readFile(path, 'utf8');
  assert.doesNotMatch(details, /articleSource|linkedin|secret|mastodon/);
  assert.equal(JSON.parse(details).attempts.filter((record: { platform: string }) => record.platform === 'articles').length,
    Object.keys(examples).length);
});

test('ready sampling and counting use UTC across a year change, pruning only expired snapshots', async t => {
  const directory = await temp(t);
  await mkdir(directory);
  for (const file of ['2025-12-31.json', '2026-01-01.json', '2026-02-31.json', 'notes.json', '2025-12-31.jsonl'])
    await writeFile(join(directory, file), '{}');
  let wall = Date.parse('2027-12-31T23:59:59.999Z');
  const ledger = new UsageLedger({ directory, now: () => wall });
  ledger.start(() => true);
  ledger.call('message.fix');
  assert.equal(await ledger.flush(), true);
  assert.deepEqual((await readdir(directory)).sort(), ['2025-12-31.jsonl', '2026-01-01.json', '2026-02-31.json', '2027-12-31.json', 'notes.json']);
  wall++;
  ledger.sample(); ledger.delivery(summary);
  await ledger.flush();
  assert.deepEqual((await readdir(directory)).sort(), ['2025-12-31.jsonl', '2026-02-31.json', '2027-12-31.json', '2028-01-01.json', 'notes.json']);
  const prior = await readUsageDay(directory, '2027-12-31');
  assert.deepEqual(prior.samples, [95]);
  assert.deepEqual(prior.counts, { 'call.message.fix': 1 });
  assert.deepEqual((await readUsageDay(directory, utcDate(wall))).samples, [0]);
  wall = Date.parse('2029-01-01T00:00:05Z');
  assert.equal(await ledger.close(), true);
  assert.equal((await readdir(directory)).includes('2027-12-31.json'), false);
  assert.equal((await readdir(directory)).includes('2028-01-01.json'), true);
});

test('only a ready client records a quiet period and repeated samples share a quarter-hour', async t => {
  const directory = await temp(t);
  let ready = false, wall = now();
  const ledger = new UsageLedger({ directory, now: () => wall });
  t.mock.timers.enable({ apis: ['setInterval'] });
  ledger.start(() => ready);
  await ledger.flush();
  assert.deepEqual(await readdir(directory), []);
  ready = true;
  t.mock.timers.tick(60_000);
  await ledger.flush();
  wall += 900_000; ready = false;
  t.mock.timers.tick(30_000);
  wall += 900_000; ready = true;
  t.mock.timers.tick(30_000);
  await ledger.close();
  assert.deepEqual(await readUsageDay(directory, day), { version: 1, day, samples: [1, 3], counts: {} });
});

test('dirty counts survive a failed post-rename sync and a call during an in-flight write without duplication', async t => {
  const directory = await temp(t);
  const warnings: string[] = [];
  let writes = 0;
  const ledger = new UsageLedger({ directory, now, onWarning: code => warnings.push(code),
    write: async (path, content) => {
      await atomicWrite(path, content);
      if (++writes === 1) { ledger.call('message.fix'); throw Error('post-rename failure'); }
      if (writes === 2) ledger.call('message.fix');
    } });
  ledger.call('message.fix');
  assert.equal(writes, 0);
  assert.equal(await ledger.flush(), false);
  assert.equal(await ledger.flush(), true);
  const shutdown = ledger.close();
  assert.equal(ledger.close(), shutdown);
  assert.equal(await shutdown, true);
  assert.deepEqual(warnings, ['write_failed']);
  assert.equal(writes, 3);
  assert.equal((await readUsageDay(directory, day)).counts['call.message.fix'], 3);
});

test('corrupt or linked state is preserved, with bounded warnings and a retry after repair', async t => {
  const directory = await temp(t);
  const file = join(directory, day + '.json');
  await mkdir(directory);
  await writeFile(file, 'bad content');
  const warnings: string[] = [];
  const ledger = new UsageLedger({ directory, now, onWarning: code => { warnings.push(code); throw Error('logger failed'); } });
  ledger.call('slash.help');
  assert.equal(await ledger.flush(), false);
  assert.equal(await ledger.flush(), false);
  assert.equal(await readFile(file, 'utf8'), 'bad content');
  await writeFile(file, JSON.stringify({ day, version: 1, samples: [0], counts: { 'call.slash.help': 5 } }));
  const other = join(directory, 'other');
  await link(file, other);
  assert.equal(await ledger.flush(), false);
  await unlink(other);
  assert.equal(await ledger.close(), true);
  assert.deepEqual(warnings, ['read_failed']);
  assert.equal((await readUsageDay(directory, day)).counts['call.slash.help'], 6);
});

test('shutdown stays bounded during stalled I/O, and a broken volume cannot fill memory indefinitely', async t => {
  const directory = await temp(t);
  const warnings: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const ledger = new UsageLedger({ directory, now, write: () => blocked, closeTimeoutMs: 30,
    onWarning: code => warnings.push(code) });
  ledger.call('slash.help');
  assert.equal(await ledger.close(), false);
  release();
  await ledger.flush();
  await rm(directory, { recursive: true });
  await writeFile(directory, 'not a directory');
  let wall = now();
  const broken = new UsageLedger({ directory, now: () => wall, onWarning: code => warnings.push(code) });
  for (let n = 0; n < 20; n++) { broken.call('message.report'); wall += 86_400_000; }
  assert.equal(await broken.close(), false);
  assert.deepEqual(warnings, ['close_incomplete', 'buffer_full', 'write_failed']);
});

test('latency boundaries, unknown optional dimensions and malformed snapshots have closed schemas', () => {
  for (const [n, key] of [[0, 'under-1s'], [999, 'under-1s'], [1_000, '1-to-3s'], [2_999, '1-to-3s'],
    [3_000, '3-to-10s'], [9_999, '3-to-10s'], [10_000, '10s-plus'], [NaN, 'unknown']] as const)
    assert.equal(attemptKeys({ ...summary, durationMs: n }).at(-1), 'latency.' + key);
  assert.deepEqual(attemptKeys({ ...summary, path: 'secret' as never, cache: 'secret' as never }).slice(1, 3),
    ['path.unknown', 'cache.unknown']);
  const valid = { day, version: 1, samples: [2], counts: { 'call.slash.fix': 1 } };
  assert.ok(isUsageDay(valid, day));
  for (const corrupt of [{ id: 'private' }, { day: '2026-01-12' }, { version: 2 }, { samples: [1, 1] },
    { samples: [], counts: {} }, { samples: [-1] }, { samples: [96] }, { counts: { 'call.slash.fix': -1 } },
    { counts: { 'call.slash.fix': 1.2 } },
    { counts: { 'call.slash.fix': Number.MAX_SAFE_INTEGER } }, { counts: { 'attempt.manual.x.confirmed': 1 } },
    { counts: { 'call.slash.secret': 100 } }, { counts: { 'path.native': 1 } }])
    assert.equal(isUsageDay({ ...valid, ...corrupt }, day), false, JSON.stringify(corrupt));
});
