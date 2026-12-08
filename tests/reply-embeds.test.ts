import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentFlagsBitField, Client, Collection, ComponentType, Events, Message, MessageFlags, MessageFlagsBitField, PermissionFlagsBits, PermissionsBitField,
  type Attachment, type MessageCreateOptions, type MessageEditOptions } from 'discord.js';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { createEromeAlbumPolicy } from '../src/services/EromeAlbumPolicy';
import { RepostRegistry, type RepostMessage, type RepostRecord } from '../src/services/RepostRegistry';
import type { DeliveryOutcome } from '../src/services/DeliveryContext';
import type { ServerPreferences } from '../src/services/ServerSettings';
import { botMessage, repostSource, sendableChannel, TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID,
  TEST_SOURCE_ID, TEST_USER_ID, diagnosticsStub } from './support/discord';

const LINK = 'https://x.com/jack/status/20';

async function fixture(t: TestContext, realRefresh = false) {
  const directory = await mkdtemp(join(tmpdir(), 'linky-reply-embeds-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let preferences: ServerPreferences = { mode: 'reply', replySuppressEmbeds: true };
  let permissions = new PermissionsBitField(PermissionsBitField.All), optedOut = false, enabled = true;
  let edits = 0, sends = 0, deletes = 0, sourceDeletes = 0, verified = true, fetches = 0, refreshes = 0;
  const controller = new AbortController(), outcomes: DeliveryOutcome[] = [];
  const replies = new Map<string, ReturnType<typeof botMessage>>();
  const sent: MessageCreateOptions[] = [];
  const sourceEdits: MessageEditOptions[] = [], events: { before: Message; after: Message }[] = [];
  const hooks = { preview: async () => {}, permission: async () => {}, replyFetch: async () => {},
    sourceFetch: async () => {}, edit: async () => {}, replyEdit: async () => {}, remembered: async () => {} };
  const reply = botMessage({ guildId: TEST_GUILD_ID, reference: { messageId: TEST_SOURCE_ID },
    fetch: async () => { await hooks.replyFetch(); return reply; },
    edit: async () => { edits++; await hooks.replyEdit(); return reply; },
    delete: async () => { deletes++; replies.delete(reply.id); } });
  replies.set(reply.id, reply);
  const channel = sendableChannel({ id: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID,
    permissionsFor: () => permissions,
    send: async (_options: MessageCreateOptions) => {
      sends++; sent.push(_options);
      if (!realRefresh || sends === 1) return reply;
      const next = botMessage({ guildId: TEST_GUILD_ID, reference: { messageId: TEST_SOURCE_ID },
        id: String(BigInt(reply.id) + BigInt(sends - 1) * (1000n << 22n)),
        delete: async () => { deletes++; replies.delete(next.id); } });
      replies.set(next.id, next);
      return next;
    } });
  const source = repostSource({ content: `Context ${LINK}`, channel,
    flags: new MessageFlagsBitField(MessageFlags.SuppressNotifications | MessageFlags.ShouldShowLinkNotDiscordWarning),
    guild: { members: { me: { id: TEST_BOT_ID }, fetchMe: async () => { await hooks.permission(); return { id: TEST_BOT_ID }; } },
      channels: { fetch: async () => channel } },
    attachments: new Collection<string, Attachment>([['a', { id: 'a', name: 'kept.png', size: 42,
      description: 'caption', spoiler: false, flags: new AttachmentFlagsBitField() } as Attachment]]),
    fetch: async () => { fetches++; await hooks.sourceFetch(); return source; },
    delete: async () => { deletes++; sourceDeletes++; },
    suppressEmbeds: Message.prototype.suppressEmbeds,
    edit: async (options: MessageEditOptions) => {
      sourceEdits.push(options);
      await hooks.edit();
      const before = { ...source, flags: new MessageFlagsBitField(source.flags.bitfield) } as unknown as Message;
      source.flags = new MessageFlagsBitField((options.flags as MessageFlagsBitField).bitfield);
      const after = { ...source } as unknown as Message;
      events.push({ before, after });
      // Gateway delivery can precede the REST response.
      await registry.handleSourceUpdate(before, after, realRefresh ? regenerate : async () => { refreshes++; });
      return source;
    },
  });
  const path = join(directory, 'reposts.json');
  const manager = () => new RepostRegistry({ path, botUserId: TEST_BOT_ID, now: () => Number(BigInt(reply.id) >> 22n) + 1_420_070_400_000 + 1000,
    fetchMessage: async (_channel, id) => (id === TEST_SOURCE_ID ? source : replies.get(id) ?? null) as unknown as RepostMessage | null,
    canRetry: async () => true, regenerate: realRefresh ? regenerate : undefined });
  let registry = manager();
  async function regenerate(current: RepostMessage, record: RepostRecord) {
    refreshes++;
    return handler(current as unknown as Message, { refresh: true, forceReply: true,
      ...(record.sourceEmbedsSuppressed ? { allowSuppressedSource: true } : {}) });
  }
  const handler = createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error() {} }, undefined, {
    diagnostics: diagnosticsStub({ outcomes }), signal: controller.signal,
    platforms: ['x'], serverPreferences: () => preferences, serverEnabled: () => enabled,
    isOptedOut: () => optedOut,
    verifyPreview: async (_message, expected) => { await hooks.preview(); return { ok: verified, missing: verified ? [] : [...expected], videoMetadata: false }; },
    rememberRepost: async record => { const saved = await registry.remember(record); await hooks.remembered(); return saved; },
    findRepost: id => registry.findByReplacement(id),
    removeRepost: record => registry.queueRemoval(record),
    suppressReplyEmbeds: (current, replacementId) => registry.suppressSourceEmbeds(current, replacementId),
  });
  return { source, reply, hooks, get registry() { return registry; }, sourceEdits, events, outcomes, controller, sent,
    retry: () => registry.retry(registry.findBySource(TEST_SOURCE_ID)!, (current, record) =>
      handler(current as unknown as Message, { refresh: true, forceReply: true, manualRetry: true,
        ...(record.sourceEmbedsSuppressed ? { allowSuppressedSource: true } : {}) })),
    journal: async () => JSON.parse(await readFile(path, 'utf8')) as { records: RepostRecord[] },
    reload: () => { registry = manager(); },
    editSource: async (content: string, dispatch = true) => {
      const before = { ...source, flags: new MessageFlagsBitField(source.flags.bitfield) };
      const record = registry.findBySource(source.id)!;
      source.content = content;
      source.editedTimestamp = Number(BigInt(record.replacementId) >> 22n) + 1_420_070_400_000 + 10;
      if (dispatch) await registry.handleSourceUpdate(before, source, regenerate);
    },
    run: (options?: { refresh?: boolean; forceReply?: boolean; manualRetry?: boolean; gatewayMember?: boolean; allowSuppressedSource?: true }) => handler(source as unknown as Message, options),
    preferences: (patch: ServerPreferences) => { preferences = patch; },
    permit: (allowed: boolean) => { permissions = new PermissionsBitField(allowed ? PermissionsBitField.All : PermissionsBitField.All & ~PermissionFlagsBits.ManageMessages & ~PermissionFlagsBits.Administrator); },
    optOut: () => { optedOut = true; }, disable: () => { enabled = false; }, unconfirm: () => { verified = false; }, confirm: () => { verified = true; },
    counts: () => ({ edits, sends, deletes, sourceDeletes, fetches, refreshes }),
  };
}

