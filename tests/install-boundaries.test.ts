import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { ApplicationCommandType, ApplicationIntegrationType, ComponentType, InteractionContextType, InteractionResponseType, InteractionType,
  MessageFlags, PermissionFlagsBits, type RESTPutAPIApplicationCommandsJSONBody } from 'discord.js';
import { createBot } from '../src/bot';
import { registerCommands } from '../src/commands/register';
import { TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID, TEST_USER_ID } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-install-boundaries-'));
after(() => rmSync(directory, { recursive: true, force: true }));

test('only the listed commands reach personal installs and DMs; every other command is server-only with its admin default', async () => {
  let body: RESTPutAPIApplicationCommandsJSONBody = [];
  await registerCommands({
    get: async () => ({ id: TEST_BOT_ID }),
    put: async (_route, options) => { body = options?.body as RESTPutAPIApplicationCommandsJSONBody; return []; },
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
function packetBot(t: TestContext, personalWrappedKey?: string) {
  const home = mkdtempSync(join(directory, 'leetify-')), keyFile = join(home, 'leetify-keys.json');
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
    async send(packet: object) {
      sent.length = 0;
      InteractionCreate.handle({ id: '40', application_id: TEST_BOT_ID, token: 'token', version: 1, channel_id: TEST_CHANNEL_ID,
        entitlements: [], attachment_size_limit: 1, app_permissions: '0', ...packet });
      await t.waitFor(() => assert(sent.length, `No answer: ${JSON.stringify(errors)}`));
      return sent[0];
    } };
}

test('discord.js sends only private Wrapped responses for a member, DM or group DM, including deferred consent', async t => {
  const bot = packetBot(t, randomBytes(32).toString('hex'));
  const edits: Record<string, any>[] = [];
  t.mock.method(bot.client.rest, 'patch', async (_route: string, options: { body: typeof edits[number] }) => {
    edits.push(options.body);
    return { ...message, flags: MessageFlags.Ephemeral, embeds: options.body.embeds };
  });
  const action = { type: InteractionType.ApplicationCommand, data: { id: '72', name: 'wrapped', type: ApplicationCommandType.ChatInput } };
  let start = '';
  for (const origin of [directMessage, groupMessage, inServer(PermissionFlagsBits.SendMessages)]) {
    const response = await bot.send({ ...origin, ...action });
    assert.equal(response.type, InteractionResponseType.ChannelMessageWithSource);
    assert.equal(response.data.flags, MessageFlags.Ephemeral);
    assert.deepEqual(response.data.allowed_mentions.parse, []);
    const button = response.data.components[0].components[0];
    assert.equal(button.label, 'Start my Wrapped');
    start = button.custom_id;
  }
  const consent = await bot.send({ ...inServer(PermissionFlagsBits.SendMessages), ...press(start) });
  assert.equal(consent.type, InteractionResponseType.DeferredChannelMessageWithSource);
  assert.equal(consent.data.flags, MessageFlags.Ephemeral);
  await t.waitFor(() => assert.equal(edits.length, 1));
  assert.match(edits[0].embeds[0].title, /enabled/);
  assert.deepEqual(edits[0].allowed_mentions.parse, []);
  const recap = await bot.send({ ...directMessage, ...action });
  assert.equal(recap.data.flags, MessageFlags.Ephemeral);
  assert.equal(recap.data.components[0].components[0].label, 'Stop & delete');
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
