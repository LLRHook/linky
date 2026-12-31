import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  InteractionContextType, InteractionType, MessageFlags, MessageFlagsBitField, PermissionFlagsBits as P,
  PermissionsBitField, type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import { WrappedCommand } from '../src/commands/wrapped';
import { REMOVE_CARD } from '../src/commands/WrappedShare';
import type { WrappedAccount, WrappedView } from '../src/services/WrappedAccount';
import { emptyTotals } from '../src/services/WrappedSnapshot';
import { buttonInteraction, commandInteraction, TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID,
  TEST_USER_ID, type InteractionEvent } from './support/discord';

const ALT = '888888888888888888';
const ALL = PermissionsBitField.All;
const access = {
  guildId: TEST_GUILD_ID, channelId: TEST_CHANNEL_ID, context: InteractionContextType.Guild,
  channel: { isThread: () => false }, authorizingIntegrationOwners: { guildId: TEST_GUILD_ID },
  memberPermissions: new PermissionsBitField(ALL), appPermissions: new PermissionsBitField(ALL),
};
const active = { status: 'active', since: '2025-05-15', totals: { ...emptyTotals(), slash: 9, manual: 4, confirmed: 3 } } as const;
const time = (instant: string) => Date.parse(instant + 'Z');

function fixture(t: TestContext, now = time('2026-12-15T12:00:00')) {
  const account: WrappedAccount = {
    view: () => active, start: () => assert.fail('already active'),
    enable: async () => assert.fail('unexpected restart'), stop: async () => assert.fail('unexpected stop'),
  };
  const cmd = new WrappedCommand(account, () => now);
  t.after(() => cmd.close());
  async function invoke(year?: number, changes: object = {}, privateView: boolean | null = null, off: boolean | null = null) {
    const events: InteractionEvent[] = [];
    await cmd.show(commandInteraction(events, { ...access, ...changes,
      options: { getInteger: () => year ?? null, getBoolean: (name: string) => name === 'private' ? privateView : off },
    }) as unknown as ChatInputCommandInteraction);
    assert.equal(events.length, 1);
    return events[0].payload;
  }
  async function open(year?: number, changes: object = {}) {
    const result = await invoke(year, changes, true);
    assert.equal(result.flags, MessageFlags.Ephemeral);
    assert.deepEqual(result.allowedMentions.parse, []);
    const share: string | undefined = result.components[0]?.toJSON().components.find(
      (b: { label: string }) => b.label === 'Share here')?.custom_id;
    return { share, text: result.content, card: result.embeds[0].toJSON() };
  }
  async function press(customId: string, changes: object = {}) {
    const events: InteractionEvent[] = [];
    const request = buttonInteraction(events, { ...access, customId, ...changes });
    assert(await cmd.press(request as unknown as ButtonInteraction));
    return events;
  }
  return { account, cmd, open, invoke, press, at: (instant: string) => { now = time(instant); } };
}

function privateOnly(events: InteractionEvent[]) {
  assert.deepEqual(events.map(e => e.name), ['reply']);
  assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
  assert.deepEqual(events[0].payload.allowedMentions.parse, []);
  assert.doesNotMatch(JSON.stringify(events), /My 2026 Linky Wrapped|secret-path|9 requests/);
  assert.doesNotMatch(JSON.stringify(events), /\/wrapped(?! (?:year:\d{4} )?(?:private|off):true\b)/);
}

test('a bare /wrapped publishes immediately for the whole channel, without settings, user IDs or pings', async t => {
  const f = fixture(t);
  const card = (await f.open()).card;
  for (const privateView of [null, false]) {
    const shared = await f.invoke(undefined, {}, privateView);
    assert.equal(shared.flags, MessageFlags.SuppressNotifications);
    assert.equal(shared.content, undefined);
    assert.deepEqual(shared.allowedMentions, { parse: [], repliedUser: false });
    assert.deepEqual(shared.embeds.map((e: any) => e.toJSON()), [card]);
    assert.deepEqual(shared.components[0].toJSON().components.map((b: any) => b.custom_id), [REMOVE_CARD]);
    assert.doesNotMatch(JSON.stringify(shared), /2025-05-15|7777777777|private|start date|Share here|Stop & delete|@/i);
  }
  for (const value of [false, true]) assert.equal((await f.invoke(undefined, {}, null, value)).flags, MessageFlags.Ephemeral);
  const preview = await f.open();
  await f.invoke();
  privateOnly(await f.press(preview.share!));
});