const EXCLUDED_ROLE = '333333333333333333';

function roleMembership(f: Awaited<ReturnType<typeof fixture>>) {
  const roles = new Set<string>();
  const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
  Object.assign(f.source.guild, { id: TEST_GUILD_ID });
  Object.assign(f.source.guild.members, { fetch: async () => member });
  Object.assign(f.source, { member });
  f.preferences({ mode: 'reply', replySuppressEmbeds: true, excludedRoleIds: [EXCLUDED_ROLE] });
  return roles;
}

test('Reply suppression and role exclusions coexist for eligible and excluded authors', async t => {
  for (const excluded of [false, true]) {
    const f = await fixture(t), roles = roleMembership(f);
    if (excluded) roles.add(EXCLUDED_ROLE);
    const originalFlags = f.source.flags.bitfield;
    await f.run({ gatewayMember: true });
    assert.equal(f.counts().sends, excluded ? 0 : 1);
    assert.equal(f.sourceEdits.length, excluded ? 0 : 1);
    assert.equal(f.source.flags.bitfield, excluded ? originalFlags : originalFlags | MessageFlags.SuppressEmbeds);
    assert.equal(f.counts().deletes, 0);
    assert.equal(f.source.content, `Context ${LINK}`);
  }
});

test('a role added during the final Reply control write prevents source suppression and preserves the source', async t => {
  const f = await fixture(t), roles = roleMembership(f), originalFlags = f.source.flags.bitfield;
  f.hooks.replyEdit = async () => { roles.add(EXCLUDED_ROLE); };
  await f.run();
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().deletes, 1, 'only the in-flight reply is removed');
  assert.equal(f.counts().sourceDeletes, 0);
  assert.equal(f.sourceEdits.length, 0);
  assert.equal(f.source.flags.bitfield, originalFlags);
  assert.equal(f.source.content, `Context ${LINK}`);
});

