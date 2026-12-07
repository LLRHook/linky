import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentFlagsBitField, Collection, Message, MessageFlags, MessageFlagsBitField, PermissionFlagsBits, PermissionsBitField,
  type Attachment, type MessageCreateOptions, type MessageEditOptions } from 'discord.js';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { RepostRegistry, type RepostMessage } from '../src/services/RepostRegistry';
import type { ServerPreferences } from '../src/services/ServerSettings';
import { botMessage, repostSource, sendableChannel, TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID,
  TEST_SOURCE_ID, TEST_USER_ID } from './support/discord';

const LINK = 'https://x.com/jack/status/20';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'linky-reply-embeds-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let preferences: ServerPreferences = { mode: 'reply', replySuppressEmbeds: true };
  let permissions = new PermissionsBitField(PermissionsBitField.All), optedOut = false, enabled = true;
  let edits = 0, sends = 0, deletes = 0, verified = true, fetches = 0, refreshes = 0;
  const sourceEdits: MessageEditOptions[] = [], events: { before: Message; after: Message }[] = [];
  const hooks = { preview: async () => {}, permission: async () => {}, replyFetch: async () => {},
    sourceFetch: async () => {}, edit: async () => {}, remembered: async () => {} };
  const reply = botMessage({ guildId: TEST_GUILD_ID, reference: { messageId: TEST_SOURCE_ID },
    fetch: async () => { await hooks.replyFetch(); return reply; },
    edit: async () => { edits++; return reply; }, delete: async () => { deletes++; } });
  const channel = sendableChannel({ id: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID,
    permissionsFor: () => permissions,
    send: async (_options: MessageCreateOptions) => { sends++; return reply; } });
  const source = repostSource({ content: `Context ${LINK}`, channel,
    flags: new MessageFlagsBitField(MessageFlags.SuppressNotifications | MessageFlags.ShouldShowLinkNotDiscordWarning),
    guild: { members: { me: { id: TEST_BOT_ID }, fetchMe: async () => { await hooks.permission(); return { id: TEST_BOT_ID }; } },
      channels: { fetch: async () => channel } },
    attachments: new Collection<string, Attachment>([['a', { id: 'a', name: 'kept.png', size: 42,
      description: 'caption', spoiler: false, flags: new AttachmentFlagsBitField() } as Attachment]]),
    fetch: async () => { fetches++; await hooks.sourceFetch(); return source; },
    delete: async () => { deletes++; },
    suppressEmbeds: Message.prototype.suppressEmbeds,
    edit: async (options: MessageEditOptions) => {
      sourceEdits.push(options);
      await hooks.edit();
      const before = { ...source, flags: new MessageFlagsBitField(source.flags.bitfield) } as unknown as Message;
      source.flags = new MessageFlagsBitField((options.flags as MessageFlagsBitField).bitfield);
      const after = { ...source } as unknown as Message;
      events.push({ before, after });
      // Gateway delivery can precede the REST response.
      await registry.handleSourceUpdate(before, after, async () => { refreshes++; });
      return source;
    },
  });
  const registry = new RepostRegistry({ path: join(directory, 'reposts.json'), botUserId: TEST_BOT_ID, now: () => Number(BigInt(reply.id) >> 22n) + 1_420_070_400_000 + 1000,
    fetchMessage: async (_channel, id) => (id === TEST_SOURCE_ID ? source : reply) as unknown as RepostMessage,
    canRetry: async () => true });
  const handler = createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error() {} }, undefined, {
    platforms: ['x'], serverPreferences: () => preferences, serverEnabled: () => enabled,
    isOptedOut: () => optedOut,
    verifyPreview: async (_message, expected) => { await hooks.preview(); return { ok: verified, missing: verified ? [] : [...expected], videoMetadata: false }; },
    rememberRepost: async record => { const saved = await registry.remember(record); await hooks.remembered(); return saved; },
    suppressReplyEmbeds: (current, replacementId) => registry.suppressSourceEmbeds(current, replacementId),
  });
  return { source, reply, hooks, registry, sourceEdits, events,
    run: (options?: { refresh?: boolean; forceReply?: boolean; manualRetry?: boolean }) => handler(source as unknown as Message, options),
    preferences: (patch: ServerPreferences) => { preferences = patch; },
    permit: (allowed: boolean) => { permissions = new PermissionsBitField(allowed ? PermissionsBitField.All : PermissionsBitField.All & ~PermissionFlagsBits.ManageMessages & ~PermissionFlagsBits.Administrator); },
    optOut: () => { optedOut = true; }, disable: () => { enabled = false; }, unconfirm: () => { verified = false; },
    counts: () => ({ edits, sends, deletes, fetches, refreshes }),
  };
}

