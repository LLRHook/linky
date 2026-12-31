import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { atomicWrite } from '../src/services/AtomicWrite';
import { DeliveryDiagnostics } from '../src/services/DeliveryDiagnostics';
import { PersonalWrapped } from '../src/services/PersonalWrapped';
import { albumDeliveryContext } from '../src/services/EromeAlbumSessions';
import { emptyTotals, MAX_ACCOUNTS, WrappedSnapshot, type WrappedRecords } from '../src/services/WrappedSnapshot';

const A = '111111111111111111', B = '222222222222222222';
const secret = () => randomBytes(32).toString('hex');
const start = Date.parse('2026-12-31T23:59:30Z');
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'linky-personal-'));
  const directory = join(root, 'wrapped-accounts'), file = join(directory, 'accounts.enc');
  const key = secret(), codec = new WrappedSnapshot(key);
  const options = { directory, key, now: () => start };
  const stores: PersonalWrapped[] = [];
  t.after(async () => {
    await Promise.all(stores.map(store => store.close()));
    await rm(root, { recursive: true, force: true });
  });
  async function create(changes: Partial<ConstructorParameters<typeof PersonalWrapped>[0]> = {}) {
    const store = new PersonalWrapped({ ...options, ...changes });
    stores.push(store);
    await store.ready;
    return store;
  }
  return { root, directory, file, key, codec, create };
}

test('commands start once, passive actions never enroll, and an encrypted stop survives restarts and expiry', async t => {
  const { create, codec, file } = await fixture(t);
  const store = await create();
  assert.equal(store.start('bogus'), false);
  store.call(A, 'message.fix');
  store.call(A, 'button.remove');
  assert.equal(store.begin(A, 'automatic'), undefined);
  assert.equal(store.view(A, 2026).status, 'inactive');
  assert(store.start(A));
  store.call(A, 'slash.fix');
  const done = store.begin(A, 'manual')!;
  assert(store.start(A));
  done(true);
  done(true);
  store.call(A, 'slash.wrapped');
  store.begin(A, 'automatic')!(false);
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31',
    totals: { ...emptyTotals(), slash: 1, manual: 1, confirmed: 1, automatic: 1 } });
  const pending = store.begin(A, 'automatic')!;
  const stopped = store.stop(A);
  assert.equal(store.start(A), false);
  assert.equal(store.begin(A, 'manual'), undefined);
  assert(await stopped);
  assert.deepEqual(store.view(A, 2026), { status: 'stopped' });
  assert.equal(store.start(A), false);
  assert(await store.enable(A));
  pending(true);
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31', totals: emptyTotals() });
  assert(await store.stop(A));
  assert(await store.stop(B)); // First request can be /wrapped off:true.
  assert(await store.close());
  const bytes = await readFile(file);
  for (const id of [A, B]) {
    assert(!bytes.includes(id));
    assert(!bytes.includes(codec.reference(id)));
  }
  assert.deepEqual([...codec.open(bytes, '2026-12-31')], [[codec.reference(A), null], [codec.reference(B), null]]);
  const again = await create({ now: () => Date.UTC(2030, 0, 1) });
  assert.equal(again.start(A), false);
  assert.equal(again.begin(B, 'automatic'), undefined);
  assert.equal(again.view(B, 2030).status, 'stopped');
  assert(await again.enable(A));
  assert(await again.remove(B)); // Verified offline full erasure.
  assert.equal(again.view(B, 2030).status, 'inactive');
  assert.equal(again.view(A, 2030).status, 'active');
  assert(await again.close());
  const records = codec.open(await readFile(file), '2030-01-01');
  assert.deepEqual([...records.keys()], [codec.reference(A)]);
  assert.deepEqual(records.get(codec.reference(A))?.years, { 2030: emptyTotals() });
});

test('earlier active snapshots keep both years and their original start on new command entry', async t => {
  const { create, file, directory, codec } = await fixture(t);
  const existing = { since: '2025-04-03', years: {
    2025: { ...emptyTotals(), button: 13 }, 2026: { ...emptyTotals(), manual: 5, confirmed: 3 },
  } };
  await mkdir(directory, { mode: 0o700 });
  await atomicWrite(file, codec.seal(new Map([[codec.reference(A), existing]])));
  const store = await create();
  assert(store.start(A));
  assert(store.start(B));
  assert(await store.stop(B));
  assert(await store.close());
  const rows = codec.open(await readFile(file), '2026-12-31');
  assert.deepEqual(rows.get(codec.reference(A)), existing);
  assert.equal(rows.get(codec.reference(B)), null);
});