test('owned suppressed Refresh and Retry still enforce source author role exclusions', async t => {
  for (const manualRetry of [false, true]) {
    const f = await fixture(t), roles = roleMembership(f);
    roles.add(EXCLUDED_ROLE);
    f.source.flags = new MessageFlagsBitField(f.source.flags.bitfield | MessageFlags.SuppressEmbeds);
    await f.run({ refresh: true, forceReply: true, manualRetry, allowSuppressedSource: true });
    assert.equal(f.counts().sends, 0);
    assert.equal(f.sourceEdits.length, 0);
    assert.equal(f.counts().deletes, 0);
    assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
  }
});

test('transient member lookup failures on suppressed-source refresh keep the record queued and recover on sweep', async t => {
  const f = await fixture(t, true);
  const roles = roleMembership(f);
  const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
  let failLookup: Error | null = null;
  Object.assign(f.source.guild.members, { fetch: async () => {
    if (failLookup) throw failLookup;
    return member;
  } });
  await f.run({ gatewayMember: true });
  assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
  assert.equal(f.counts().sends, 1);
  // Transient 503 during source edit refresh removes the old reply but retains the record for sweep retry.
  failLookup = Object.assign(new Error('Service Unavailable'), { status: 503 });
  await f.editSource(`Edited ${LINK}`);
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
  // Once Discord member fetch recovers, sweep regenerates the reply without re-suppressing.
  failLookup = null;
  await f.registry.sweep();
  assert.equal(f.counts().sends, 2);
  assert.equal(f.sourceEdits.length, 1);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
  // Transient 503 during failureNotice on an unconfirmed refresh also keeps the record queued instead of dropping it.
  f.unconfirm();
  let fetchCount = 0;
  Object.assign(f.source.guild.members, { fetch: async () => {
    fetchCount++;
    // Initial + pre-pub succeed; failureNotice check hits 503.
    if (fetchCount === 3) throw Object.assign(new Error('Service Unavailable'), { status: 503 });
    return member;
  } });
  await f.editSource(`Edited again ${LINK}`);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
  f.confirm();
  fetchCount = 0;
  await f.registry.sweep();
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
});

test('departed (10007) and definitely excluded authors stop suppressed-source refresh without retrying', async t => {
  for (const kind of ['departed', 'excluded'] as const) {
    const f = await fixture(t, true);
    const roles = roleMembership(f);
    const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
    let departed = false;
    Object.assign(f.source.guild.members, { fetch: async () => {
      if (departed) throw Object.assign(new Error('Unknown Member'), { code: 10007 });
      return member;
    } });
    await f.run({ gatewayMember: true });
    assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
    if (kind === 'departed') departed = true;
    else roles.add(EXCLUDED_ROLE);
    await f.editSource(`Edited ${LINK}`);
    assert.equal(f.counts().sends, 1);
    assert.equal(f.counts().deletes, 1);
    assert.equal(f.registry.findBySource(TEST_SOURCE_ID), undefined);
    assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
  }
});

test('unrelated preference change during Reply control write keeps the confirmed reply and skips source suppression', async t => {
  const f = await fixture(t);
  roleMembership(f);
  f.hooks.replyEdit = async () => {
    f.preferences({ mode: 'reply', replySuppressEmbeds: true, excludedRoleIds: [EXCLUDED_ROLE], youtubeDisplay: 'preview' });
  };
  await f.run();
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().deletes, 0, 'unrelated preference change must not remove an already-delivered reply');
  assert.equal(f.sourceEdits.length, 0, 'suppression still respects the unchanged-preference guard');
});

