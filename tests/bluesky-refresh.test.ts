// A refresh has already removed the old reply: a withheld Bluesky post must not silently end its tracking.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';
import { ChannelType, Collection, PermissionFlagsBits, PermissionsBitField, type Message, type MessageCreateOptions } from 'discord.js';
import type { BlueskyLookup, BlueskyResult } from '../src/services/BlueskyPost';
import { MAX_BLUESKY_POSTS } from '../src/services/BlueskyRestriction';
import { RepostRegistry, type RepostRecord, type RepostRefreshResult } from '../src/services/RepostRegistry';
import { createLinkRepostHandler, type LinkRepostOptions } from '../src/services/SocialLinkService';
import type { ServerPreferences } from '../src/services/ServerSettings';
import { botMessage, createForbidden, repostSource, sendableChannel, TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID, TEST_USER_ID } from './support/discord';

const link = (rkey: string) => `https://bsky.app/profile/linky-test.bsky.social/post/${rkey}`;
const SOURCE = link('one'), EDITED = `edited ${link('two')}`, ROLE = '333333333333333333';
const REFRESH = { refresh: true, forceReply: true };
const FIXER = /bskx|fxbsky|cdn\.bsky/;
const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());

type Answer = BlueskyResult | (() => BlueskyResult);
type Run = { refresh?: boolean; forceReply?: boolean; manualRetry?: boolean };

/** Answers in order; the last one repeats. A function runs while the check is awaited. */
function setup(answers: Answer[], options: LinkRepostOptions = {}, content = SOURCE) {
  const sends: MessageCreateOptions[] = [], edits: unknown[] = [], deleted: string[] = [], records: RepostRecord[] = [];
  const state = { calls: 0, permissions: PermissionsBitField.All & ~PermissionFlagsBits.Administrator, roles: [] as string[], gone: false };
  const preferences: ServerPreferences = { mode: 'reply' };
  const lookupBluesky: BlueskyLookup = async () => {
    const answer = answers[Math.min(state.calls++, answers.length - 1)];
    await new Promise(resolve => setImmediate(resolve));
    return typeof answer === 'function' ? answer() : answer;
  };
  const guild = { id: TEST_GUILD_ID, premiumTier: 0, members: { me: { id: TEST_BOT_ID }, fetch: async () => ({ id: TEST_USER_ID, partial: false,
    guild: { id: TEST_GUILD_ID }, roles: { cache: new Collection(state.roles.map(id => [id, {}])) } }) } };
  const source = repostSource({ content, guild, client: { user: { id: TEST_BOT_ID }, on() {}, off() {} },
    channel: sendableChannel({ type: ChannelType.GuildText, permissionsFor: () => new PermissionsBitField(state.permissions),
      send: async (payload: MessageCreateOptions) => {
        sends.push(payload);
        const id = String(BigInt(TEST_CHANNEL_ID) + 100n + BigInt(sends.length));
        const sent = botMessage({ id, components: [], edit: async (value: unknown): Promise<unknown> => { edits.push(value); return sent; },
          delete: async () => { deleted.push(id); } });
        return sent;
      } }),
    fetch: async (): Promise<unknown> => { if (state.gone) throw Object.assign(new Error('Unknown Message'), { code: 10008 }); return source; },
    delete: async () => { deleted.push('original'); } });
  const edit = () => { source.content = EDITED; source.editedTimestamp = Date.now(); };
  const handler = createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error() {} }, undefined, { platforms: ['bluesky', 'tiktok'],
    lookupBluesky, serverPreferences: () => preferences, rememberRepost: async record => { records.push(record); return true; },
    verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: true, attributed: [...expected] }), ...options });
  return { sends, edits, deleted, records, state, preferences, source, edit, run: (run: Run = REFRESH) => handler(source as unknown as Message, run) };
}
type Fixture = ReturnType<typeof setup>;
const missed = async (_message: unknown, expected: readonly unknown[]) => ({ ok: false, missing: [...expected] as never[], videoMetadata: false });

