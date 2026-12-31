import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { wrappedCsv, wrappedReport, wrappedText } from '../src/ops/wrapped';
import { type DeliverySummary } from '../src/services/DeliveryDiagnostics';
import { UsageLedger } from '../src/services/UsageLedger';

const auto: DeliverySummary = { mode: 'automatic', platform: 'x', outcome: 'confirmed', durationMs: 900, path: 'native' };
const manual: DeliverySummary = { mode: 'manual', platform: 'youtube', outcome: 'timeout', durationMs: 12_000, cache: 'miss' };

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'linky-wrapped-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'usage-daily');
  await mkdir(directory);
  return { directory, root };
}

test('Wrapped selects one UTC year, ranks calls separately from previews, preserves ties and shows partial months', async t => {
  const { directory } = await setup(t);
  let wall = Date.parse('2027-01-02T23:50Z');
  const usage = new UsageLedger({ directory, now: () => wall });
  usage.sample(); usage.call('slash.fix'); usage.call('button.youtube-stats'); usage.delivery(auto); usage.delivery(manual);
  wall = Date.parse('2027-01-03T23:50Z');
  usage.sample(); usage.call('slash.fix'); usage.call('message.fix'); usage.delivery(auto); usage.delivery(manual);
  wall = Date.parse('2027-02-01T00:00Z');
  usage.sample(); usage.call('slash.help'); usage.delivery({ ...auto, outcome: 'partial' });
  wall = Date.parse('2027-02-02T00:00Z');
  usage.sample();
  wall = Date.parse('2028-01-01T00:01Z');
  usage.sample(); usage.call('slash.prompt');
  await usage.close();
  const report = await wrappedReport(directory, 2027, wall);
  assert.equal(report.from, '2027-01-01');
  assert.equal(report.through, '2027-12-31');
  assert.equal(report.privateExportExpires, '2029-01-01');
  assert.equal(report.inProgress, false);
  assert.equal(report.days.length, 365);
  assert.equal(report.coverage.observedDays, 4);
  assert.equal(report.coverage.sampledSlots, 4);
  assert.equal(report.coverage.elapsedSlots, 365 * 96);
  assert.equal(report.coverage.missingDays.length, 361);
  assert.equal(report.coverage.partialDays.length, 4);
  const { totals } = report;
  assert.ok(totals);
  assert.equal(totals.calls, 5);
  assert.equal(totals.attempts, 5);
  assert.equal(totals.confirmed, 2);
  assert.deepEqual(totals.actions, { 'slash.fix': 2, 'button.youtube-stats': 1, 'message.fix': 1, 'slash.help': 1 });
  assert.equal(Object.keys(totals.actions)[0], 'slash.fix');
  assert.deepEqual(totals.callsByKind, { slash: 3, message: 1, button: 1 });
  assert.deepEqual(totals.platforms, { x: 3, youtube: 2 });
  assert.deepEqual(totals.confirmedByPlatform, { x: 2 });
  assert.deepEqual(totals.byPlatform.x, { modes: { automatic: 3 }, outcomes: { confirmed: 2, partial: 1 } });
  assert.deepEqual(totals.byPlatform.youtube, { modes: { manual: 2 }, outcomes: { timeout: 2 } });
  assert.deepEqual(totals.modes, { automatic: 3, manual: 2 });
  assert.deepEqual(totals.outcomes, { confirmed: 2, timeout: 2, partial: 1 });
  assert.deepEqual(totals.paths, { native: 3, unknown: 2 });
  assert.deepEqual(totals.latency, { 'under-1s': 3, '10s-plus': 2 });
  assert.deepEqual(totals.cache, { miss: 2, unknown: 3 });
  assert.deepEqual(totals.peakCalls, { count: 2, days: ['2027-01-02', '2027-01-03'] });
  assert.deepEqual(totals.peakAttempts, totals.peakCalls);
  assert.equal(report.months.length, 12);
  assert.equal(report.months[0].totals?.calls, 4);
  assert.equal(report.months[1].totals?.attempts, 1);
  assert.deepEqual(report.months[1].totals?.byPlatform.x.outcomes, { partial: 1 });
  assert.equal(report.months[2].totals, null);
  const text = wrappedText(report);
  assert.match(text, /2 confirmed out of 5 finalized preview attempts/);
  assert.match(text, /^x\s+3\s+3\s+0\s+2$/m);
  assert.match(text, /^youtube\s+2\s+0\s+2\s+0$/m);
  assert.match(text, /2027-01-02, 2027-01-03/);
  assert.match(text, /2027-03\s+0\/31\s+unknown/);
  assert.doesNotMatch(text, /slash.prompt/);
  const csv = wrappedCsv(report);
  assert.match(csv, /2027-01-01,missing,0,96,,\r\n/);
  assert.match(csv, /2027-01-02,partial,1,96,attempt.manual.youtube.timeout,1\r\n/);
  assert.match(csv, /2027-02-02,partial,1,96,,0\r\n/);
  assert.doesNotMatch(csv, /2028|prompt/);
  assert.equal((await wrappedReport(directory, 2028, wall)).totals?.calls, 1);
});