test('transient member lookup failures at initial, pre-publication and final refresh gates keep the record queued and recover', async t => {
  for (const failAt of [1, 2, 3]) {
    const f = await fixture(t, true);
    const roles = roleMembership(f);
    const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
    let call = 0, active = false;
    Object.assign(f.source.guild.members, { fetch: async () => {
      if (active && ++call === failAt) throw Object.assign(new Error('Service Unavailable'), { status: 503 });
      return member;
    } });
    await f.run({ gatewayMember: true });
    assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
    active = true;
    await f.editSource(`Edited gate ${failAt} ${LINK}`);
    assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true, `gate ${failAt} must keep record`);
    active = false;
    await f.registry.sweep();
    assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
    assert.equal(f.sourceEdits.length, 1);
  }
});

test('departed (10007) and definitely excluded authors at final refresh gate stop without retrying', async t => {
  for (const kind of ['departed', 'excluded'] as const) {
    const f = await fixture(t, true);
    const roles = roleMembership(f);
    const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
    let call = 0, active = false;
    Object.assign(f.source.guild.members, { fetch: async () => {
      if (active && ++call === 3) {
        if (kind === 'departed') throw Object.assign(new Error('Unknown Member'), { code: 10007 });
        roles.add(EXCLUDED_ROLE);
      }
      return member;
    } });
    await f.run({ gatewayMember: true });
    active = true;
    await f.editSource(`Edited final ${kind} ${LINK}`);
    assert.equal(f.counts().refreshes, 1);
    assert.equal(f.counts().sends, 2);
    assert.equal(f.counts().deletes, 2);
    // Sweep must not retry a departed or excluded author whose final gate stopped.
    active = false;
    await f.registry.sweep();
    assert.equal(f.counts().refreshes, 1);
    assert.equal(f.counts().sends, 2);
  }
});

test('unrelated preference change during pre-publication refresh check still returns retry', async t => {
  const f = await fixture(t, true);
  const roles = roleMembership(f);
  const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
  let call = 0, active = false;
  Object.assign(f.source.guild.members, { fetch: async () => {
    if (active && ++call === 2) {
      f.preferences({ mode: 'reply', replySuppressEmbeds: true, excludedRoleIds: [EXCLUDED_ROLE], youtubeDisplay: 'preview' });
    }
    return member;
  } });
  await f.run({ gatewayMember: true });
  active = true;
  await f.editSource(`Edited prepub ${LINK}`);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
  active = false;
  await f.registry.sweep();
  assert.equal(f.counts().sends, 2);
});

test('non-suppressing Reply and refresh skip redundant post-control member checks', async t => {
  for (const refresh of [false, true]) {
    const f = await fixture(t);
    const roles = roleMembership(f);
    const member = { id: TEST_USER_ID, guild: { id: TEST_GUILD_ID }, partial: false, roles: { cache: roles } };
    let fetches = 0;
    Object.assign(f.source.guild.members, { fetch: async () => { fetches++; return member; } });
    f.preferences({ mode: 'reply', excludedRoleIds: [EXCLUDED_ROLE] });
    await f.run(refresh ? { refresh: true, forceReply: true } : { gatewayMember: true });
    assert.equal(f.counts().sends, 1);
    assert.equal(f.counts().deletes, 0);
    assert.equal(fetches, refresh ? 3 : 2);
  }
});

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

test('author typo edits after Linky suppression regenerate real replies and carry ownership across a second edit', async t => {
  const f = await fixture(t, true); await f.run();
  let previous = f.registry.findBySource(TEST_SOURCE_ID)!;
  assert.equal(previous.sourceEmbedsSuppressed, true);
  for (const content of [`Corrected ${LINK}`, `Corrected again ${LINK}`]) {
    await f.editSource(content);
    const current = f.registry.findBySource(TEST_SOURCE_ID)!;
    assert.ok(current, 'a real confirmed replacement must remain after the edit');
    assert.notEqual(current.replacementId, previous.replacementId);
    assert.equal(current.sourceEmbedsSuppressed, true);
    assert.equal(Number(f.sent.at(-1)!.flags ?? 0) & MessageFlags.SuppressEmbeds, 0, 'the new reply must allow its own previews');
    assert.ok(f.sent.at(-1)!.content?.includes(content.split(' https://')[0]));
    assert.deepEqual((await f.journal()).records, [current]);
    previous = current;
  }
  assert.equal(f.counts().sends, 3);
  assert.equal(f.counts().deletes, 2);
  assert.equal(f.counts().refreshes, 2);
  assert.equal(f.sourceEdits.length, 1, 'refreshes never suppress again');
  assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), true);
});