test('every month selects the requested UTC year before reading activity, with explicit overrides in either direction', async t => {
  const f = fixture(t);
  const reads: number[] = [];
  f.account.view = (id, year) => {
    assert.equal(id, TEST_USER_ID);
    reads.push(year);
    return { ...active, totals: { ...active.totals, slash: year === 2027 ? 32 : 15 } };
  };
  for (let month = 1; month <= 12; month++) {
    f.at(`2027-${String(month).padStart(2, '0')}-01T00:00:00`);
    for (const specified of [undefined, 2026, 2027]) {
      const year = specified ?? (month === 12 ? 2027 : 2026);
      const result = await f.invoke(specified);
      const post = month === 12 || year === 2026;
      assert.equal(result.flags, post ? MessageFlags.SuppressNotifications : MessageFlags.Ephemeral);
      assert.deepEqual(reads.splice(0), [year]);
      const card = result.embeds[0].toJSON();
      assert.equal(card.title, `My ${year} Linky Wrapped`);
      assert.equal(card.fields[0].name, year === 2027 ? '32 requests' : '15 requests');
      assert.match(card.description, year === 2027 ? /Year to date/ : /Complete year/);
      if (!post) assert.doesNotMatch(JSON.stringify(result.components), /Share here/);
    }
  }
  for (const [instant, year] of [['2027-11-30T23:59:59.999', 2026], ['2027-12-01T00:00:00', 2027],
    ['2027-12-31T23:59:59.999', 2027], ['2028-01-01T00:00:00', 2027]] as const) {
    f.at(instant);
    assert.equal((await f.invoke()).embeds[0].toJSON().title, `My ${year} Linky Wrapped`);
  }
});

test('a quiet, missing or unavailable default year never publishes activity from another period', async t => {
  const f = fixture(t);
  for (const [instant, target] of [['2027-01-01T00:00:00', 2026], ['2027-11-30T23:59:59', 2026],
    ['2027-12-01T00:00:00', 2027]] as const) {
    f.at(instant);
    for (const state of [{ status: 'stopped' }, { status: 'unavailable' }, { ...active, totals: emptyTotals() },
      { ...active, totals: null }] as WrappedView[]) {
      const reads: number[] = [];
      f.account.view = (_id, year) => { reads.push(year); return year === target ? state : active; };
      const result = await f.invoke();
      assert.equal(result.flags, MessageFlags.Ephemeral);
      assert.deepEqual(reads, [target]);
      assert.doesNotMatch(JSON.stringify(result), /9 requests|Share here/);
    }
  }
  for (const invalid of [2020, 2028]) assert.equal((await f.invoke(invalid)).flags, MessageFlags.Ephemeral);
});

test('only an intentional same-user, same-channel press publishes the exact preview once, without mentions or private controls', async t => {
  const f = fixture(t);
  const { share, card, text } = await f.open();
  assert(share && share.startsWith('linky:wrapped:share:'));
  assert.match(text, /Only you.*2025-05-15.*Share here.*this channel.*Remove card/s);
  for (const change of [{ user: { id: ALT } }, { channelId: ALT }, { guildId: ALT }])
    privateOnly(await f.press(share, change));
  privateOnly(await f.press(share.replace('share:', 'confirm:')));
  f.account.view = () => ({ ...active, totals: { ...active.totals, slash: 18 } });
  const [clicked, repeated] = await Promise.all([f.press(share), f.press(share)]);
  privateOnly(repeated);
  assert.deepEqual(clicked.map(e => e.name), ['reply']);
  const publicReply = clicked[0].payload;
  assert.equal(publicReply.flags, MessageFlags.SuppressNotifications);
  assert.deepEqual(publicReply.allowedMentions, { parse: [], repliedUser: false });
  assert.deepEqual(publicReply.embeds.map((e: any) => e.toJSON()), [card]);
  assert.equal(publicReply.content, undefined);
  const buttons = publicReply.components[0].toJSON().components;
  assert.deepEqual(buttons.map((b: any) => [b.label, b.custom_id]), [['Remove card', REMOVE_CARD]]);
  assert.match(JSON.stringify(publicReply), /9 requests/);
  assert.doesNotMatch(JSON.stringify(publicReply), /2025-05-15|Stop|delete|Only you|18 requests|77777777|88888888|https?:|@/i);
  privateOnly(await f.press(share));
});

