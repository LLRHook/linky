import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { DeliveryDiagnostics, type DeliveryRecord, type DeliveryRequest, type DeliveryDiagnosticsOptions } from '../src/services/DeliveryDiagnostics';
import { handleDeliveryDetails } from '../src/services/DeliveryDetails';

const request: DeliveryRequest = { requesterId: '100000000000000001', channelId: '100000000000000002',
  guildId: '100000000000000003', mode: 'automatic', platform: 'erome' };
const stores = new Map<string, DeliveryDiagnostics[]>();
function createDiagnostics(options: DeliveryDiagnosticsOptions): DeliveryDiagnostics {
  const diagnostics = new DeliveryDiagnostics(options);
  stores.set(options.path, [...(stores.get(options.path) ?? []), diagnostics]);
  return diagnostics;
}

/** The attempt as the local history file holds it after a flush. */
async function saved(diagnostics: DeliveryDiagnostics, path: string, id: string): Promise<DeliveryRecord | undefined> {
  assert.equal(await diagnostics.flush(), true);
  return (JSON.parse(await readFile(path, 'utf8')).attempts as DeliveryRecord[]).find(record => record.id === id);
}

async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const directory = await mkdtemp(join(tmpdir(), 'linky-diagnostics-'));
  const path = join(directory, 'delivery.json');
  t.after(async () => {
    for (const diagnostics of stores.get(path) ?? []) await diagnostics.close();
    stores.delete(path);
    await rm(directory, { recursive: true, force: true });
  });
  return path;
}

test('discard automatically removes a persisted trace before restart without an explicit flush', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'L6-discard-restart-'));
  const path = join(directory, 'delivery.json');
  // Synchronous injected writes make the scheduled-write boundary deterministic, while load uses the real file.
  const write = async (target: string, content: string) => { writeFileSync(target, content); };
  const diagnostics = new DeliveryDiagnostics({ path, write });
  let restarted: DeliveryDiagnostics | undefined;
  t.after(async () => { await diagnostics.close(); await restarted?.close(); await rm(directory, { recursive: true, force: true }); });
  await diagnostics.ready;
  const trace = diagnostics.begin(request);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(await readFile(path, 'utf8')).attempts[0].id, trace.id, 'opened trace was already persisted');
  diagnostics.discard(trace.id);
  await new Promise<void>(resolve => setImmediate(resolve));
  restarted = new DeliveryDiagnostics({ path, write });
  await restarted.ready;
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).attempts, [], 'discarded no-op must not return as interrupted');
});

test('delivery spans are monotonic, overlap safely, finish once, and retain no input text', async t => {
  const path = await fixture(t);
  let mono = 100, wall = 100_000;
  const diagnostics = createDiagnostics({ path, monotonicNow: () => mono, wallNow: () => wall });
  const trace = diagnostics.begin({ ...request, secret: 'https://source.test/private-caption' } as DeliveryRequest);
  const download = trace.startStage('download');
  mono += 20;
  const inspect = trace.startStage('inspect', 0);
  wall += 20_000; mono += 10;
  inspect.finish(); download.finish(); download.finish('failed');
  trace.setPath('hosted-original');
  trace.finish('confirmed'); trace.finish('internal-failure');
  const details = await saved(diagnostics, path, trace.id);
  assert.equal(details?.durationMs, 30);
  assert.deepEqual(details?.stages, [
    { stage: 'inspect', itemIndex: 0, outcome: 'ok', durationMs: 10 },
    { stage: 'download', outcome: 'ok', durationMs: 30 },
  ]);
  const raw = await readFile(path, 'utf8');
  assert.doesNotMatch(raw, /source\.test|private-caption|secret/);
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  const restarted = createDiagnostics({ path, wallNow: () => wall });
  assert.equal((await saved(restarted, path, trace.id))?.outcome, 'confirmed');
});

test('pending attempts become interrupted after restart', async t => {
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path });
  const trace = diagnostics.begin(request);
  assert.equal((await saved(diagnostics, path, trace.id))?.outcome, undefined);
  const restarted = createDiagnostics({ path });
  await restarted.ready;
  assert.equal((await saved(restarted, path, trace.id))?.outcome, 'interrupted');
});