test('Linky suppression ownership survives registry restart and real refresh regeneration', async t => {
  const f = await fixture(t, true); await f.run();
  const first = f.registry.findBySource(TEST_SOURCE_ID)!;
  assert.equal((await f.journal()).records[0].sourceEmbedsSuppressed, true);
  f.reload();
  assert.deepEqual(f.registry.findBySource(TEST_SOURCE_ID), first);
  await f.editSource(`After restart ${LINK}`, false);
  await f.registry.sweep();
  const refreshed = f.registry.findBySource(TEST_SOURCE_ID)!;
  assert.ok(refreshed);
  assert.notEqual(refreshed.replacementId, first.replacementId);
  assert.equal(refreshed.sourceEmbedsSuppressed, true);
  f.reload();
  assert.deepEqual(f.registry.findBySource(TEST_SOURCE_ID), refreshed);
  await f.editSource(`After second restart ${LINK}`);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
  assert.equal(f.counts().sends, 3);
  assert.equal(f.sourceEdits.length, 1);
});

test('removing the supported link after Linky suppression deletes the reply without posting', async t => {
  const f = await fixture(t, true); await f.run();
  await f.editSource('No supported link remains');
  assert.equal(f.counts().sends, 1);
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID), undefined);
  assert.deepEqual((await f.journal()).records, []);
  assert.equal(f.sourceEdits.length, 1);
});

test('user-suppressed source edits with no Linky suppression ownership respect CORE-FR-003', async t => {
  const f = await fixture(t, true); f.preferences({ mode: 'reply' }); await f.run();
  assert.equal(Object.hasOwn((await f.journal()).records[0], 'sourceEmbedsSuppressed'), false);
  f.source.flags = new MessageFlagsBitField(MessageFlags.SuppressEmbeds);
  await f.editSource(`User-suppressed ${LINK}`);
  assert.equal(f.counts().sends, 1, 'the real refresh handler must not repost a user-suppressed source');
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID), undefined);
  assert.equal(f.sourceEdits.length, 0);
  await f.run();
  assert.equal(f.counts().sends, 1);
});

test('clearing Linky suppression drops ownership on refresh and later user suppression stays strict', async t => {
  const f = await fixture(t, true); await f.run();
  f.source.flags = new MessageFlagsBitField();
  await f.editSource(`Restored embeds ${LINK}`);
  assert.equal(f.counts().sends, 2);
  assert.equal(Object.hasOwn((await f.journal()).records[0], 'sourceEmbedsSuppressed'), false);
  f.source.flags = new MessageFlagsBitField(MessageFlags.SuppressEmbeds);
  await f.editSource(`User hid embeds ${LINK}`);
  assert.equal(f.counts().sends, 2);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID), undefined);
  assert.equal(f.sourceEdits.length, 1);
});

test('abort during optional suppression keeps the already-confirmed delivery outcome', async t => {
  for (const stage of ['permission', 'edit'] as const) {
    const f = await fixture(t);
    f.hooks[stage] = async () => { f.controller.abort(); };
    await f.run();
    assert.deepEqual(f.outcomes, ['confirmed'], stage);
    assert.equal(f.counts().sends, 1, stage);
    assert.equal(f.counts().deletes, 0, stage);
    assert.equal(f.registry.isActive(f.reply.id), true, stage);
    assert.equal(f.sourceEdits.length, stage === 'edit' ? 1 : 0, stage);
  }
});

test('already-aborted delivery skips optional suppression reads entirely', async t => {
  const f = await fixture(t);
  let optionalReads = 0;
  f.hooks.replyEdit = async () => { f.controller.abort(); };
  f.hooks.permission = async () => { optionalReads++; };
  await f.run();
  assert.equal(optionalReads, 0);
  assert.equal(f.sourceEdits.length, 0);
  assert.equal(f.counts().deletes, 0);
});

