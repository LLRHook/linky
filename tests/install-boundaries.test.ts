import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { ApplicationCommandType, ApplicationCommandOptionType, ApplicationIntegrationType, type Client, ComponentType, Events, InteractionContextType, InteractionResponseType, InteractionType,
  MessageFlags, PermissionFlagsBits, type RESTPutAPIApplicationCommandsJSONBody } from 'discord.js';
import { createBot } from '../src/bot';
import { emptyTotals, WrappedSnapshot } from '../src/services/WrappedSnapshot';
import { registerCommands } from '../src/commands/register';
import { publishedCommands, registered as registeredBot } from './support/command-registration';
import { TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID, TEST_USER_ID } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-install-boundaries-'));
after(() => rmSync(directory, { recursive: true, force: true }));

test('only the listed commands reach personal installs and DMs; every other command is server-only with its admin default', async () => {
  let body: RESTPutAPIApplicationCommandsJSONBody = [];
  await registerCommands({
    get: async route => route.endsWith('/commands') ? [] : { id: TEST_BOT_ID },
    put: async (_route, options) => { body = options?.body as RESTPutAPIApplicationCommandsJSONBody; return publishedCommands(); },
  });
  const { ChatInput, Message } = ApplicationCommandType;
  const everywhere = { installs: [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall],
    contexts: [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel], permission: undefined };
  const server = (permission?: bigint) => ({ installs: [ApplicationIntegrationType.GuildInstall],
    contexts: [InteractionContextType.Guild], permission: permission?.toString() });
  // A new command fails here until its audience is chosen: Discord's own defaults include DMs.
  assert.deepEqual(Object.fromEntries(body.map(command => [command.name, { type: command.type ?? ChatInput,
    installs: command.integration_types, contexts: command.contexts, permission: command.default_member_permissions ?? undefined }])), {
    help: { type: ChatInput, ...everywhere },
    personal: { type: ChatInput, ...everywhere, contexts: [InteractionContextType.BotDM, InteractionContextType.PrivateChannel] },
    fix: { type: ChatInput, ...everywhere },
    wrapped: { type: ChatInput, ...everywhere },
    report: { type: ChatInput, ...everywhere },
    'Fix with Linky': { type: Message, ...everywhere },
    'Report to Linky': { type: Message, ...everywhere },
    autofix: { type: ChatInput, ...server() },
    setup: { type: ChatInput, ...server(PermissionFlagsBits.ManageGuild) },
    settings: { type: ChatInput, ...server(PermissionFlagsBits.ManageGuild) },
    diagnose: { type: ChatInput, ...server(PermissionFlagsBits.ManageGuild) },
    leetify: { type: ChatInput, ...server(PermissionFlagsBits.ManageGuild) },
    prompt: { type: ChatInput, ...server(PermissionFlagsBits.Administrator) },
  });
});

const user = { id: TEST_USER_ID, username: 'member', discriminator: '0', avatar: null };
const SAVED_KEY = 'a'.repeat(20), NEW_KEY = 'b'.repeat(20);
const inServer = (permission: bigint) => ({ context: InteractionContextType.Guild, guild_id: TEST_GUILD_ID,
  channel: { id: TEST_CHANNEL_ID, type: 0 }, authorizing_integration_owners: { 0: TEST_GUILD_ID },
  member: { user, roles: [], permissions: String(permission), joined_at: '2026-01-01T00:00:00Z', deaf: false, mute: false, flags: 0 } });
const directMessage = { context: InteractionContextType.BotDM, channel: { id: TEST_CHANNEL_ID, type: 1, recipients: [] }, user,
  authorizing_integration_owners: { 0: '0', 1: TEST_USER_ID } };
const groupMessage = { context: InteractionContextType.PrivateChannel, channel: { id: TEST_CHANNEL_ID, type: 3, recipients: [] }, user,
  authorizing_integration_owners: { 1: TEST_USER_ID } };

const message = { id: '20', channel_id: TEST_CHANNEL_ID, author: { ...user, id: TEST_BOT_ID, bot: true }, content: '', type: 0, attachments: [],
  embeds: [], mentions: [], mention_roles: [], timestamp: '2026-01-01T00:00:00Z', edited_timestamp: null, components: [], flags: 0 };