test('confirmed opt-in Reply preserves source ID, content, attachments and every existing flag using the real SDK method', async t => {
  const f = await fixture(t), original = { id: f.source.id, content: f.source.content, attachments: f.source.attachments,
    flags: f.source.flags.bitfield };
  await f.run();
  assert.equal(f.sourceEdits.length, 1);
  assert.deepEqual(Object.keys(f.sourceEdits[0]), ['flags']);
  assert.equal(new MessageFlagsBitField((f.sourceEdits[0].flags as MessageFlagsBitField).bitfield).bitfield, original.flags | MessageFlags.SuppressEmbeds);
  assert.equal(f.source.id, original.id); assert.equal(f.source.content, original.content);
  assert.equal(f.source.attachments, original.attachments);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.replacementId, f.reply.id);
  assert.equal(f.counts().deletes, 0); assert.equal(f.counts().refreshes, 0);
  assert.equal(f.counts().sends, 1);
});

test('own suppression Gateway update, duplicates and sweep retain the confirmed reply without refresh', async t => {
  const f = await fixture(t);
  await f.run();
  assert.equal(f.events.length, 1);
  const { before, after } = f.events[0];
  for (let i = 0; i < 2; i++) await f.registry.handleSourceUpdate(before, after, async () => assert.fail('Own flag update regenerated'));
  await f.registry.handleSourceUpdate({ ...before, partial: true }, after, async () => assert.fail('Partial own update regenerated'));
  await f.registry.sweep(); await f.run();
  assert.equal(f.counts().deletes, 0); assert.equal(f.counts().sends, 1);
  assert.equal(f.sourceEdits.length, 1);
  assert.equal(f.registry.isActive(f.reply.id), true);
});

test('Remove never restores native embeds or deletes the source', async t => {
  const f = await fixture(t); await f.run();
  const record = f.registry.findBySource(TEST_SOURCE_ID)!;
  await f.registry.remove(record);
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
  assert.equal(f.sourceEdits.length, 1);
  assert.equal(f.source.content, `Context ${LINK}`);
});

for (const suffix of [` ${LINK}`, ' https://example.org/unrelated', ' <https://example.org/hidden>',
  ' `https://example.org/code`', ' ||https://example.org/spoiler||', '[other](https://example.org/adjacent)',
  ' http://example.org/plain', ' www.example.org']) {
  test(`multiple links never suppress the source: ${suffix}`, async t => {
    const f = await fixture(t); f.source.content += suffix; await f.run();
    assert.equal(f.sourceEdits.length, 0); assert.equal(f.counts().deletes, 0);
  });
}

for (const mode of ['default', 'off', 'replace', 'retry', 'refresh', 'forced', 'unconfirmed', 'user-suppressed', 'opted-out', 'disabled', 'permission'] as const) {
  test(`suppression is excluded for ${mode}`, async t => {
    const f = await fixture(t);
    if (mode === 'default') f.preferences({ mode: 'reply' });
    if (mode === 'off') f.preferences({ mode: 'reply', replySuppressEmbeds: false });
    if (mode === 'replace') { f.preferences({ mode: 'replace', replySuppressEmbeds: true }); f.permit(false); }
    if (mode === 'unconfirmed') f.unconfirm();
    if (mode === 'user-suppressed') f.source.flags = new MessageFlagsBitField(MessageFlags.SuppressEmbeds);
    if (mode === 'opted-out') f.optOut();
    if (mode === 'disabled') f.disable();
    if (mode === 'permission') f.permit(false);
    await f.run(mode === 'retry' ? { refresh: true, forceReply: true, manualRetry: true } :
      mode === 'refresh' ? { refresh: true, forceReply: true } : mode === 'forced' ? { forceReply: true } : undefined);
    assert.equal(f.sourceEdits.length, 0);
    if (['user-suppressed', 'opted-out', 'disabled'].includes(mode)) assert.equal(f.counts().sends, 0);
    if (['default', 'off', 'retry', 'refresh', 'forced', 'permission'].includes(mode)) {
      assert.equal(f.counts().sends, 1); assert.equal(f.counts().deletes, 0);
    }
  });
}