test('failed persistence never rejects delivery traces', async t => {
  const diagnostics = createDiagnostics({ path: await fixture(t), write: async () => { throw new Error('disk full'); } });
  const trace = diagnostics.begin(request);
  trace.startStage('publish').finish(); trace.finish('confirmed');
  assert.equal(await diagnostics.flush(), false);
});

test('a Details button from an earlier version answers privately and other buttons are left alone', async () => {
  const replies: unknown[] = [];
  const click = (customId: string) => handleDeliveryDetails({ customId,
    reply: async (value: unknown) => { replies.push(value); } } as unknown as ButtonInteraction);
  assert.equal(await click('linky:remove'), false);
  assert.deepEqual(replies, []);
  assert.equal(await click('linky:details:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), true);
  assert.deepEqual(replies, [{ content: 'Delivery details are no longer shown in Discord.',
    flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }]);
});

test('history is bounded by retention, count, bytes, and number of stages', async t => {
  const path = await fixture(t);
  let wall = 1_000;
  const diagnostics = createDiagnostics({ path, wallNow: () => wall, maxAttempts: 2, maxBytes: 2_000, retentionMs: 100 });
  const traces = [];
  for (let index = 0; index < 3; index++) {
    const trace = diagnostics.begin(request); traces.push(trace); wall++;
  }
  assert.equal(await saved(diagnostics, path, traces[0].id), undefined);
  assert.ok(await saved(diagnostics, path, traces[2].id));
  for (let index = 0; index < 500; index++) traces[2].startStage('download').finish();
  await diagnostics.flush();
  assert.ok((await stat(path)).size <= 2_000);
  wall += 100;
  diagnostics.begin(request).finish('confirmed');
  assert.equal(await saved(diagnostics, path, traces[2].id), undefined);
});

test('malformed or oversized diagnostics cannot block startup or restore arbitrary fields', async t => {
  const path = await fixture(t);
  for (const content of ['not json', 'x'.repeat(1_025), JSON.stringify({ version: 1, attempts: [{ id: 'bad' }] })]) {
    await writeFile(path, content);
    const diagnostics = createDiagnostics({ path, maxBytes: 1_024 });
    await diagnostics.ready;
    diagnostics.begin(request);
    assert.equal(await saved(diagnostics, path, 'bad'), undefined);
    await diagnostics.close();
  }
});

test('idle expiry is persisted without waiting for another delivery', async t => {
  const path = await fixture(t);
  let wall = 1_000;
  const diagnostics = createDiagnostics({ path, retentionMs: 15, wallNow: () => wall });
  const trace = diagnostics.begin(request);
  assert.ok(await saved(diagnostics, path, trace.id));
  wall += 20;
  await new Promise(resolve => setTimeout(resolve, 35));
  await diagnostics.flush();
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).attempts, []);
});

test('untrusted stage fields and excess overlapping spans are discarded before persistence', async t => {
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path });
  const trace = diagnostics.begin(request);
  const spans = Array.from({ length: 300 }, () => trace.startStage('download'));
  trace.startStage('private caption' as never).finish();
  trace.startStage('inspect', Number.NaN).finish();
  spans.forEach(span => span.finish());
  const record = await saved(diagnostics, path, trace.id);
  assert.equal(record?.stages.length, 96);
  assert.ok(record?.stages.every(span => span.stage === 'download'));
});

test('history keeps every non-ok stage outcome with its timing', async t => {
  let mono = 0;
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path, monotonicNow: () => mono });
  const trace = diagnostics.begin(request);
  trace.startStage('queue').finish('busy');
  for (const outcome of ['unavailable', 'unavailable', 'timeout', 'ok'] as const) {
    const span = trace.startStage('download'); mono += 250; span.finish(outcome);
  }
  trace.startStage('inspect').finish('cancelled');
  trace.startStage('store').finish('failed');
  trace.finish('unavailable');
  const record = (await saved(diagnostics, path, trace.id))!;
  assert.deepEqual(record.stages.map(({ stage, outcome, durationMs }) => [stage, outcome, durationMs]), [['queue', 'busy', 0],
    ['download', 'unavailable', 250], ['download', 'unavailable', 250], ['download', 'timeout', 250], ['download', 'ok', 250],
    ['inspect', 'cancelled', 0], ['store', 'failed', 0]]);
  assert.equal(record.outcome, 'unavailable');
});

