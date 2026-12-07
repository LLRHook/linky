import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { buildSupportSnapshot, corpusCoverage, recognitionObservations, renderSupportSnapshot,
  runSupportReport, validateObservations } from '../ops/preview-support-report.mjs';

const corpus = [{ source: 'https://x.com/jack/status/20', expect: 'text' }];
const observation = (extra = {}) => ({ date: '2026-12-01', stage: 'metadata', provider: 'fixupx', shape: 'text',
  attempted: 2, observed: 2, complete: true, controlled: true, ...extra });
const snapshot = records => buildSupportSnapshot(corpus, records, { asOf: '2026-12-07' });
const cell = (report, stage = 'metadata', client) => report.rows.find(row => row.provider === 'fixupx' && row.stage === stage && row.client === client);

test('fresh, boundary and stale observations retain dates and counts with a strict 14-day review window', () => {
  for (const [date, status] of [['2026-12-01', 'Observed'], ['2026-11-23', 'Observed'], ['2026-11-22', 'Unknown']]) {
    const report = snapshot([observation({ date })]);
    assert.deepEqual(cell(report), { date, stage: 'metadata', provider: 'fixupx', shape: 'text', attempted: 2, observed: 2, status });
    assert.match(renderSupportSnapshot(report), new RegExp(`\\| ${date} \\| metadata \\| fixupx \\| text \\| 2 / 2 \\| - \\| ${status}`));
  }
});

test('missing, zero-sample, incomplete and uncontrolled cells are Unknown while a failed controlled sample stays local', () => {
  for (const change of [{ attempted: 0, observed: 0 }, { complete: false }, { controlled: false }]) {
    assert.equal(cell(snapshot([observation(change)])).status, 'Unknown');
  }
  assert.equal(cell(snapshot([])).status, 'Unknown'); assert.equal(cell(snapshot([])).date, null);
  const failed = snapshot([observation({ observed: 1 })]);
  assert.equal(cell(failed).status, 'Failed');
  assert.equal(cell(failed, 'client-playback', 'desktop').status, 'Unknown');
  const markdown = renderSupportSnapshot(failed);
  assert(!/\b(?:uptime|outage|SLA|green|healthy)\b|\d\s*%/i.test(markdown));
});

test('partial coverage enumerates missing clients and stages and never upgrades metadata into playback', () => {
  const report = snapshot([observation(), observation({ stage: 'client-playback', client: 'desktop', attempted: 1, observed: 1 })]);
  assert.equal(cell(report, 'client-playback', 'desktop').status, 'Observed');
  assert.equal(cell(report, 'client-playback', 'ios').status, 'Unknown');
  assert.equal(cell(report, 'client-playback', 'android').status, 'Unknown');
  assert.equal(cell(report, 'discord').status, 'Unknown');
  const markdown = renderSupportSnapshot(report);
  assert.match(markdown, /Coverage gaps:.*discord: 2 Unknown cells/);
  assert.match(markdown, /Coverage gaps:.*client-playback\/ios: 2 Unknown cells/);
  assert.match(markdown, /Coverage gaps:.*client-playback\/android: 2 Unknown cells/);
  assert(!/overall|badge|\d\s*%/i.test(markdown));
});

test('offline recognition exercises the actual rewrite/article/bypass layers without resolving shares', () => {
  const samples = [...corpus, { source: 'https://x.com/jack/status/20 !nolinky', expect: 'text' },
    { source: 'https://www.nasa.gov/news/public-story/', expect: 'text' },
    { source: 'https://www.facebook.com/share/r/1DTK3shLVM/', expect: 'video' },
    { source: 'https://www.tiktok.com/t/ZTU7oFukc/', expect: 'video' }];
  const rows = recognitionObservations(samples, '2026-12-07');
  assert.deepEqual(rows.map(row => [row.provider, row.shape, row.attempted, row.observed]), [
    ['article-metadata', 'article', 1, 1], ['facebed', 'share', 1, 1], ['fixupx', 'text', 1, 1], ['fixvx', 'text', 1, 1], ['none', 'suppression', 1, 1], ['tnktok', 'share', 1, 1] ]);
  assert(corpusCoverage(samples).length > 0);
  const report = buildSupportSnapshot(samples, rows, { asOf: '2026-12-07' });
  assert.equal(cell(report, 'recognition').status, 'Observed');
  assert.equal(cell(report).status, 'Unknown');
  // Unrecognized corpus URLs must produce a failing recognition row rather than disappearing.
  const unrecognizedCorpus = [{ source: 'https://x.com/not-a-post', expect: 'text' }];
  const unrecognizedRows = recognitionObservations(unrecognizedCorpus, '2026-12-07');
  assert.deepEqual(unrecognizedRows.map(row => [row.provider, row.shape, row.attempted, row.observed]), [['none', 'text', 1, 0]]);
  const unrecognizedReport = buildSupportSnapshot(unrecognizedCorpus, unrecognizedRows, { asOf: '2026-12-07' });
  assert.equal(unrecognizedReport.rows.find(row => row.stage === 'recognition')?.status, 'Failed');
});