test('uncertain stop and restart writes recover to off without claiming success or resetting a preference', async t => {
  const { create, file, codec } = await fixture(t);
  let fail = false;
  const store = await create({ write: async (path, data) => {
    await atomicWrite(path, data);
    if (fail) throw Error('sync');
  } });
  assert(store.start(A));
  store.call(A, 'slash.help');
  for (const change of ['stop', 'enable'] as const) {
    fail = true;
    assert.equal(await store[change](A), false);
    assert.equal(store.view(A, 2026).status, 'unavailable');
    assert.equal(store.start(A), false);
    assert.equal(store.begin(A, 'manual'), undefined);
    fail = false;
    assert(await store.flush());
    assert.equal(store.view(A, 2026).status, 'stopped');
    assert.equal(codec.open(await readFile(file), '2026-12-31').get(codec.reference(A)), null);
  }
});

test('only the active account accumulates annual first-party totals, with no raw IDs or activity log', async t => {
  const { create, file, directory, codec, key } = await fixture(t);
  const store = await create();
  store.call(A, 'slash.fix');
  assert.equal(store.begin(A, 'manual'), undefined);
  assert.equal(store.view(A, 2026).status, 'inactive');
  assert.equal(await store.enable('unknown'), false);
  assert.equal(await store.enable(A), true);
  assert.deepEqual(store.view(A, 2025), { status: 'active', since: '2026-12-31', totals: null });
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31', totals: emptyTotals() });
  store.call(A, 'slash.wrapped');
  store.call(A, 'slash.unknown' as never);
  store.call(B, 'slash.help');
  store.call(A, 'slash.fix');
  store.call(A, 'message.fix');
  store.call(A, 'button.copy-link');
  store.call(A, 'select.setup-mode');
  store.call(A, 'modal.report');
  const finish = store.begin(A, 'manual')!;
  finish(true); finish(false);
  store.begin(A, 'automatic')!(false);
  assert.equal(store.view(B, 2026).status, 'inactive');
  const totals = { slash: 1, message: 1, button: 1, select: 1, modal: 1, automatic: 1, manual: 1, confirmed: 1 };
  const expected = { status: 'active', since: '2026-12-31', totals };
  assert.deepEqual(store.view(A, 2026), expected);
  assert.equal(await store.close(), true);
  assert.deepEqual(await readdir(directory), ['accounts.enc']);
  const bytes = await readFile(file);
  for (const sensitive of [A, B, key, codec.reference(A), 'automatic', '2026', 'slash', 'report']) {
    if (sensitive.length >= 5) assert.equal(bytes.includes(Buffer.from(sensitive)), false);
  }
  if (process.platform !== 'win32') {
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  assert.deepEqual([...codec.open(bytes, '2026-12-31')], [[codec.reference(A), { since: '2026-12-31', years: { 2026: totals } }]]);
  const restarted = await create();
  assert.deepEqual(restarted.view(A, 2026), expected);
  assert.deepEqual(restarted.view(B, 2026), { status: 'inactive' });
  assert.equal(restarted.view(A, 2027).status, 'unavailable');
});

test('confirmed deletion stops counting immediately and a rejoin cannot claim in-flight previews from earlier consent', async t => {
  const { create, file, codec } = await fixture(t);
  const store = await create();
  await Promise.all([store.enable(A), store.enable(B)]);
  store.call(A, 'slash.help');
  store.call(B, 'button.remove');
  const finish = store.begin(A, 'automatic')!;
  const removing = store.remove(A);
  assert.equal(store.begin(A, 'manual'), undefined);
  assert.equal(await store.enable(A), false);
  assert.equal(await removing, true);
  assert.equal(store.view(A, 2026).status, 'inactive');
  assert.equal(codec.open(await readFile(file), '2026-12-31').has(codec.reference(A)), false);
  assert.equal(await store.enable(A), true);
  finish(true);
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31', totals: emptyTotals() });
  await store.remove(A);
  await store.close();
  const restarted = await create();
  assert.deepEqual(restarted.view(A, 2026), { status: 'inactive' });
  assert.deepEqual(restarted.view(B, 2026), { status: 'active', since: '2026-12-31', totals: { ...emptyTotals(), button: 1 } });
});

test('an opt-in that straddles midnight stores a consistent date and first year', async t => {
  const { create, codec, file } = await fixture(t);
  const jan1 = Date.UTC(2027, 0, 1);
  let now = jan1 - 10;
  const store = await create({ now: () => now++ });
  now = jan1 - 2;
  assert(await store.enable(A));
  const snapshot = await readFile(file);
  assert.doesNotThrow(() => codec.open(snapshot, '2027-01-01'));
  const account = codec.open(snapshot, '2027-01-01').get(codec.reference(A))!;
  assert.deepEqual(Object.keys(account.years), [account.since.slice(0, 4)]);
});

test('rollover counts by finalization year, expires old totals and drops inactive accounts without a user lookup', async t => {
  const { create, file, codec } = await fixture(t);
  let clock = start;
  const store = await create({ now: () => clock });
  await store.enable(A); await store.enable(B);
  store.call(A, 'slash.fix');
  const finish = store.begin(A, 'manual')!;
  clock = Date.parse('2027-01-01T00:00:00Z');
  finish(true);
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31', totals: { ...emptyTotals(), slash: 1 } });
  assert.deepEqual(store.view(A, 2027), { status: 'active', since: '2026-12-31', totals: { ...emptyTotals(), manual: 1, confirmed: 1 } });
  assert.deepEqual(store.view(B, 2027), { status: 'active', since: '2026-12-31', totals: emptyTotals() });
  await store.close();
  clock = Date.parse('2028-01-01T00:00:00Z');
  const next = await create({ now: () => clock });
  assert.equal(next.view(B, 2028).status, 'inactive');
  assert.equal(next.view(A, 2026).status, 'unavailable');
  const records = codec.open(await readFile(file), '2028-01-01');
  assert.equal(records.size, 1);
  assert.deepEqual(Object.keys(records.get(codec.reference(A))!.years), ['2027']);
  clock = Date.parse('2029-01-01T00:00:00Z');
  await next.flush();
  assert.equal(codec.open(await readFile(file), '2029-01-01').size, 0);
});

test('deletion of an account expiring during confirmation still waits for a durable write', async t => {
  for (const failFirst of [false, true]) {
    const { create, codec, file } = await fixture(t);
    let clock = start, fail = false;
    const store = await create({ now: () => clock, write: async (path, bytes) => {
      if (fail) throw Error('disk unavailable');
      await atomicWrite(path, bytes);
    } });
    assert(await store.enable(A));
    clock = Date.parse('2027-12-31T23:59:59Z');
    assert.equal(store.view(A, 2027).status, 'active');
    clock += 1_000;
    fail = failFirst;
    assert.equal(await store.remove(A), !failFirst);
    assert.equal(codec.open(await readFile(file), '2028-01-01').size, Number(failFirst));
    if (failFirst) {
      assert.equal(store.view(A, 2028).status, 'unavailable');
      fail = false;
      assert(await store.flush());
      assert.equal(store.view(A, 2028).status, 'inactive');
      assert.equal(codec.open(await readFile(file), '2028-01-01').size, 0);
    }
  }
});

test('a failed initial write does not enable enrollment or accept activity and a healthy restart can retry', async t => {
  const { create, file } = await fixture(t);
  const warnings: string[] = [];
  const broken = await create({ write: async () => { throw Error('unwritable'); }, onWarning: code => warnings.push(code) });
  assert.equal(broken.view(A, 2026).status, 'unavailable');
  assert.equal(await broken.enable(A), false);
  broken.call(A, 'slash.fix');
  assert.equal(broken.begin(A, 'manual'), undefined);
  assert.equal(broken.view(A, 2026).status, 'unavailable');
  assert.equal(await broken.close(), false);
  assert.deepEqual(warnings, ['write']);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  const healthy = await create();
  assert.equal(healthy.view(A, 2026).status, 'inactive');
});

test('full storage refuses new accounts without evicting anyone and still permits erasure', async t => {
  const { create, codec, directory, file } = await fixture(t);
  const records: WrappedRecords = new Map();
  const existing = { since: '2026-11-20', years: { 2026: emptyTotals() } };
  records.set(codec.reference(A), existing);
  for (let i = 1; i < MAX_ACCOUNTS; i++) records.set(codec.reference(String(100000000000000000n + BigInt(i))), existing);
  await mkdir(directory);
  await atomicWrite(file, codec.seal(records));
  const warnings: string[] = [];
  const store = await create({ onWarning: code => warnings.push(code) });
  assert.equal(await store.enable(B), false);
  assert.equal(store.start(B), false);
  assert.equal(await store.stop(B), false);
  assert(await store.stop(A));
  assert.equal(store.start(A), false);
  assert(await store.enable(A));
  assert.deepEqual(warnings, ['capacity']);
  assert.equal(store.view(A, 2026).status, 'active');
  assert.equal(store.view(B, 2026).status, 'inactive');
  assert(await store.remove(A));
  assert(await store.enable(B));
  const current = codec.open(await readFile(file), '2026-12-31');
  assert.equal(current.size, MAX_ACCOUNTS);
  assert.ok(!current.has(codec.reference(A)) && current.has(codec.reference(B)));
});

test('no key, wrong key, unreadable data and tampering do not create consent or overwrite stored data', async t => {
  const { directory, file, create } = await fixture(t);
  const disabled = await create({ key: undefined });
  assert.equal(disabled.view(A, 2026).status, 'unavailable');
  assert.equal(await disabled.enable(A), false);
  await assert.rejects(stat(directory), { code: 'ENOENT' });
  const live = await create();
  await live.enable(A); await live.close();
  const bytes = await readFile(file);
  for (const key of [secret(), 'invalid']) {
    const warnings: string[] = [];
    const locked = await create({ key, onWarning: code => warnings.push(code) });
    assert.equal(locked.view(A, 2026).status, 'unavailable');
    assert.equal(await locked.remove(A), false);
    assert.equal(await locked.close(), false);
    assert.deepEqual(warnings, ['read']);
    assert.deepEqual(await readFile(file), bytes);
  }
  bytes[bytes.length - 1] ^= 1;
  await writeFile(file, bytes);
  const damaged = await create();
  assert.equal(damaged.view(A, 2026).status, 'unavailable');
  assert.equal(await damaged.enable(B), false);
  await damaged.close();
  assert.deepEqual(await readFile(file), bytes);
});

test('only abandoned encrypted replacements are pruned and invalid record shapes are rejected', async t => {
  const { create, directory, codec } = await fixture(t);
  await mkdir(directory);
  await writeFile(join(directory, 'accounts.enc.' + randomUUID() + '.tmp'), 'interrupted');
  await writeFile(join(directory, 'operator.tmp'), 'separate');
  await create();
  assert.deepEqual((await readdir(directory)).sort(), ['accounts.enc', 'operator.tmp']);
  const ref = codec.reference(A);
  const row = { since: '2026-12-31', years: { 2026: emptyTotals() } };
  const map = new Map([[ref, row]]);
  const encrypted = codec.seal(map);
  assert.notDeepEqual(encrypted, codec.seal(map));
  assert.throws(() => codec.open(encrypted, '2026-12-30'));
  for (const [tag, value] of [[A, row], [ref, { ...row, other: 'message' }],
    [ref, { ...row, years: { 2026: { ...emptyTotals(), confirmed: 1 } } }],
    [ref, { ...row, years: { 2026: { ...emptyTotals(), platform: 'youtube' } } }],
    [ref, { ...row, years: { 2026: { ...emptyTotals(), slash: -1 } } }]] as const) {
    const packed = codec.seal(new Map([[tag, value]]) as WrappedRecords);
    assert.throws(() => codec.open(packed, '2026-12-31'));
  }
});

test('changes during a pending save survive, and failed deletion is never acknowledged or counted through', async t => {
  const { create, file, codec } = await fixture(t);
  let block: Promise<void> | undefined, fail = false, release!: () => void, started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const errors: string[] = [];
  const store = await create({ write: async (path, data) => {
    if (block) { started(); await block; }
    if (fail) throw Error('sensitive failure');
    await atomicWrite(path, data);
  }, onWarning: code => errors.push(code) });
  assert.equal(await store.enable(A), true);
  store.call(A, 'slash.help');
  block = new Promise<void>(resolve => { release = resolve; });
  const saving = store.flush();
  await entered;
  store.call(A, 'message.fix');
  release(); await saving;
  await store.flush();
  const counts = codec.open(await readFile(file), '2026-12-31').get(codec.reference(A))!.years[2026];
  assert.equal(counts.slash, 1); assert.equal(counts.message, 1);
  fail = true;
  assert.equal(await store.remove(A), false);
  assert.equal(store.view(A, 2026).status, 'unavailable');
  assert.equal(await store.enable(B), false);
  assert.equal(store.begin(A, 'manual'), undefined);
  assert.equal(await store.flush(), false);
  assert.deepEqual(errors, ['write']);
  fail = false; assert.equal(await store.flush(), true);
  assert.equal(store.view(A, 2026).status, 'inactive');
  assert.equal(codec.open(await readFile(file), '2026-12-31').size, 0);
});

test('a failed post-rename sync during opt-in stays paused until the safe snapshot is rewritten', async t => {
  const { create, file, codec } = await fixture(t);
  let fail = false;
  const store = await create({ write: async (path, bytes) => {
    await atomicWrite(path, bytes);
    if (fail) throw Error('after rename');
  } });
  fail = true;
  assert.equal(await store.enable(A), false);
  assert.equal(store.view(A, 2026).status, 'unavailable');
  assert.equal(store.begin(A, 'manual'), undefined);
  fail = false; await store.flush();
  assert.equal(codec.open(await readFile(file), '2026-12-31').size, 0);
});

test('only live starts under consent receive one completion, independently of the anonymous callback and archive replay', async t => {
  const { root, create } = await fixture(t);
  const store = await create();
  const path = join(root, 'delivery.json');
  const options = { path, beginPersonal: store.begin.bind(store) };
  const events: unknown[] = [];
  const live = new DeliveryDiagnostics({ ...options, onFinalized: summary => { events.push(summary); throw Error('offline'); } });
  const request = { requesterId: A, channelId: B, mode: 'manual', platform: 'x' } as const;
  const before = live.begin(request);
  await store.enable(A);
  before.finish('confirmed');
  const single = live.begin(request);
  single.finish('confirmed'); single.finish('unavailable');
  const dropped = live.begin(request); live.discard(dropped.id);
  live.begin({ ...request, requesterId: B }).finish('confirmed');
  live.begin({ ...request, mode: 'automatic' }).finish('unavailable');
  live.begin(request);
  await live.close();
  assert.doesNotMatch(JSON.stringify(events), /requesterId|channelId|11111111111|22222222222/);
  const restored = new DeliveryDiagnostics(options);
  await restored.ready; await restored.close();
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31',
    totals: { ...emptyTotals(), automatic: 1, manual: 1, confirmed: 1 } });
});