const press = (custom_id: string) => ({ type: InteractionType.MessageComponent, message, data: { custom_id, component_type: ComponentType.Button } });
const actions = {
  '/leetify': { type: InteractionType.ApplicationCommand, data: { id: '70', name: 'leetify', type: ApplicationCommandType.ChatInput } },
  'Add key': press('linky:leetify:add'),
  'Remove key': press('linky:leetify:remove'),
  'key form': { type: InteractionType.ModalSubmit, data: { custom_id: 'linky:leetify:form', components: [{ type: ComponentType.Label, id: 1,
    component: { type: ComponentType.TextInput, id: 2, custom_id: 'key', value: NEW_KEY } }] } },
};

/** Controls of panels sent before Linky stopped accepting keys. */
const RETIRED = ['Add key', 'key form'];

/** The running bot, fed interaction packets through discord.js; only its REST calls are captured. */
function packetBot(t: TestContext, personalWrappedKey?: string, seedYear?: number) {
  const home = mkdtempSync(join(directory, 'leetify-')), keyFile = join(home, 'leetify-keys.json');
  if (personalWrappedKey && seedYear) {
    const root = join(home, 'wrapped-accounts');
    mkdirSync(root, { mode: 0o700 });
    const codec = new WrappedSnapshot(personalWrappedKey);
    writeFileSync(join(root, 'accounts.enc'), codec.seal(new Map([[codec.reference(TEST_USER_ID),
      { since: `${seedYear}-10-20`, years: { [seedYear]: { ...emptyTotals(), slash: 3, automatic: 2, confirmed: 1 } } }]])));
  }
  writeFileSync(keyFile, JSON.stringify({ [TEST_GUILD_ID]: SAVED_KEY }));
  const errors: unknown[] = [], sent: { type: number; data: Record<string, any> }[] = [];
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('ok'));
  const client = createBot({ discordToken: 'unused', channelIds: [], serverIds: [], rewritePlatforms: ['articles'], translateTweets: false,
    settingsPath: join(home, 'servers.json'), personalWrappedKey }, { info() {}, warn() {}, error: (...args: unknown[]) => { errors.push(args); } } as unknown as Parameters<typeof createBot>[1]);
  t.after(() => client.destroy());
  Object.assign(client, { user: { id: TEST_BOT_ID } });
  t.mock.method(client.rest, 'post', async (_route: string, options: { body: typeof sent[number] }) => { sent.push(options.body); return {}; });
  const { InteractionCreate } = (client as unknown as { actions: { InteractionCreate: { handle(packet: unknown): void } } }).actions;
  return { client, keyFile, errors, sent, request,
    async register() {
      for (const listener of client.listeners(Events.ClientReady)) await listener({
        ...registeredBot, user: { id: TEST_BOT_ID, tag: 'Linky' },
        guilds: { cache: new Map() },
      } as unknown as Client<true>);
    },
    async send(packet: object) {
      sent.length = 0;
      InteractionCreate.handle({ id: '40', application_id: TEST_BOT_ID, token: 'token', version: 1, channel_id: TEST_CHANNEL_ID,
        entitlements: [], attachment_size_limit: 1, app_permissions: '0', ...packet });
      await t.waitFor(() => assert(sent.length, `No answer: ${JSON.stringify(errors)}`));
      return sent[0];
    } };
}