test('failed owned refresh retains suppression ownership on its Retry notice and real retry delivers an unsuppressed reply', async t => {
  const f = await fixture(t, true); await f.run();
  f.unconfirm();
  await f.editSource(`Edited while provider failed ${LINK}`);
  const notice = f.registry.findBySource(TEST_SOURCE_ID)!;
  assert.ok(notice);
  assert.equal(notice.sourceEmbedsSuppressed, true);
  assert.equal(f.counts().sends, 3);
  assert.equal(f.counts().deletes, 2);
  f.reload(); f.confirm();
  assert.equal(await f.retry(), true);
  const delivered = f.registry.findBySource(TEST_SOURCE_ID)!;
  assert.ok(delivered);
  assert.notEqual(delivered.replacementId, notice.replacementId);
  assert.equal(delivered.sourceEmbedsSuppressed, true);
  assert.equal(Number(f.sent.at(-1)!.flags ?? 0) & MessageFlags.SuppressEmbeds, 0);
  assert.equal(f.counts().sends, 4);
  assert.equal(f.counts().deletes, 3);
  assert.equal(f.sourceEdits.length, 1);
});

for (const suppressedRefresh of [false, true]) test(suppressedRefresh ? 'hosted Erome owned suppressed refresh never registers a refused album control' :
  'hosted Erome Reply skips source embed suppression so album buttons remain allowed by policy', async () => {
  const client = new Client({ intents: [] }); Object.assign(client, { user: { id: TEST_BOT_ID } });
  const media = { id: 'a'.repeat(32), size: 20, sha256: 'b'.repeat(64), videoCount: 1,
    url: `https://media.example.test/media/${'a'.repeat(32)}.mp4`,
    metadata: { width: 1280, height: 720, duration: 160, fps: 24 } };
  let components: Record<string, unknown>[] = [];
  const flagEdits: MessageEditOptions[] = [];
  const replacement = botMessage({
    id: '123456789012345680', channelId: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID,
    author: { id: TEST_BOT_ID }, reference: { messageId: TEST_SOURCE_ID },
    get components() { return components.map(component => ({ toJSON: () => component })); },
    fetch: async () => replacement,
    edit: async (payload: { components?: Record<string, unknown>[] }) => { components = payload.components ?? []; return replacement; },
    delete: async () => {},
  });
  const channel = sendableChannel({ id: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID, nsfw: true,
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
    send: async (payload: { components?: Array<{ toJSON?: () => Record<string, unknown> }> }) => {
      components = (payload.components ?? []).map(c => (typeof c.toJSON === 'function' ? c.toJSON() : c) as Record<string, unknown>);
      const ready = components.map(component => component.type === ComponentType.MediaGallery ? {
        ...component, items: (component.items as Array<Record<string, unknown>>).map(item => ({ ...item,
          media: { ...(item.media as Record<string, unknown>), content_type: 'video/mp4', proxy_url: 'https://proxy.example/video', width: 1280, height: 720 } })) } : component);
      client.emit(Events.Raw, { t: 'MESSAGE_UPDATE', d: { id: replacement.id, channel_id: TEST_CHANNEL_ID, author: { id: TEST_BOT_ID }, components: ready } });
      return replacement;
    },
  });
  const source = repostSource({
    id: TEST_SOURCE_ID, channelId: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID, client, channel,
    content: 'Album https://www.erome.com/a/9f9EJu3q', author: { id: TEST_USER_ID, bot: false },
    flags: new MessageFlagsBitField(suppressedRefresh ? MessageFlags.SuppressEmbeds : 0),
    editedTimestamp: suppressedRefresh ? 1_796_644_800_000 : null,
    guild: { members: { me: { id: TEST_BOT_ID }, fetchMe: async () => ({ id: TEST_BOT_ID }) }, premiumTier: 0,
      channels: { fetch: async () => channel } },
    fetch: async () => source,
    suppressEmbeds: Message.prototype.suppressEmbeds,
    edit: async (options: MessageEditOptions) => { flagEdits.push(options); source.flags = new MessageFlagsBitField((options.flags as MessageFlagsBitField).bitfield); return source; },
  });
  let registered = 0;
  const handler = createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error() {} }, undefined, {
    platforms: ['erome'], serverPreferences: () => ({ mode: 'reply', replySuppressEmbeds: true, eromeChannels: 'all' }),
    prepareErome: async () => null,
    prepareEromeMedia: async () => media,
    bindEromeMedia: async () => true,
    releaseEromeMedia: async () => {},
    rememberRepost: async () => true,
    albums: { register: () => { registered++; return undefined; } } as never,
    suppressReplyEmbeds: async current => { await current.suppressEmbeds(true); return true; },
  });
  try {
    await handler(source as unknown as Message, suppressedRefresh
      ? { refresh: true, forceReply: true, allowSuppressedSource: true } : undefined);
  } finally { await client.destroy(); }
  assert(components.length > 0, 'the edited album still delivers its initial hosted media');
  assert.equal(registered, suppressedRefresh ? 0 : 1, 'never register a control the album policy refuses');
  assert.equal(flagEdits.length, 0);
  assert.equal(source.flags.has(MessageFlags.SuppressEmbeds), suppressedRefresh);
  const policy = createEromeAlbumPolicy({
    settings: { rewritePlatforms: ['erome'], channelIds: [], serverIds: [] },
    servers: { get: () => true, getPreferences: () => ({ mode: 'reply', replySuppressEmbeds: true, eromeChannels: 'all' }) },
    fetchMessage: async () => source as unknown as Message,
  });
  const allowed = await policy(
    { requesterId: TEST_USER_ID, channelId: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID, messageId: replacement.id,
      sourceMessageId: source.id, source: 'https://www.erome.com/a/9f9EJu3q', mode: 'automatic' },
    { user: { id: TEST_USER_ID }, guildId: TEST_GUILD_ID, channelId: TEST_CHANNEL_ID,
      guild: { id: TEST_GUILD_ID, channels: { fetch: async () => ({ id: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID, nsfw: true, parentId: null, parent: null,
        isThread: () => false, permissionsFor: () => new PermissionsBitField(PermissionsBitField.All) }) },
        members: { me: { id: TEST_BOT_ID }, fetch: async () => ({ id: TEST_USER_ID, communicationDisabledUntilTimestamp: null }) } } } as never,
  );
  assert.equal(allowed, !suppressedRefresh);
});

