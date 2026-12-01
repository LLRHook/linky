import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MAX_TARGETS, RareDeleteActivity, RareDeleteTargets, takePrankMessage, type PrankMessage } from '../src/services/RareDelete';

const GUILD = '111111111111111111', USER = '222222222222222222', OTHER = '333333333333333333';
const directory = mkdtempSync(path.join(tmpdir(), 'linky-rare-delete-'));
after(() => rmSync(directory, { recursive: true, force: true }));
let files = 0;
const file = () => path.join(directory, `targets-${files++}.json`);
const message = (guildId: string | null, id: string) => ({ guildId, author: { id } });

test('targets start empty, save to disk and load back', async () => {
  const where = file();
  const targets = new RareDeleteTargets(where);
  assert.deepEqual(targets.list(), []);
  await targets.set({ guildId: GUILD, userId: USER, percent: 1, enabled: true });
  assert.deepEqual(JSON.parse(readFileSync(where, 'utf8')), { targets: [{ guildId: GUILD, userId: USER, percent: 1, enabled: true }] });
  assert.deepEqual(new RareDeleteTargets(where).list(), [{ guildId: GUILD, userId: USER, percent: 1, enabled: true }]);
  await targets.remove(GUILD, USER);
  assert.deepEqual(new RareDeleteTargets(where).list(), []);
});

test('selection rolls only enabled targets in their own server, under their chance', async () => {
  const targets = new RareDeleteTargets(file());
  await targets.set({ guildId: GUILD, userId: USER, percent: 1, enabled: true });
  assert.equal(targets.select(message(GUILD, USER), () => 0.0099), true);
  assert.equal(targets.select(message(GUILD, USER), () => 0.01), false);
  let rolls = 0;
  const roll = () => { rolls++; return 0; };
  assert.equal(targets.select(message(GUILD, OTHER), roll), false);
  assert.equal(targets.select(message(OTHER, USER), roll), false);
  assert.equal(targets.select(message(null, USER), roll), false);
  assert.equal(rolls, 0);
  await targets.set({ guildId: GUILD, userId: USER, percent: 100, enabled: true });
  assert.equal(targets.select(message(GUILD, USER), () => 0.9999), true);
  await targets.set({ guildId: GUILD, userId: USER, percent: 100, enabled: false });
  assert.equal(targets.select(message(GUILD, USER), () => 0), false);
});

test('invalid targets are refused and leave saved state unchanged', async () => {
  const where = file();
  const targets = new RareDeleteTargets(where);
  for (const bad of [{ guildId: GUILD, userId: 'someone', percent: 1, enabled: true }, { guildId: GUILD, userId: USER, percent: 0, enabled: true },
    { guildId: GUILD, userId: USER, percent: 101, enabled: true }, { guildId: GUILD, userId: USER, percent: 1.5, enabled: true },
    { guildId: GUILD, userId: USER, percent: 1, enabled: 'yes' }]) {
    await assert.rejects(targets.set(bad as never), /whole-number chance/);
  }
  assert.deepEqual(targets.list(), []);
});

test('the target limit holds, and a failed write keeps the previous targets', async () => {
  const targets = new RareDeleteTargets(file(), async () => {});
  for (let index = 0; index < MAX_TARGETS; index++) {
    await targets.set({ guildId: GUILD, userId: String(100000000000000000n + BigInt(index)), percent: 1, enabled: true });
  }
  await assert.rejects(targets.set({ guildId: GUILD, userId: USER, percent: 1, enabled: true }), /At most 100/);
  const failing = new RareDeleteTargets(file(), async () => { throw Error('disk full'); });
  await assert.rejects(failing.set({ guildId: GUILD, userId: USER, percent: 1, enabled: true }), /disk full/);
  assert.deepEqual(failing.list(), []);
});

test('a corrupt or tampered target file stops loading', () => {
  for (const content of ['not json', '[]', '{"targets":{}}', `{"targets":[{"guildId":"${GUILD}","userId":"${USER}","percent":500,"enabled":true}]}`,
    `{"targets":[${Array(2).fill(`{"guildId":"${GUILD}","userId":"${USER}","percent":1,"enabled":true}`).join(',')}]}`]) {
    const where = file();
    writeFileSync(where, content);
    assert.throws(() => new RareDeleteTargets(where), /prank target/, content);
  }
});

test('a selected deletable message is taken and its deletion logged; others keep normal handling', async () => {
  const BOT = '999999999999999999';
  const targets = new RareDeleteTargets(file(), async () => {});
  await targets.set({ guildId: GUILD, userId: USER, percent: 100, enabled: true });
  const activity = new RareDeleteActivity();
  const prank = { targets, activity };
  let deletes = 0;
  const post = (overrides: Partial<PrankMessage> & { authorId?: string; bot?: boolean } = {}): PrankMessage => ({
    guildId: GUILD, channelId: OTHER, deletable: true, member: { displayName: 'Sam' },
    author: { id: overrides.authorId ?? USER, bot: overrides.bot ?? false, username: 'sam' },
    delete: async () => { deletes++; }, ...overrides,
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));

  assert.equal(takePrankMessage(prank, post(), BOT), true);
  await settle();
  assert.equal(deletes, 1);
  assert.deepEqual(activity.log().map(({ result, userId }) => ({ result, userId })), [{ result: 'deleted', userId: USER }]);
  assert.deepEqual(activity.recent(GUILD), [{ id: USER, name: 'Sam' }]);

  assert.equal(takePrankMessage(prank, post({ deletable: false }), BOT), false, 'no permission: keep the link fix');
  assert.equal(takePrankMessage(prank, post({ authorId: OTHER }), BOT), false);
  assert.equal(takePrankMessage(prank, post({ authorId: BOT, bot: true }), BOT), false);
  assert.equal(takePrankMessage(prank, post({ authorId: '888888888888888888', bot: true }), BOT), false);
  await settle();
  assert.equal(deletes, 1);
  assert.deepEqual(activity.recent(GUILD).map(author => author.id), [OTHER, USER], 'bots are not offered as targets');

  assert.equal(takePrankMessage(prank, post({ delete: async () => { throw Error('Missing Permissions'); } }), BOT), true);
  await settle();
  assert.equal(activity.log()[0]!.result, 'failed');
});

test('activity keeps the most recent distinct authors per server and the latest deletions', () => {
  const activity = new RareDeleteActivity({ authors: 2, guilds: 1, events: 2 }, () => new Date('2026-12-01T12:00:00Z'));
  activity.seen(GUILD, { id: USER, name: 'A' });
  activity.seen(GUILD, { id: OTHER, name: 'B' });
  activity.seen(GUILD, { id: USER, name: 'A2' });
  assert.deepEqual(activity.recent(GUILD), [{ id: USER, name: 'A2' }, { id: OTHER, name: 'B' }]);
  activity.seen(OTHER, { id: USER, name: 'A' });
  assert.deepEqual(activity.recent(GUILD), [], 'the oldest server is dropped past the server limit');
  for (const result of ['deleted', 'failed', 'deleted'] as const) activity.record({ guildId: GUILD, userId: USER, channelId: OTHER, result });
  assert.deepEqual(activity.log().map(event => event.result), ['deleted', 'failed']);
  assert.equal(activity.log()[0]!.at, '2026-12-01T12:00:00.000Z');
});