test('discord.js keeps Wrapped private for a member, DM and group DM, including deferred deletion', async t => {
  const bot = packetBot(t, randomBytes(32).toString('hex'));
  await bot.register();
  const edits: Record<string, any>[] = [];
  t.mock.method(bot.client.rest, 'patch', async (_route: string, options: { body: typeof edits[number] }) => {
    edits.push(options.body);
    return { ...message, flags: MessageFlags.Ephemeral, embeds: options.body.embeds };
  });
  const action = { type: InteractionType.ApplicationCommand, data: { id: '72', name: 'wrapped', type: ApplicationCommandType.ChatInput } };
  const member = inServer(PermissionFlagsBits.SendMessages);
  let stop = '';
  for (const origin of [directMessage, groupMessage, member]) {
    const response = await bot.send({ ...origin, ...action });
    assert.equal(response.type, InteractionResponseType.ChannelMessageWithSource);
    assert.equal(response.data.flags, MessageFlags.Ephemeral);
    assert.deepEqual(response.data.allowed_mentions.parse, []);
    const button = response.data.components[0].components[0];
    assert.equal(button.label, 'Stop & delete');
    stop = button.custom_id;
  }
  const confirm = await bot.send({ ...member, ...press(stop) });
  assert.equal(confirm.data.flags, MessageFlags.Ephemeral);
  const erase = await bot.send({ ...member, ...press(confirm.data.components[0].components[0].custom_id) });
  assert.equal(erase.type, InteractionResponseType.DeferredChannelMessageWithSource);
  assert.equal(erase.data.flags, MessageFlags.Ephemeral);
  await t.waitFor(() => assert.equal(edits.length, 1));
  assert.match(edits[0].embeds[0].title, /is off/);
  assert.deepEqual(edits[0].allowed_mentions.parse, []);
  const off = await bot.send({ ...directMessage, ...action });
  assert.equal(off.data.flags, MessageFlags.Ephemeral);
  assert.equal(off.data.components[0].components[0].label, 'Restart my Wrapped');
  assert.deepEqual(bot.errors, []);
  assert.equal(bot.request.mock.callCount(), 0);
});

test('discord.js publishes exactly one reviewed card in the server and can remove the initiating member’s reply', async t => {
  const year = new Date().getUTCFullYear() - 1;
  const bot = packetBot(t, randomBytes(32).toString('hex'), year);
  await bot.register();
  const member = { ...inServer(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages | PermissionFlagsBits.SendMessagesInThreads),
    app_permissions: String(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages |
      PermissionFlagsBits.SendMessagesInThreads | PermissionFlagsBits.EmbedLinks) };
  const action = { type: InteractionType.ApplicationCommand, data: { id: '72', name: 'wrapped', type: ApplicationCommandType.ChatInput,
    options: [{ type: ApplicationCommandOptionType.Integer, name: 'year', value: year }] } };
  for (const origin of [directMessage, groupMessage]) {
    const dm = await bot.send({ ...origin, ...action });
    assert.equal(dm.data.flags, MessageFlags.Ephemeral);
    assert.doesNotMatch(JSON.stringify(dm.data.components), /Share here/);
  }
  const direct = await bot.send({ ...member, ...action });
  assert.equal(direct.type, InteractionResponseType.ChannelMessageWithSource);
  assert.equal(direct.data.flags, MessageFlags.SuppressNotifications);
  assert.deepEqual(direct.data.allowed_mentions, { parse: [], replied_user: false });
  assert.deepEqual(direct.data.components[0].components.map((button: any) => button.label), ['Remove card']);
  assert.doesNotMatch(JSON.stringify(direct.data), /77777777777|10-20|Stop|Only you|Share here/);
  const preview = await bot.send({ ...member, ...action, data: { ...action.data, options: [...action.data.options,
    { type: ApplicationCommandOptionType.Boolean, name: 'private', value: true }] } });
  assert.equal(preview.data.flags, MessageFlags.Ephemeral);
  assert.deepEqual(direct.data.embeds, preview.data.embeds);
  assert.match(preview.data.content, /Only you.*Share here/s);
  const share = preview.data.components[0].components[0];
  assert.equal(share.label, 'Share here');
  const published = await bot.send({ ...member, ...press(share.custom_id) });
  assert.equal(published.type, InteractionResponseType.ChannelMessageWithSource);
  assert.equal(published.data.flags, MessageFlags.SuppressNotifications);
  assert.deepEqual(published.data.allowed_mentions, { parse: [], replied_user: false });
  assert.deepEqual(published.data.embeds, preview.data.embeds);
  assert.match(JSON.stringify(published.data), /3 requests.*2 preview attempts/);
  assert.doesNotMatch(JSON.stringify(published.data), /77777777777|10-20|Stop|Only you/);
  assert.equal(published.data.components[0].components.length, 1);
  const remove = published.data.components[0].components[0];
  assert.equal(remove.label, 'Remove card');
  const repeated = await bot.send({ ...member, ...press(share.custom_id) });
  assert.equal(repeated.data.flags, MessageFlags.Ephemeral);
  const deletes: string[] = [];
  t.mock.method(bot.client.rest, 'delete', async (route: string) => { deletes.push(route); });
  // User-installed interactions may carry the server ID only on the interaction.
  const publishedMessage = { ...message, webhook_id: TEST_BOT_ID,
    flags: MessageFlags.SuppressNotifications, embeds: published.data.embeds, components: published.data.components,
    interaction_metadata: { id: '81', type: InteractionType.MessageComponent, user, interacted_message_id: '80',
      authorizing_integration_owners: member.authorizing_integration_owners } };
  const stranger = { ...member.member, user: { ...user, id: '888888888888888888' } };
  const denied = await bot.send({ ...member, member: stranger, ...press(remove.custom_id), message: publishedMessage });
  assert.equal(denied.data.flags, MessageFlags.Ephemeral);
  assert.deepEqual(deletes, []);
  const removed = await bot.send({ ...member, ...press(remove.custom_id), message: publishedMessage });
  assert.equal(removed.type, InteractionResponseType.DeferredMessageUpdate);
  await t.waitFor(() => assert.equal(deletes.length, 1));
  assert.match(decodeURIComponent(deletes[0]), /\/messages\/@original$/);
  const fromCommand = { ...publishedMessage, id: '23', guild_id: TEST_GUILD_ID, interaction_metadata: {
    id: '82', type: InteractionType.ApplicationCommand, user, authorizing_integration_owners: member.authorizing_integration_owners,
  } };
  const commandRemoval = await bot.send({ ...member, ...press(remove.custom_id), message: fromCommand });
  assert.equal(commandRemoval.type, InteractionResponseType.DeferredMessageUpdate);
  await t.waitFor(() => assert.equal(deletes.length, 2));
  assert.deepEqual(bot.errors, []);
  assert.equal(bot.request.mock.callCount(), 0);
});