test('author edit racing Linky suppression still regenerates the reply once the flag is set', async t => {
  const f = await fixture(t, true);
  let releaseEdit!: () => void;
  const editStarted = new Promise<void>(resolve => {
    f.hooks.edit = async () => {
      resolve();
      await new Promise<void>(done => { releaseEdit = done; });
    };
  });
  // Override edit so Discord applies the author edit first, then sets SuppressEmbeds while the edit refresh is running.
  f.source.edit = async options => {
    f.sourceEdits.push(options);
    await f.hooks.edit();
    f.source.flags = new MessageFlagsBitField((options.flags as MessageFlagsBitField).bitfield);
    return f.source;
  };
  const delivery = f.run();
  await editStarted;
  // Discord has applied both the author's typo fix and Linky's flag edit before the REST response returns.
  f.source.flags = new MessageFlagsBitField(f.source.flags.bitfield | MessageFlags.SuppressEmbeds);
  const refresh = f.editSource(`Racing typo fix ${LINK}`);
  await refresh;
  releaseEdit();
  await delivery;
  assert.equal(f.counts().sends, 2);
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID)?.sourceEmbedsSuppressed, true);
});

test('definite 4xx suppression rejection drops the fingerprint so later user suppression stays strict', async t => {
  const f = await fixture(t, true);
  f.hooks.edit = async () => { throw { status: 403, code: 50013 }; };
  await f.run();
  assert.equal(f.source.flags.has(MessageFlags.SuppressEmbeds), false);
  // Later the author removes the embed themselves (flags-only update, editedTimestamp unchanged).
  const before = { ...f.source, flags: new MessageFlagsBitField(f.source.flags.bitfield) };
  f.source.flags = new MessageFlagsBitField(f.source.flags.bitfield | MessageFlags.SuppressEmbeds);
  let seenRecord: RepostRecord | undefined;
  await f.registry.handleSourceUpdate(before, f.source, async (_current, record) => {
    seenRecord = record;
    await f.run({ refresh: true, forceReply: true, ...(record.sourceEmbedsSuppressed ? { allowSuppressedSource: true } : {}) } as never);
  });
  assert.equal(seenRecord?.sourceEmbedsSuppressed, undefined);
  assert.equal(f.registry.findBySource(TEST_SOURCE_ID), undefined);
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.counts().sends, 1);
});