for (const race of ['content', 'timestamp', 'attachment', 'flag', 'user-suppression', 'permission', 'opt-out', 'server', 'setting', 'scope', 'source-delete', 'reply-delete', 'remove'] as const) {
  test(`final suppression rechecks ${race} races and keeps the existing reply`, async t => {
    const f = await fixture(t);
    f.hooks.replyFetch = async () => {
      if (race === 'content') f.source.content += ' edited';
      if (race === 'timestamp') f.source.editedTimestamp = Date.now();
      if (race === 'attachment') f.source.attachments.set('b', { id: 'b', name: 'new.png', size: 5, flags: new AttachmentFlagsBitField() } as Attachment);
      if (race === 'flag') f.source.flags = new MessageFlagsBitField();
      if (race === 'user-suppression') f.source.flags = new MessageFlagsBitField(f.source.flags.bitfield | MessageFlags.SuppressEmbeds);
      if (race === 'permission') f.permit(false);
      if (race === 'opt-out') f.optOut();
      if (race === 'server') f.disable();
      if (race === 'setting') f.preferences({ mode: 'reply', replySuppressEmbeds: false });
      if (race === 'scope') f.preferences({ mode: 'reply', replySuppressEmbeds: true, channelIds: [] });
      if (race === 'source-delete') f.hooks.sourceFetch = async () => { throw { code: 10008 }; };
      if (race === 'reply-delete') throw { code: 10008 };
      if (race === 'remove') await f.registry.forget(f.reply.id);
    };
    await f.run();
    assert.equal(f.sourceEdits.length, 0);
    assert.equal(f.counts().deletes, 0); assert.equal(f.counts().sends, 1);
  });
}

test('failed Discord suppression edit preserves both messages and never retries', async t => {
  const f = await fixture(t); f.hooks.edit = async () => { throw { code: 50013 }; };
  await f.run(); await f.run(); await f.registry.sweep();
  assert.equal(f.sourceEdits.length, 1);
  assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), false);
  assert.equal(f.counts().deletes, 0); assert.equal(f.counts().sends, 1);
  assert.equal(f.registry.isActive(f.reply.id), true);
});

test('a source delete event queued before the final flag edit cancels suppression', async t => {
  const f = await fixture(t);
  let deletion: Promise<void> | undefined;
  f.hooks.replyFetch = async () => { deletion = f.registry.handleSourceDelete(f.source as unknown as Message); };
  await f.run(); await deletion;
  assert.equal(f.sourceEdits.length, 0);
  assert.equal(f.counts().deletes, 1, 'ordinary source deletion still removes its registered reply');
});

test('suppression requires the freshly fetched reply to still match the bot, source and channel', async t => {
  for (const mismatch of ['author', 'reference', 'channel', 'guild'] as const) {
    const f = await fixture(t);
    f.hooks.replyFetch = async () => {
      if (mismatch === 'author') f.reply.author = { id: TEST_USER_ID, bot: false };
      if (mismatch === 'reference') f.reply.reference = { messageId: '111111111111111111' };
      if (mismatch === 'channel') f.reply.channelId = '111111111111111111';
      if (mismatch === 'guild') f.reply.guildId = '111111111111111111';
    };
    await f.run();
    assert.equal(f.sourceEdits.length, 0, mismatch);
    assert.equal(f.counts().deletes, 0, mismatch);
  }
});

test('an ambiguous suppression REST failure after a Gateway update retains the reply without retry', async t => {
  const f = await fixture(t), edit = f.source.edit;
  f.source.edit = async options => { await edit(options); throw { status: 503 }; };
  await f.run(); await f.registry.sweep(); await f.run();
  assert.equal(f.sourceEdits.length, 1);
  assert.equal(f.counts().deletes, 0); assert.equal(f.counts().refreshes, 0);
  assert.equal(f.registry.isActive(f.reply.id), true);
});

test('real edits and user suppression still invalidate replies; own marker cannot hide a different content/flag/attachment update', async t => {
  for (const kind of ['content', 'flags', 'attachments', 'user'] as const) {
    const f = await fixture(t); await f.run();
    const before = f.events[0].before, after = { ...f.events[0].after };
    if (kind === 'content') after.content += ' changed';
    if (kind === 'flags') after.flags = new MessageFlagsBitField(MessageFlags.SuppressEmbeds);
    if (kind === 'attachments') after.attachments = new Collection();
    if (kind === 'user') {
      const userBefore = { ...before, flags: new MessageFlagsBitField() };
      after.flags = new MessageFlagsBitField(MessageFlags.SuppressEmbeds);
      await f.registry.handleSourceUpdate(userBefore, after, async () => {});
    } else await f.registry.handleSourceUpdate(before, after, async () => {});
    assert.equal(f.counts().deletes, 1, kind);
  }
});