test('Leetify key entry is refused privately for everyone, and /leetify and Remove key need Manage Server', { timeout: 10_000 }, async t => {
  const bot = packetBot(t);
  for (const [where, origin] of Object.entries({ 'bot DM': directMessage, 'group DM': groupMessage,
    'ordinary member': inServer(PermissionFlagsBits.SendMessages) })) {
    for (const [name, action] of Object.entries(actions)) {
      const answer = await bot.send({ ...origin, ...action });
      assert.equal(answer.type, InteractionResponseType.ChannelMessageWithSource, `${name}, ${where}`);
      assert.equal(answer.data.flags, MessageFlags.Ephemeral, `${name}, ${where}`);
      assert.match(answer.data.content, RETIRED.includes(name) ? /no longer accepts API keys/ : /in a server where you have Manage Server/, `${name}, ${where}`);
      assert.equal(answer.data.components, undefined, `${name}, ${where}`);
      assert.equal(bot.sent.length, 1, `${name}, ${where}`);
    }
  }
  // /leetify works for a server manager, so its refusals above come from the permission check. Key entry stays refused.
  const manager = inServer(PermissionFlagsBits.ManageGuild);
  const panel = await bot.send({ ...manager, ...actions['/leetify'] });
  assert.match(panel.data.content, /this server's key/);
  assert.equal(panel.data.flags, MessageFlags.Ephemeral);
  for (const origin of [manager, inServer(PermissionFlagsBits.Administrator)]) {
    for (const name of RETIRED) {
      const answer = await bot.send({ ...origin, ...actions[name as keyof typeof actions] });
      assert.equal(answer.type, InteractionResponseType.ChannelMessageWithSource, name);
      assert.equal(answer.data.flags, MessageFlags.Ephemeral, name);
      assert.match(answer.data.content, /no longer accepts API keys/, name);
      assert.equal(bot.sent.length, 1, name);
    }
  }
  await bot.client.destroy();
  assert.equal(bot.request.mock.callCount(), 0, 'no submitted key was sent to Leetify');
  assert.deepEqual(JSON.parse(readFileSync(bot.keyFile, 'utf8')), { [TEST_GUILD_ID]: SAVED_KEY });
  assert.deepEqual(bot.errors, []);
});