test('an album click credits only the requesting member as manual while retaining the original aggregate mode', async t => {
  const { root, create } = await fixture(t);
  const store = await create();
  assert(await store.enable(A));
  assert(await store.enable(B));
  const modes: string[] = [];
  const diagnostics = new DeliveryDiagnostics({ path: join(root, 'album.json'),
    beginPersonal: store.begin.bind(store), onFinalized: s => modes.push(s.mode) });
  try {
    await diagnostics.ready;
    const next = albumDeliveryContext(diagnostics);
    next({ requesterId: A, channelId: '333333333333333333', guildId: '444444444444444444',
      messageId: '555555555555555555', mode: 'automatic', source: 'unused' }, B).trace!.finish('confirmed');
  } finally { await diagnostics.close(); }
  assert.deepEqual(modes, ['automatic']);
  assert.deepEqual(store.view(A, 2026), { status: 'active', since: '2026-12-31', totals: emptyTotals() });
  assert.deepEqual(store.view(B, 2026), { status: 'active', since: '2026-12-31',
    totals: { ...emptyTotals(), manual: 1, confirmed: 1 } });
});

test('a stalled save is bounded on shutdown and cannot affect overall counts', async t => {
  const { root, create } = await fixture(t);
  let stall = false;
  const store = await create({ write: async (path, data) => {
    if (stall) return new Promise<void>(() => {});
    await atomicWrite(path, data);
  }, closeTimeoutMs: 15 });
  await store.enable(A);
  store.call(A, 'slash.help');
  const summaries: unknown[] = [];
  const diagnostics = new DeliveryDiagnostics({ path: join(root, 'delivery.json'),
    beginPersonal: () => { throw Error('offline'); }, onFinalized: s => summaries.push(s) });
  diagnostics.begin({ requesterId: A, channelId: B, platform: 'x', mode: 'manual' }).finish('confirmed');
  assert.equal(summaries.length, 1);
  await diagnostics.close();
  stall = true;
  assert.equal(await store.close(), false);
})