test('shares require a completed or December recap with actual activity, and January selects a finished year first', async t => {
  const f = fixture(t);
  f.at('2026-11-30T23:59:59.999');
  assert.match((await f.open()).card.title, /2025/);
  assert.equal((await f.open(2026)).share, undefined);
  assert((await f.open(2025)).share);
  f.at('2026-12-01T00:00:00');
  assert((await f.open()).share);
  f.at('2026-12-31T23:59:59');
  const dec = (await f.open()).share!;
  f.at('2027-01-01T00:00:00');
  privateOnly(await f.press(dec));
  const jan = await f.open();
  assert(jan.share);
  assert.match(jan.card.title, /2026/);
  assert.match(jan.card.description, /Complete year/);
  assert.equal((await f.open(2027)).share, undefined);
  assert.equal((await f.open(2025)).share, undefined);
  const previous = (await f.open(2026)).share!;
  f.at('2027-01-01T00:05:00');
  privateOnly(await f.press(previous));
  f.account.view = (_id, year) => year === 2026 ? { ...active, totals: emptyTotals() } : active;
  assert.match((await f.open()).card.title, /2026/);
  assert.equal((await f.open(2026)).share, undefined);
  f.account.view = () => ({ ...active, totals: null });
  assert.equal((await f.open(2026)).share, undefined);
  f.account.view = () => active;
  f.at('2027-02-01T00:00:00');
  assert.match((await f.open()).card.title, /2026/);
  f.at('2027-12-31T23:59:59.999');
  const final = (await f.open(2026)).share!;
  f.at('2028-01-01T00:00:00');
  privateOnly(await f.press(final));
  assert.equal((await f.open(2026)).share, undefined);
});

test('no public reply in DMs, group DMs or restricted channels. Permissions are checked again on click', async t => {
  const f = fixture(t);
  const direct = { guildId: null, context: InteractionContextType.BotDM };
  for (const change of [direct, { ...direct, context: InteractionContextType.PrivateChannel }]) {
    assert.equal((await f.invoke(2026, change)).flags, MessageFlags.Ephemeral);
    assert.equal((await f.open(2026, change)).share, undefined);
  }
  const bit = (...flags: bigint[]) => new PermissionsBitField(flags);
  const member = bit(P.ViewChannel, P.SendMessages);
  const userOnly = { authorizingIntegrationOwners: { userId: TEST_USER_ID } };
  const thread = { channel: { isThread: () => true } };
  const disabled = [
    { context: InteractionContextType.BotDM }, { context: undefined }, { authorizingIntegrationOwners: null },
    { memberPermissions: bit(P.ViewChannel) }, { appPermissions: bit(P.ViewChannel, P.SendMessages) },
    { appPermissions: bit(P.ViewChannel, P.EmbedLinks) }, { ...thread, memberPermissions: member },
    { channel: null, memberPermissions: member }, { ...userOnly, memberPermissions: member },
    { authorizingIntegrationOwners: { userId: ALT } }, { authorizingIntegrationOwners: { guildId: ALT } },
  ];
  for (const change of disabled) {
    assert.equal((await f.invoke(2026, change)).flags, MessageFlags.Ephemeral);
    assert.equal((await f.open(2026, change)).share, undefined);
    const allowed = (await f.open()).share!;
    privateOnly(await f.press(allowed, change));
    privateOnly(await f.press(allowed));
  }
  for (const change of [
    { memberPermissions: member },
    { ...userOnly, memberPermissions: bit(P.ViewChannel, P.SendMessages, P.UseExternalApps) },
    { ...thread, memberPermissions: bit(P.ViewChannel, P.SendMessagesInThreads),
      appPermissions: bit(P.ViewChannel, P.SendMessagesInThreads, P.EmbedLinks) },
  ]) {
    const offer = (await f.open(2026, change)).share;
    assert(offer);
    assert.equal((await f.press(offer, change))[0].payload.flags, MessageFlags.SuppressNotifications);
  }
});