function assertRetryNotice(f: Fixture, index = 0) {
  const notice = f.sends[index];
  assert.match(String(notice.content), /could not check a Bluesky post for content labels/);
  assert.doesNotMatch(String(notice.content), /https?:/);
  assert.doesNotMatch(JSON.stringify([notice, f.edits.at(-1)]), FIXER);
  assert.deepEqual([notice.embeds, notice.files], [undefined, undefined]);
  assert.match(JSON.stringify(f.edits.at(-1)), /linky:retry/);
  assert.equal(f.records.at(-1)?.mode, 'reply');
}

test('an unverified refresh leaves one saved Retry notice, after an edit and after Retry', async () => {
  for (const run of [REFRESH, { ...REFRESH, manualRetry: true }]) {
    const f = setup([null], { normalizeMobileLinks: forbidden.forbid('no share resolution') as never, verifyPreview: forbidden.forbid('no card') as never });
    assert.equal(await f.run(run), undefined, 'not retried automatically');
    assert.deepEqual([f.sends.length, f.records.length, f.state.calls], [1, 1, 1]);
    assertRetryNotice(f);
    assert.deepEqual(f.deleted, []);
  }
});

test('too many links get the same notice without a lookup or an automatic retry', async () => {
  const f = setup([null], {}, Array.from({ length: MAX_BLUESKY_POSTS + 1 }, (_, index) => link(`p${index}`)).join(' '));
  assert.equal(await f.run(), undefined);
  assert.deepEqual([f.sends.length, f.state.calls], [1, 0]);
  assertRetryNotice(f);
});

test('a restricted refresh and an unverified first delivery publish nothing', async () => {
  for (const [answer, run] of [['restricted', REFRESH], [null, {}], [null, { forceReply: true, manualRetry: true }]] as [BlueskyResult, Run][]) {
    const f = setup([answer]);
    assert.equal(await f.run(run), undefined);
    assert.deepEqual([f.sends, f.records, f.deleted], [[], [], []]);
  }
});

test('an edit during any Bluesky check keeps the refresh pending and publishes nothing old', async () => {
  for (const late of [null, 'restricted', 'unrenderable'] as BlueskyResult[]) for (const before of [0, 1]) {
    const f = setup([...Array<Answer>(before).fill('unrenderable'), () => { f.edit(); return late; }]);
    assert.equal(await f.run(), 'retry', `${late} at check ${before + 1}`);
    assert.deepEqual([f.sends, f.records], [[], []]);
  }
  const first = setup([() => { first.edit(); return null; }]);
  assert.equal(await first.run({}), undefined, 'only a refresh is retried');
});

test('an opt-out, a disabled server, an excluded role or a lost permission during the check gets no notice', async () => {
  let optedOut = false, serverOn = true;
  const cases: [string, (f: Fixture) => void, LinkRepostOptions][] = [
    ['opt-out', () => { optedOut = true; }, { isOptedOut: () => optedOut }],
    ['server', () => { serverOn = false; }, { serverEnabled: () => serverOn }],
    ['role', f => { f.state.roles = [ROLE]; }, {}],
    ['permission', f => { f.state.permissions &= ~PermissionFlagsBits.SendMessages; }, {}],
  ];
  for (const [name, change, options] of cases) for (const before of [0, 1]) {
    optedOut = false; serverOn = true;
    const f = setup([...Array<Answer>(before).fill('unrenderable'), () => { change(f); return null; }], options);
    f.preferences.excludedRoleIds = [ROLE];
    assert.equal(await f.run(), undefined, name);
    assert.deepEqual([f.sends, f.records], [[], []], name);
  }
});

test('a role excluded during the last check stops a verified card', async () => {
  const f = setup(['unrenderable', () => { f.state.roles = [ROLE]; return 'unrenderable'; }]);
  f.preferences.excludedRoleIds = [ROLE];
  assert.equal(await f.run(), undefined);
  assert.deepEqual(f.sends, []);
});

test('a shutdown or changed settings during the check keep the refresh pending', async () => {
  for (const answer of [null, 'restricted'] as BlueskyResult[]) {
    const shutdown = new AbortController();
    const f = setup([() => { shutdown.abort(); return answer; }], { signal: shutdown.signal });
    assert.equal(await f.run(), 'retry');
    const g = setup([() => { g.preferences.translateTweets = false; return answer; }]);
    assert.equal(await g.run(), 'retry');
    assert.deepEqual([f.sends, g.sends], [[], []]);
  }
});