test('the platform table keeps manual and automatic attempts together without attributing another platform’s confirmations', async t => {
  const { directory } = await setup(t);
  const now = () => Date.parse('2027-01-01T11:10:00Z');
  const usage = new UsageLedger({ directory, now });
  usage.delivery({ ...auto, platform: 'youtube' });
  usage.delivery(manual);
  usage.delivery({ ...manual, platform: 'x', outcome: 'partial' });
  await usage.close();
  const report = await wrappedReport(directory, 2027, now());
  assert.deepEqual(report.totals?.byPlatform.youtube, { modes: { automatic: 1, manual: 1 }, outcomes: { confirmed: 1, timeout: 1 } });
  assert.deepEqual(report.totals?.byPlatform.x, { modes: { manual: 1 }, outcomes: { partial: 1 } });
  assert.match(wrappedText(report), /^youtube\s+2\s+1\s+1\s+1$/m);
  assert.match(wrappedText(report), /^x\s+1\s+0\s+1\s+0$/m);
});

test('the report distinguishes no data, quiet dates, leap years, elapsed slots and future observations', async t => {
  const { directory } = await setup(t);
  const now = Date.parse('2028-02-29T00:01Z');
  const empty = await wrappedReport(directory, 2028, now);
  assert.equal(empty.coverage.elapsedSlots, 59 * 96 + 1);
  assert.equal(empty.coverage.elapsedDays, 60);
  assert.equal(empty.totals, null);
  assert.match(wrappedText(empty), /Usage is unknown/);
  assert.equal((await readdir(directory)).length, 0);
  const file = join(directory, '2028-02-29.json');
  const quiet = { day: '2028-02-29', version: 1, samples: [0], counts: {} };
  await writeFile(file, JSON.stringify(quiet));
  const observed = await wrappedReport(directory, 2028, now);
  assert.equal(observed.days.at(-1)?.status, 'sampled');
  assert.equal(observed.totals?.calls, 0);
  assert.equal(observed.totals?.peakCalls, null);
  assert.equal(observed.inProgress, true);
  await writeFile(file, JSON.stringify({ ...quiet, samples: [1] }));
  assert.deepEqual((await wrappedReport(directory, 2028, now)).coverage.unreadableDays, ['2028-02-29']);
  const jan = Date.parse('2029-01-01T00:00Z');
  assert.equal((await wrappedReport(directory, 2028, jan)).days.length, 366);
  await assert.rejects(wrappedReport(directory, 2027, jan), /unsupported_year/);
  await assert.rejects(wrappedReport(directory, 2030, jan), /unsupported_year/);
});

test('untrusted, truncated and oversized snapshots cannot leak strings or create false zeroes in any format', async t => {
  const { directory } = await setup(t);
  const source = JSON.stringify({ day: '2027-01-01', version: 1, samples: [0], counts: { '=PRIVATE()': 5 } });
  await writeFile(join(directory, '2027-01-01.json'), source);
  await writeFile(join(directory, '2027-01-02.json'), '{');
  await writeFile(join(directory, '2027-01-03.json'), 'PRIVATE'.repeat(12_000));
  await writeFile(join(directory, '2027-01-04.json'), JSON.stringify({ day: '2027-01-04', version: 1, samples: [0],
    counts: { 'call.message.fix': 2 }, userId: 'PRIVATE' }));
  await writeFile(join(directory, '2027-01-05.json'), JSON.stringify({ day: '2027-01-05', version: 1, samples: [0],
    counts: { 'call.slash.help': 1 } }));
  const report = await wrappedReport(directory, 2027, Date.parse('2027-01-05T00:01Z'));
  assert.deepEqual(report.coverage.unreadableDays, ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']);
  assert.equal(report.totals?.calls, 1);
  assert.match(wrappedCsv(report), /2027-01-01,unreadable,0,96,,\r\n/);
  for (const output of [wrappedText(report), wrappedCsv(report), JSON.stringify(report)])
    assert.doesNotMatch(output, /PRIVATE|userId|call.message.fix/);
  assert.equal(await readFile(join(directory, '2027-01-01.json'), 'utf8'), source);
});

test('built operator CLI reads only its private directory and exports clean JSON or CSV without a token', async t => {
  const { directory, root } = await setup(t);
  const year = new Date().getUTCFullYear() - 1;
  const day = year + '-01-01';
  const run = (...args: string[]) => spawnSync(process.execPath, ['dist/ops/wrapped.js', '--year', String(year), ...args], {
    encoding: 'utf8', env: { LINK_SETTINGS_PATH: join(root, 'servers.json') },
  });
  const empty = run('--json');
  assert.equal(empty.status, 1);
  assert.equal(JSON.parse(empty.stdout).totals, null);
  await writeFile(join(directory, day + '.json'), JSON.stringify({ version: 1, day, samples: [0], counts: { 'call.slash.help': 3 } }));
  const json = run('--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).totals.calls, 3);
  const csv = run('--csv', '--directory', directory);
  assert.equal(csv.status, 0);
  assert.match(csv.stdout, /^day_utc,coverage,sampled_quarters,elapsed_quarters,metric,count\r\n/);
  assert.ok(csv.stdout.includes(day + ',partial,1,96,call.slash.help,3'));
  assert.equal(run('--json', '--csv').status, 2);
  const invalid = run('--private-value');
  assert.equal(invalid.status, 2);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /private-value/);
  assert.equal(run('--year', '2000').status, 2);
  await writeFile(join(directory, day + '.json'), 'broken');
  const unreadable = run('--json');
  assert.equal(unreadable.status, 1);
  assert.deepEqual(JSON.parse(unreadable.stdout).coverage.unreadableDays, [day]);
});