test('an expired, superseded, deleted or unavailable recap cannot be shared', async t => {
  const f = fixture(t);
  const stale = await f.open();
  const latest = await f.open();
  privateOnly(await f.press(stale.share!));
  f.cmd.close();
  privateOnly(await f.press(latest.share!));
  for (const state of [{ status: 'inactive' }, { status: 'stopped' }, { status: 'unavailable' },
    { ...active, totals: emptyTotals() }, { ...active, totals: null }] as WrappedView[]) {
    f.account.view = () => active;
    const offer = await f.open();
    f.account.view = () => state;
    privateOnly(await f.press(offer.share!));
  }
  f.account.view = () => active;
  const invalid = await f.open();
  f.account.view = () => { throw Error('secret-path'); };
  privateOnly(await f.press(invalid.share!));
});

test('a Discord error never retries a public share or sends the recap in a private error', async t => {
  const f = fixture(t);
  const { share } = await f.open();
  const attempts: InteractionEvent[] = [];
  const reply = async (payload: any) => {
    attempts.push({ name: 'reply', payload });
    if (attempts.length === 1) throw Error('secret-path');
  };
  await f.press(share!, { reply });
  assert.equal(attempts[0].payload.flags, MessageFlags.SuppressNotifications);
  privateOnly(attempts.slice(1));
  privateOnly(await f.press(share!));
  attempts.length = 0;
  const direct = commandInteraction([], { ...access, reply, options: { getInteger: () => null, getBoolean: () => null } });
  await f.cmd.show(direct as unknown as ChatInputCommandInteraction);
  assert.equal(attempts[0].payload.flags, MessageFlags.SuppressNotifications);
  privateOnly(attempts.slice(1));
});

test('Remove card uses Discord’s original requester, bot, webhook and message context even after restart', async t => {
  const f = fixture(t);
  f.cmd.close();
  f.account.view = () => assert.fail('removing a published post is independent of the private account');
  const meta = { user: { id: TEST_USER_ID }, type: InteractionType.MessageComponent };
  const message = { channelId: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID, author: { id: TEST_BOT_ID },
    webhookId: TEST_BOT_ID, interactionMetadata: meta, flags: new MessageFlagsBitField() };
  for (const change of [
    { user: { id: ALT }, message }, { message, guildId: null }, { message, channelId: ALT },
    ...[{ author: { id: ALT } }, { webhookId: ALT }, { guildId: ALT }, { interactionMetadata: null },
      { interactionMetadata: { ...meta, type: InteractionType.ModalSubmit } },
      { interactionMetadata: { ...meta, user: { id: ALT } } }, { flags: new MessageFlagsBitField(MessageFlags.Ephemeral) },
    ].map(fields => ({ message: { ...message, ...fields } })),
  ]) privateOnly(await f.press(REMOVE_CARD, change));
  assert.deepEqual((await f.press(REMOVE_CARD, { message })).map(e => e.name), ['defer', 'delete']);
  const direct = { ...message, interactionMetadata: { ...meta, type: InteractionType.ApplicationCommand } };
  privateOnly(await f.press(REMOVE_CARD, { message: direct, user: { id: ALT } }));
  assert.deepEqual((await f.press(REMOVE_CARD, { message: direct })).map(e => e.name), ['defer', 'delete']);
  assert.deepEqual((await f.press(REMOVE_CARD, { message: { ...message, guildId: null } })).map(e => e.name), ['defer', 'delete']);
  const failures: any[] = [];
  await f.press(REMOVE_CARD, { message, deferred: true, deleteReply: async () => { throw Error('secret-path'); },
    followUp: async (payload: any) => { failures.push(payload); } });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].flags, MessageFlags.Ephemeral);
  assert.doesNotMatch(JSON.stringify(failures), /secret-path/);
});