test('public boundary rejects private identifiers and free text in every field, including rendering and CLI errors', async () => {
  const privateValues = ['1'.repeat(18), 'https://customer.example/private-post', 'synthetic.secret.credential', 'guild-private', 'quota:12'];
  for (const value of privateValues) {
    for (const field of ['provider', 'shape', 'stage', 'client', 'date', 'attempted', 'observed', 'complete', 'controlled']) {
      assert.throws(() => validateObservations([observation({ [field]: value })]), /invalid_public_observation/);
    }
    for (const key of ['guildId', 'channelId', 'customerUrl', 'token', 'quota', 'rawDelivery', 'note']) {
      assert.throws(() => snapshot([observation({ [key]: value })]), /invalid_public_observation/);
      const report = snapshot([observation()]); report.rows[0][key] = value;
      assert.throws(() => renderSupportSnapshot(report), /invalid_public_observation/);
    }
  }
  for (const bad of [{ date: '2026-02-30' }, { attempted: -1 }, { attempted: 1, observed: 2 }, { attempted: 1.5 },
    { stage: 'client-playback' }, { client: 'desktop' }, { date: '2026-12-08' }]) assert.throws(() => snapshot([observation(bad)]));
  assert.throws(() => snapshot([observation(), observation()]), /invalid_public_observation/);
  for (const change of [{ date: '2026-11-01' }, { date: null }, { date: '2026-12-08' }, { attempted: 0, observed: 0 }, { observed: 0 }]) {
    const report = snapshot([observation()]);
    Object.assign(cell(report), change, { status: 'Observed' });
    assert.throws(() => renderSupportSnapshot(report), /invalid_public_observation/);
  }
  let output = '';
  assert.equal(await runSupportReport(['--as-of', privateValues[1]], { write: value => { output += value; } }), 2);
  for (const value of privateValues) assert(!output.includes(value));
});

test('committed snapshot exactly matches reviewed observations and does not manufacture live results', async () => {
  const entries = JSON.parse(await readFile(new URL('../ops/preview-corpus.json', import.meta.url), 'utf8'));
  const records = JSON.parse(await readFile(new URL('../ops/preview-observations.json', import.meta.url), 'utf8'));
  const report = buildSupportSnapshot(entries, [...records, ...recognitionObservations(entries, '2026-12-07')], { asOf: '2026-12-07' });
  assert(report.rows.filter(row => row.status === 'Observed').every(row => ['recognition', 'metadata'].includes(row.stage)));
  assert(report.rows.filter(row => ['discord', 'client-playback'].includes(row.stage)).every(row => row.status === 'Unknown'));
  const docs = await readFile(new URL('../docs/provider-checks.md', import.meta.url), 'utf8');
  assert.equal(docs.split('<!-- support-snapshot:start -->')[1].split('<!-- support-snapshot:end -->')[0].replaceAll('\r\n', '\n').trim(), renderSupportSnapshot(report).trim());
  assert.equal(report.rows.find(row => row.provider === 'oginstagram' && row.shape === 'video' && row.stage === 'discord').date, '2026-11-18');
  assert.equal(report.rows.find(row => row.provider === 'tnktok' && row.shape === 'unavailable-share' && row.stage === 'metadata').status, 'Observed');
  for (const args of [['--as-of', '2026-12-07', '--recognition'], ['--as-of', '2026-12-07', '--recognition', '--json']]) {
    let output = '';
    assert.equal(await runSupportReport(args, { write: value => { output += value; } }), 0);
    assert(!/https?:\/\/|\b\d{17,20}\b|\b(?:token|quota|guildId|channelId|uptime|outage|SLA|green)\b|\d\s*%/i.test(output));
    if (args.includes('--json')) assert.deepEqual(JSON.parse(output), report);
    else assert.equal(output, renderSupportSnapshot(report));
  }
});


test('Pixiv support recognition uses its own identity without granting article or client evidence', () => {
  const entries = [
    { source: 'https://pixiv.net/en/artworks/124748386', expect: 'image' },
    { source: 'https://www.pixiv.net/users/1', expect: 'text' },
    { source: 'https://www.pixiv.net/novel/show.php?id=1', expect: 'text' },
  ];
  assert.deepEqual(corpusCoverage(entries), [
    { provider: 'none', shape: 'text', attempted: 2, observed: 0 },
    { provider: 'pixiv', shape: 'image', attempted: 1, observed: 1 },
  ]);
  const report = buildSupportSnapshot(entries, recognitionObservations(entries, '2026-12-07'), { asOf: '2026-12-07' });
  const pixiv = report.rows.filter(row => row.provider === 'pixiv');
  assert.equal(pixiv.find(row => row.stage === 'recognition').status, 'Observed');
  assert(pixiv.filter(row => row.stage !== 'recognition').every(row => row.status === 'Unknown'));
});