test('an outage at a later check removes the unconfirmed card and leaves the Retry notice', async () => {
  const before = setup(['unrenderable', null]);
  assert.equal(await before.run(), undefined);
  assert.equal(before.sends.length, 1);
  assertRetryNotice(before);
  const during = setup(['unrenderable', 'unrenderable', null], { verifyPreview: missed });
  assert.equal(await during.run(), undefined);
  assert.equal(during.sends.length, 2);
  assert.equal(during.deleted.length, 1, 'only the card');
  assertRetryNotice(during, 1);
});

test('an edit during the check before a provider retry never edits the old card', async () => {
  for (const late of ['unrenderable', 'restricted', null] as BlueskyResult[]) {
    const f = setup(['unrenderable', 'unrenderable', () => { f.edit(); return late; }], { verifyPreview: missed });
    assert.equal(await f.run(), 'retry', String(late));
    assert.deepEqual([f.sends.length, f.edits.length, f.deleted.length], [1, 0, 1]);
  }
});

test('a source edited while the notice is saved withdraws the notice and keeps the refresh pending', async () => {
  const f = setup([null], { rememberRepost: async () => { f.edit(); return true; } });
  assert.equal(await f.run(), 'retry');
  assert.deepEqual([f.sends.length, f.deleted.length, f.edits.length], [1, 1, 0]);
});

test('a source deleted during the check is reported as missing', async () => {
  for (const answer of [null, 'restricted'] as BlueskyResult[]) {
    const f = setup([() => { f.state.gone = true; return answer; }]);
    await assert.rejects(f.run(), { code: 10008 });
    assert.deepEqual(f.sends, []);
  }
});

function tracked(t: TestContext, regenerate: () => Promise<RepostRefreshResult>, live: Map<string, unknown>) {
  const directory = mkdtempSync(join(tmpdir(), 'bluesky-refresh-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return new RepostRegistry({ path: join(directory, 'reposts.json'), botUserId: TEST_BOT_ID, canRetry: async () => true,
    fetchMessage: async (_channel, id) => (live.get(id) ?? null) as never, regenerate });
}

test('the registry still owns the source after an outage, and Retry then delivers it', async t => {
  const snow = (offset: bigint) => String((BigInt(Date.now() - 1_420_070_400_000) << 22n) + offset);
  const live = new Map<string, unknown>(), answers: Answer[] = [null];
  const old = snow(1n);
  let next = 2n;
  const f = setup(answers, { rememberRepost: record => registry.remember(record), findRepost: id => registry.findByReplacement(id),
    removeRepost: record => registry.queueRemoval(record) });
  const stored = (id: string) => ({ id, channelId: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID, author: { id: TEST_BOT_ID }, delete: async () => { live.delete(id); } });
  const send = f.source.channel.send;
  f.source.channel.send = async payload => {
    const sent = await send(payload) as { id: string };
    sent.id = snow(next++);
    live.set(sent.id, stored(sent.id));
    return sent as never;
  };
  const registry: RepostRegistry = tracked(t, () => f.run(), live);
  live.set(f.source.id, f.source); live.set(old, stored(old));
  assert(await registry.remember({ guildId: TEST_GUILD_ID, channelId: TEST_CHANNEL_ID, sourceId: f.source.id, replacementId: old, authorId: TEST_USER_ID, mode: 'reply' }));
  await registry.handleSourceUpdate({ ...f.source, content: 'before' } as never, { ...f.source, editedTimestamp: Date.now() + 1_000 } as never, () => f.run());
  assert(!live.has(old), 'the old reply is gone');
  const notice = registry.findBySource(f.source.id);
  assert(notice && registry.isActive(notice.replacementId), 'the notice is tracked and not pending');
  assert(live.has(notice.replacementId));
  answers[0] = 'unrenderable';
  assert.equal(await registry.retry(notice, () => f.run({ ...REFRESH, manualRetry: true })), true);
  const card = registry.findBySource(f.source.id)!;
  assert.notEqual(card.replacementId, notice.replacementId);
  assert(!live.has(notice.replacementId) && live.has(card.replacementId));
  assert.match(String(f.sends.at(-1)!.content), FIXER);
});