test('finishing an attempt retains open spans with its finite outcome and ignores later completion', async t => {
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path, monotonicNow: (() => { let now = 0; return () => ++now; })() });
  for (const [outcome, expected] of [['discord-failure', 'failed'], ['timeout', 'timeout'], ['cancelled', 'cancelled'],
    ['unavailable', 'unavailable'], ['busy', 'busy'], ['confirmed', 'ok']] as const) {
    const trace = diagnostics.begin(request);
    const publish = trace.startStage('publish');
    const preview = trace.startStage('preview');
    trace.finish(outcome);
    publish.finish('ok'); preview.finish('ok'); trace.finish('confirmed');
    const record = (await saved(diagnostics, path, trace.id))!;
    assert.equal(record.outcome, outcome);
    assert.deepEqual(record.stages.map(stage => [stage.stage, stage.outcome]), [['publish', expected], ['preview', expected]]);
    assert.ok(record.stages.every(stage => stage.durationMs > 0));
  }
});

test('finishing a full set of open spans respects the same 96-span cap', async t => {
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path });
  const trace = diagnostics.begin(request);
  for (let index = 0; index < 200; index++) trace.startStage('download');
  trace.finish('timeout');
  trace.startStage('publish').finish();
  const record = (await saved(diagnostics, path, trace.id))!;
  assert.equal(record.stages.length, 96);
  assert.ok(record.stages.every(stage => stage.outcome === 'timeout'));
});

test('cache reuse persists independently of progress, and late cache callbacks cannot change finished attempts', async t => {
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path });
  const trace = diagnostics.begin(request);
  trace.setCache?.('miss'); trace.setCache?.('hit');
  trace.finish('confirmed'); trace.setCache?.('miss');
  assert.ok(await saved(diagnostics, path, trace.id));
  const restarted = createDiagnostics({ path });
  const record = (await saved(restarted, path, trace.id))!;
  assert.equal(record.cache, 'hit');
});

test('cache fields accept only the finite schema and never restore arbitrary input text', async t => {
  const path = await fixture(t);
  const diagnostics = createDiagnostics({ path });
  const trace = diagnostics.begin(request);
  trace.setCache?.('private-caption' as never);
  assert.equal((await saved(diagnostics, path, trace.id))?.cache, undefined);
  const snapshot = JSON.parse(await readFile(path, 'utf8'));
  snapshot.attempts[0].cache = 'https://source.example/private';
  await writeFile(path, JSON.stringify(snapshot));
  const restarted = createDiagnostics({ path });
  await restarted.ready;
  restarted.begin(request);
  assert.equal(await saved(restarted, path, trace.id), undefined);
});

test('a burst of full-span records keeps only the newest whole records within the exact byte budget', async t => {
  const maxBytes = 48_000;
  let wall = 1_000, snapshot = '';
  const diagnostics = createDiagnostics({ path: await fixture(t), maxBytes, wallNow: () => wall,
    write: async (_path, content) => { snapshot = content; } });
  await diagnostics.ready;
  const ids: string[] = [];
  for (let index = 0; index < 120; index++) {
    const trace = diagnostics.begin(request); ids.push(trace.id);
    for (let stage = 0; stage < 96; stage++) trace.startStage('download').finish();
    trace.finish('confirmed'); wall++;
  }
  await diagnostics.flush();
  const records = JSON.parse(snapshot).attempts as { id: string; stages: unknown[] }[];
  assert.ok(records.length > 1 && records.length < ids.length);
  assert.deepEqual(records.map(record => record.id), ids.slice(-records.length));
  assert.ok(records.every(record => record.stages.length === 96));
  assert.ok(Buffer.byteLength(snapshot) <= maxBytes);
  assert.ok(Buffer.byteLength(snapshot) + Buffer.byteLength(JSON.stringify(records[0])) + 1 > maxBytes,
    'The newest whole record that fits should not be discarded');
});

test('intermediate stage updates coalesce without extra disk writes while finish persists them in order', async t => {
  let writes = 0, snapshot = '';
  let wall = 2_000;
  const diagnostics = createDiagnostics({ path: await fixture(t), wallNow: () => wall,
    write: async (_path, content) => { writes++; snapshot = content; } });
  await diagnostics.ready;
  const newer = diagnostics.begin(request);
  await new Promise<void>(resolve => setImmediate(resolve));
  const afterBegin = writes;
  assert.equal(afterBegin, 1);

  newer.setPath('native');
  newer.setCache?.('miss');
  newer.startStage('publish').finish('ok');
  newer.startStage('ownership').finish('ok');
  newer.startStage('preview').finish('ok');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(writes, afterBegin, 'intermediate stage updates must not trigger redundant full-file writes');

  // Out-of-order startedAt exercises fallback sorting alongside the per-record JSON cache.
  wall = 1_500;
  const older = diagnostics.begin(request);
  newer.finish('confirmed');
  await diagnostics.flush();
  const attempts = JSON.parse(snapshot).attempts as { id: string; stages: { stage: string }[]; path?: string; outcome?: string }[];
  assert.deepEqual(attempts.map(a => a.id), [older.id, newer.id]);
  assert.deepEqual(attempts[1].stages.map(s => s.stage), ['publish', 'ownership', 'preview']);
  assert.equal(attempts[1].path, 'native');
  assert.equal(attempts[1].outcome, 'confirmed');
});

test('a message finds its own attempts however late, unfinished ones included, and never another message', async t => {
  let now = 1_000_000;
  const path = await fixture(t), diagnostics = createDiagnostics({ path, wallNow: () => now });
  const MESSAGE = '100000000000000005', find = (id = MESSAGE) => diagnostics.attemptsFor(id, request.channelId);
  for (let index = 0; index < 6; index++) diagnostics.begin({ ...request, messageId: `10000000000000001${index}` }).finish('confirmed');
  assert.deepEqual(find(), [], 'an automatic attempt for another message is not a guess');
  diagnostics.begin({ ...request, messageId: MESSAGE }).finish('confirmed');
  now += 3_600_000;
  diagnostics.begin({ ...request, messageId: MESSAGE });
  assert.deepEqual(find().map(attempt => attempt.outcome), ['confirmed', 'unfinished']);
  assert.deepEqual(diagnostics.attemptsFor(MESSAGE, '100000000000000003'), []);
  for (const attempt of find()) assert(!('id' in attempt || 'startedAt' in attempt));
  assert(!/1000000000000000/.test(JSON.stringify(find())), 'no identity is copied');
});

test('report summaries match an exact in-memory command, never a nearby post or command', async t => {
  const path = await fixture(t), diagnostics = createDiagnostics({ path, wallNow: () => 1_000_000 });
  const id = '100000000000000005', command = { id: '100000000000000006', userId: request.requesterId };
  const other = '100000000000000009';
  const trace = diagnostics.begin({ ...request, mode: 'manual', interactionId: command.id });
  trace.finish('unavailable');
  diagnostics.begin({ ...request, mode: 'manual', interactionId: other }).finish('confirmed');
  assert.deepEqual(diagnostics.attemptsFor(id, request.channelId), []);
  assert.deepEqual(diagnostics.attemptsFor(id, other, command), []);
  assert.deepEqual(diagnostics.attemptsFor(id, request.channelId, { ...command, userId: other }), []);
  const summaries = diagnostics.attemptsFor(id, request.channelId, command);
  assert.deepEqual(summaries.map(item => item.outcome), ['unavailable']);
  assert(!('id' in summaries[0] || 'startedAt' in summaries[0]));
  assert(!JSON.stringify(summaries).includes(trace.id));
  await diagnostics.close();
  assert(!(await readFile(path, 'utf8')).includes(command.id));
  const restarted = createDiagnostics({ path, wallNow: () => 1_000_000 });
  await restarted.ready;
  assert.deepEqual(restarted.attemptsFor(id, request.channelId, command), []);
});

test('expired diagnostics never enter a new report or restart backfill', async t => {
  let now = 1_000_000;
  const path = await fixture(t), options = { path, wallNow: () => now, retentionMs: 100 };
  const diagnostics = createDiagnostics(options), messageId = '100000000000000005';
  diagnostics.begin({ ...request, messageId }).finish('confirmed');
  await diagnostics.flush();
  now += 100;
  assert.deepEqual(diagnostics.attemptsFor(messageId, request.channelId), []);
  const archived: unknown[] = [];
  const restarted = createDiagnostics({ ...options, archive: { record(value) { archived.push(value); return true; } } });
  await restarted.ready;
  assert.deepEqual(archived, []);
  await restarted.flush();
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).attempts, []);
});
