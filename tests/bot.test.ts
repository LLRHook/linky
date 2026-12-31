import { repostControls } from '../src/services/RepostPresentation';
import { YouTubeStats } from '../src/services/YouTubeStats';
import { formatYouTubeStatistics } from '../src/services/YouTube';
import { REPLY_PAGE_MARKER, ReplyThreads } from '../src/services/ReplyThreads';
import { ReplyCleanupJournal } from '../src/services/ReplyCleanupJournal';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { WrappedSnapshot } from '../src/services/WrappedSnapshot';
import { PersonalWrapped } from '../src/services/PersonalWrapped';
import { after, afterEach, beforeEach, mock, test, type TestContext } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Collection, ComponentType, Events, GatewayIntentBits, MessageFlags, MessageFlagsBitField, MessageType, Partials, PermissionFlagsBits, PermissionsBitField, Routes, type APIEmbed, type ClientEvents, type Interaction, type Guild, type Message, type MessageCreateOptions, type InteractionReplyOptions } from 'discord.js';
import { createBot, RESTARTING_REPLY, SHUTDOWN_DRAIN_MS } from '../src/bot';
import { buttonInteraction, commandInteraction, repostSource, type InteractionEvent } from './support/discord';
import type { Config } from '../src/config';
import { data } from '../src/commands/help';
import { REWRITE_PLATFORMS } from '../src/services/LinkConfiguration';
import { commandDefinitions, registerCommands } from '../src/commands/register';
import { publishedCommands, registered as registeredBot } from './support/command-registration';
import { ServerSettings, type ServerPreferences } from '../src/services/ServerSettings';
import { RepostRegistry } from '../src/services/RepostRegistry';
import { PersonalPreferences } from '../src/services/PersonalPreferences';
import { CATCH_UP_CLOCK_MARGIN_MS, CATCH_UP_MESSAGE_LIMIT, snowflakeBefore } from '../src/services/ServiceCheckpoint';

const directory = mkdtempSync(join(tmpdir(), 'linky-bot-tests-'));
after(() => rmSync(directory, { recursive: true, force: true }));

const settings: Config = {
  discordToken: 'unused', channelIds: ['configured-channel'], serverIds: [],
  rewritePlatforms: ['x', 'instagram', 'tiktok'], translateTweets: true,
  settingsPath: join(directory, 'unused.json'),
};
const clients: Client[] = [];
// Status labels are checked even with translation off; tests never contact a public provider.
beforeEach(() => { mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 503 })); });
afterEach(async () => { await Promise.all(clients.splice(0).map(client => client.destroy())); mock.restoreAll(); });

function fixture(overrides: Partial<Config> = {}, servers = new ServerSettings(settings.settingsPath),
  startMedia?: Parameters<typeof createBot>[3]) {
  const logs: unknown[] = [];
  const errors: unknown[] = [];
  const warnings: unknown[] = [];
  const client = createBot({ ...settings, ...overrides }, {
    info: (...args: unknown[]) => logs.push(args), warn: (...args: unknown[]) => warnings.push(args),
    error: (...args: unknown[]) => errors.push(args),
  } as Parameters<typeof createBot>[1], servers, startMedia);
  clients.push(client);
  return { client, logs, errors, warnings };
}

const predicates = {
  isChatInputCommand: () => false, isMessageContextMenuCommand: () => false,
  isModalSubmit: () => false, isButton: () => false, isStringSelectMenu: () => false, isChannelSelectMenu: () => false, isRoleSelectMenu: () => false,
};

test('startup records configured counts without exposing the operator allowlists', () => {
  const { logs } = fixture({ channelIds: ['private-channel'], serverIds: ['private-server', 'another-server'] });
  assert.doesNotMatch(JSON.stringify(logs), /private-channel|private-server|another-server/);
  assert.match(JSON.stringify(logs), /"configuredChannels":1/);
  assert.match(JSON.stringify(logs), /"configuredServers":2/);
});

async function dispatch(client: Client, input: Record<string, unknown>): Promise<void> {
  for (const listener of client.listeners(Events.InteractionCreate)) {
    await listener({ ...predicates, ...input } as unknown as Interaction);
  }
}

async function command(client: Client, name: string, channelId = 'configured-channel', guildId: string | null = 'configured-server') {
  const replies: InteractionReplyOptions[] = [];
  await dispatch(client, {
    isChatInputCommand: () => true, commandName: name, channelId, guildId,
    reply: async (payload: InteractionReplyOptions) => { replies.push(payload); },
  });
  return replies;
}

test('Wrapped records dispatch and finalized preview counts separately and drains them on shutdown', async () => {
  const root = mkdtempSync(join(directory, 'wrapped-'));
  const { client, errors } = fixture({ settingsPath: join(root, 'servers.json'), rewritePlatforms: ['x', 'articles'] });
  const events: InteractionEvent[] = [];
  const input = 'https://publisher.example.com/news/article https://x.com/jack/status/20';
  await dispatch(client, commandInteraction(events, { commandName: 'fix', isChatInputCommand: () => true,
    options: { getString: () => input } }));
  await dispatch(client, commandInteraction(events, { commandName: 'Fix with Linky', isMessageContextMenuCommand: () => true,
    targetMessage: { content: input } }));
  await dispatch(client, buttonInteraction(events, { isButton: () => true, customId: 'linky:copy-link', message: { components: [] } }));
  await dispatch(client, { isChatInputCommand: () => true, commandName: 'unregistered' });
  await client.destroy();
  assert.deepEqual(errors, []);
  assert.deepEqual(events.map(event => event.name), ['reply', 'reply', 'reply']);
  const folder = join(root, 'usage-daily');
  const json = readdirSync(folder).map(name => readFileSync(join(folder, name), 'utf8'));
  assert.doesNotMatch(json.join(''), /https|publisher|jack|777777777|123456789|987654321|unregistered/);
  const counts: Record<string, number> = {};
  for (const text of json) for (const [key, n] of Object.entries(JSON.parse(text).counts as Record<string, number>))
    counts[key] = (counts[key] ?? 0) + n;
  assert.equal(counts['call.slash.fix'], 1);
  assert.equal(counts['call.message.fix'], 1);
  assert.equal(counts['call.button.copy-link'], 1);
  assert.equal(counts['attempt.manual.mixed.unsupported'], 2);
  assert.equal(counts['path.explicit'], 2);
});

test('personal Wrapped counts the first disclosed fix, skips one request and respects a stop across restart', async t => {
  const root = mkdtempSync(join(directory, 'wrapped-user-'));
  const personalWrappedKey = randomBytes(32).toString('hex');
  const options: Partial<Config> = { settingsPath: join(root, 'servers.json'), personalWrappedKey, rewritePlatforms: ['x', 'articles'] };
  const file = join(root, 'wrapped-accounts', 'accounts.enc');
  const codec = new WrappedSnapshot(personalWrappedKey);
  const decode = () => codec.open(readFileSync(file), new Date().toISOString().slice(0, 10));
  let f = fixture(options);
  async function wrapped(customId?: string, id = '777777777777777777', off = false) {
    const events: InteractionEvent[] = [];
    await dispatch(f.client, commandInteraction(events, { user: { id }, customId, commandName: 'wrapped',
      isRepliable: () => true, isChatInputCommand: () => !customId, isButton: () => Boolean(customId),
      options: { getInteger: () => new Date().getUTCFullYear(), getBoolean: () => off } }));
    assert.deepEqual(f.errors, []);
    assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
    const data = events.at(-1)!.payload;
    return { text: JSON.stringify(data), first: data.components?.[0]?.toJSON().components[0].custom_id as string };
  }
  async function fix(skip = false, id = '777777777777777777') {
    const events: InteractionEvent[] = [];
    await dispatch(f.client, commandInteraction(events, { user: { id }, isChatInputCommand: () => true, commandName: 'fix',
      options: { getBoolean: (name: string) => name === 'skip_wrapped' && skip,
        getString: () => 'https://publisher.example.com/news/article https://x.com/jack/status/20' } }));
    assert.ok(events.length);
    assert.deepEqual(f.errors, []);
  }

  await t.waitFor(() => assert.equal(decode().size, 0));
  const counted = t.mock.method(PersonalWrapped.prototype, 'call');
  const activated = t.mock.method(PersonalWrapped.prototype, 'start');
  await fix(); // No auto-start before the updated global commands are registered.
  assert.equal(activated.mock.callCount(), 0);
  assert.deepEqual(counted.mock.calls[0]?.arguments, ['777777777777777777', 'slash.fix']);
  assert.match((await wrapped()).text, /restart/i);
  await startBot(f.client);
  const other = '888888888888888888';
  await fix(true, other);
  assert.match((await wrapped(undefined, other, true)).text, /Wrapped is off/);
  assert.deepEqual([...decode()], [[codec.reference(other), null]]);
  await fix();
  await fix(true);
  const current = await wrapped();
  assert.match(current.text, /1 request.*1 preview attempt.*\*\*1\*\* Manual/);
  await f.client.destroy();
  assert.equal(decode().size, 2);

  f = fixture(options);
  await startBot(f.client);
  const restarted = await wrapped();
  assert.match(restarted.text, /1 request.*1 preview attempt/);
  assert.match((await wrapped(current.first)).text, /expired/);
  const prompt = await wrapped(restarted.first);
  assert(decode().get(codec.reference('777777777777777777')));
  assert.match((await wrapped(prompt.first)).text, /deleted/);
  assert.equal(decode().get(codec.reference('777777777777777777')), null);
  await fix();
  assert.match((await wrapped()).text, /Wrapped is off/);
  await f.client.destroy();

  f = fixture(options);
  await startBot(f.client);
  const off = await wrapped();
  await fix();
  assert.match(off.text, /Wrapped is off/);
  assert.match((await wrapped(off.first)).text, /on again/);
  assert.match((await wrapped()).text, /0 requests.*0 preview attempts/);
  await f.client.destroy();
  const folder = join(root, 'usage-daily');
  const days = readdirSync(folder).map(name => readFileSync(join(folder, name), 'utf8'));
  assert.doesNotMatch(days.join(''), /77777777|88888888|enable|confirm:|linky:wrapped|publisher|jack|skip_wrapped/);
  const total = (label: string) => days.reduce((n, json) => n + (JSON.parse(json).counts[label] ?? 0), 0);
  assert.equal(total('call.slash.wrapped'), 6);
  assert.equal(total('call.slash.fix'), 6);
  assert.equal(total('attempt.manual.mixed.unsupported'), 6);
});

test('personal storage faults cannot prevent normal /fix delivery or anonymous counts', async t => {
  const root = mkdtempSync(join(directory, 'wrapped-store-failure-'));
  writeFileSync(join(root, 'wrapped-accounts'), 'private-state');
  const f = fixture({ settingsPath: join(root, 'servers.json'), personalWrappedKey: randomBytes(32).toString('hex'),
    rewritePlatforms: ['x', 'articles'] });
  await startBot(f.client);
  await t.waitFor(() => assert.match(JSON.stringify(f.warnings), /Personal Wrapped needs attention/));
  const events: InteractionEvent[] = [];
  await dispatch(f.client, commandInteraction(events, { isChatInputCommand: () => true, commandName: 'fix',
    options: { getBoolean: () => null, getString: () => 'https://publisher.example.com/news/article https://x.com/jack/status/20' } }));
  assert.ok(events.length);
  assert.deepEqual(f.errors, []);
  assert.doesNotMatch(JSON.stringify(f.warnings), /private-state|wrapped-store-failure|7777777777/);
  await f.client.destroy();
  const folder = join(root, 'usage-daily');
  const days = readdirSync(folder).map(name => JSON.parse(readFileSync(join(folder, name), 'utf8')));
  assert.equal(days.reduce((n, day) => n + (day.counts['call.slash.fix'] ?? 0), 0), 1);
  assert.equal(days.reduce((n, day) => n + (day.counts['attempt.manual.mixed.unsupported'] ?? 0), 0), 1);
});

test('a broken Wrapped directory leaves the response intact and logs a bounded warning', async () => {
  const root = mkdtempSync(join(directory, 'wrapped-failure-'));
  writeFileSync(join(root, 'usage-daily'), 'private-state');
  const { client, warnings, errors } = fixture({ settingsPath: join(root, 'servers.json') });
  const events: InteractionEvent[] = [];
  await dispatch(client, buttonInteraction(events, { isButton: () => true, customId: 'linky:copy-link', message: { components: [] } }));
  await client.destroy();
  assert.deepEqual(errors, []);
  assert.deepEqual(events.map(event => event.name), ['reply']);
  assert.match(JSON.stringify(warnings), /write_failed/);
  assert.doesNotMatch(JSON.stringify(warnings), /private-state|usage-daily|wrapped-failure/);
});

async function retryFixture(t: TestContext) {
  const caseDirectory = mkdtempSync(join(directory, 'shared-retry-'));
  const settingsPath = join(caseDirectory, 'servers.json'), journalPath = join(caseDirectory, 'reposts.json');
  const botId = '1491240385031311470', authorId = '777777777777777777', memberId = '666666666666666666';
  const guildId = '987654321098765432', channelId = '123456789012345678';
  const now = BigInt(Date.now() - 1_420_070_400_000) << 22n;
  const record = { guildId, channelId, sourceId: String(now + 1n), replacementId: String(now + 2n), authorId, mode: 'reply' as const };
  writeFileSync(journalPath, JSON.stringify({ records: [record], remove: [], refresh: [] }));
  const f = fixture({ settingsPath, channelIds: [channelId], rewritePlatforms: ['x'], translateTweets: false }, new ServerSettings(settingsPath));
  Object.assign(f.client, { user: { id: botId } });
  const reads: string[] = [];
  const state = { permissions: new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
    timeout: null as number | null, thread: false, wrongMember: false, failMember: false, failChannel: false };
  const source = { id: record.sourceId, guildId, channelId, author: { id: authorId }, content: 'https://x.com/test/status/20', editedTimestamp: null };
  const replacement = { id: record.replacementId, guildId, channelId, author: { id: botId },
    delete: async () => assert.fail('The authorization fixture must not delete its preview') };
  const channel = { id: channelId, guildId, isThread: () => state.thread,
    permissionsFor: () => state.permissions,
    messages: { fetch: async (options: { message: string }) => options.message === source.id ? source : replacement } };
  const guild = { id: guildId,
    members: { fetch: async (options: { user: string; force: boolean }) => {
      assert.equal(options.force, true); reads.push(`member:${options.user}`);
      if (state.failMember) throw Error('Member no longer exists');
      return { id: state.wrongMember ? botId : options.user, communicationDisabledUntilTimestamp: state.timeout };
    } },
    channels: { fetch: async (id: string, options: { force: boolean }) => {
      assert.equal(id, channelId); assert.equal(options.force, true); reads.push('channel');
      if (state.failChannel) throw Error('Channel unavailable');
      return channel;
    } } };
  t.mock.method(f.client.guilds, 'fetch', async (id: string) => { assert.equal(id, guildId); return guild as unknown as Guild; });
  t.mock.method(f.client.channels, 'fetch', async (id: string) => { assert.equal(id, channelId); return channel as never; });
  for (const listener of f.client.listeners(Events.ClientReady)) await listener({
    ...registeredBot, user: { id: botId, tag: 'Linky' },
    guilds: { cache: new Map() },
  } as unknown as Client<true>);
  const click = async (actor = memberId) => {
    const replies: string[] = [];
    const input = { isButton: () => true, customId: 'linky:retry', guildId, channelId,
      user: { id: actor }, message: replacement, deferred: false,
      // Cached administrator privileges must not bypass the fresh channel/member check.
      memberPermissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
      deferReply: async (value: { flags?: number }) => { assert.equal(value.flags, MessageFlags.Ephemeral); input.deferred = true; },
      editReply: async (value: { content: string }) => { replies.push(value.content); },
      reply: async (value: { content: string }) => { replies.push(value.content); },
    };
    await dispatch(f.client, input);
    return replies;
  };
  return { ...f, record, source, state, guild, channel, reads, click, authorId, memberId };
}

test('clicking Retry on another member’s post routes the personal attempt to the clicking user', async t => {
  const receipts: [string, string, boolean][] = [];
  t.mock.method(PersonalWrapped.prototype, 'begin', (id: string, mode: string) =>
    (confirmed: boolean) => { receipts.push([id, mode, confirmed]); });
  const f = await retryFixture(t);
  t.mock.method(RepostRegistry.prototype, 'retry', async (record: Parameters<RepostRegistry['retry']>[0],
    regenerate: Parameters<RepostRegistry['retry']>[1]) => {
    const source = repostSource({ ...f.source, channel: { ...f.channel, isSendable: () => true,
      permissionsFor: () => new PermissionsBitField(0n) } });
    await regenerate(source, record);
    return false;
  });
  await f.click(f.memberId);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(receipts, [[f.memberId, 'manual', false]]);
});

test('Retry accepts ordinary channel members using fresh access, thread-send and timeout checks', async t => {
  const attempts: string[] = [];
  t.mock.method(RepostRegistry.prototype, 'retry', async (record: { authorId: string }) => { attempts.push(record.authorId); return false; });
  const cases: [string, boolean, (f: Awaited<ReturnType<typeof retryFixture>>) => void][] = [
    ['ordinary member', true, () => {}],
    ['missing View', false, f => { f.state.permissions = new PermissionsBitField(PermissionFlagsBits.SendMessages); }],
    ['missing Send', false, f => { f.state.permissions = new PermissionsBitField(PermissionFlagsBits.ViewChannel); }],
    ['active timeout', false, f => { f.state.timeout = Date.now() + 60_000; f.state.permissions = new PermissionsBitField(PermissionFlagsBits.Administrator); }],
    ['expired timeout', true, f => { f.state.timeout = Date.now() - 1; }],
    ['thread without thread-send', false, f => { f.state.thread = true; }],
    ['thread member', true, f => { f.state.thread = true; f.state.permissions = new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads]); }],
    ['missing member', false, f => { f.state.failMember = true; }],
    ['unavailable channel', false, f => { f.state.failChannel = true; }],
    ['wrong member', false, f => { f.state.wrongMember = true; }],
    ['wrong guild', false, f => { f.guild.id = '111111111111111111'; }],
    ['wrong channel', false, f => { f.channel.id = '111111111111111111'; }],
    ['cross-guild channel', false, f => { f.channel.guildId = '111111111111111111'; }],
  ];
  for (const [name, allowed, change] of cases) {
    const f = await retryFixture(t); change(f);
    const count = attempts.length;
    const replies = await f.click();
    assert.equal(attempts.length - count, Number(allowed), name);
    if (allowed) assert.equal(attempts.at(-1), f.authorId, 'Retry preserves the original Remove owner');
    else assert.match(replies.at(-1)!, /view and send|Could not verify/, name);
    assert.deepEqual(f.errors, [], name);
  }
});

test('Retry rechecks a revoked author and shares its cooldown across eligible members', async t => {
  let attempts = 0;
  t.mock.method(RepostRegistry.prototype, 'retry', async () => { attempts++; return false; });
  const f = await retryFixture(t);
  f.state.permissions = new PermissionsBitField(PermissionFlagsBits.ViewChannel);
  assert.match((await f.click(f.authorId)).at(-1)!, /view and send/);
  assert.equal(attempts, 0);
  f.state.permissions.add(PermissionFlagsBits.SendMessages);
  await f.click();
  assert.equal(attempts, 1);
  assert.match((await f.click(f.authorId)).at(-1)!, /Wait 30 seconds/);
  assert.equal(attempts, 1);
  assert.deepEqual(f.reads.filter(read => read.startsWith('member:')), [
    `member:${f.authorId}`, `member:${f.memberId}`, `member:${f.authorId}`,
  ]);
});

test('Retry preserves its existing preview when the operator no longer allows Erome', async t => {
  t.mock.method(RepostRegistry.prototype, 'retry', async () => assert.fail('Blocked Erome must not start retry cleanup'));
  const f = await retryFixture(t);
  f.source.content = 'https://www.erome.com/a/example1';
  assert.match((await f.click()).at(-1)!, /Erome is unavailable/);
  assert.deepEqual(f.errors, []);
});

test('link bot requests message access without privileged member access', () => {
  const { client } = fixture();
  assert.deepEqual(client.options.intents.toArray().sort(), ['Guilds', 'GuildMessages', 'MessageContent'].sort());
  assert.equal(client.options.intents.has(GatewayIntentBits.GuildMembers), false);
  assert.equal(client.options.intents.has(GatewayIntentBits.DirectMessages), false);
  assert.deepEqual(client.options.partials, [Partials.Message]);
  assert.equal(client.listenerCount(Events.MessageCreate), 1);
  for (const event of [Events.MessageUpdate, Events.MessageDelete, Events.MessageBulkDelete]) {
    assert.equal(client.listenerCount(event), 1);
  }
});

test('an unconfigured bot listens for messages so setup can activate it without restarting', () => {
  const { client } = fixture({ channelIds: [] });
  assert.deepEqual(client.options.intents.toArray().sort(), ['Guilds', 'GuildMessages', 'MessageContent'].sort());
  assert.equal(client.listenerCount(Events.MessageCreate), 1);
});

test('video hosting starts only when configured and shuts down after pending startup completes', async () => {
  let starts = 0, closes = 0, finish!: () => void;
  const releases: string[] = [];
  const ready = new Promise<void>(resolve => { finish = resolve; });
  const startMedia: NonNullable<Parameters<typeof createBot>[3]> = async () => {
    starts++; await ready;
    return { prepare: async () => null, bind: async () => true, unbind: async () => {}, cancelReservation: () => {},
      release: async id => { releases.push(id); }, close: async () => { closes++; } };
  };
  fixture({}, undefined, startMedia);
  assert.equal(starts, 0);
  const { client } = fixture({ eromeMedia: { key: 'unused', workerBaseUrl: 'https://workers.example.test',
    publicBaseUrl: 'https://media.example.test', directory, port: 8092 } }, undefined, startMedia);
  assert.equal(starts, 1);
  client.emit(Events.MessageDelete, { id: '123456789012345678' } as ClientEvents[Events.MessageDelete][0]);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(releases, []);
  const closing = client.destroy(); assert.equal(closes, 0);
  finish(); await closing;
  assert.equal(closes, 1); assert.deepEqual(releases, ['123456789012345678']);
  clients.splice(clients.indexOf(client), 1);
});

test('failed optional media startup leaves normal bot commands available', async () => {
  const { client, errors } = fixture({ eromeMedia: { key: 'unused', workerBaseUrl: 'https://workers.example.test',
    publicBaseUrl: 'https://media.example.test', directory, port: 8092 } }, undefined,
  async () => { throw Error('Storage unavailable'); });
  const replies = await command(client, 'help');
  await client.destroy();
  assert.equal(replies.length, 1); assert.deepEqual(errors, []);
});

test('configured media startup failure retains cleanup until a successful bot restart releases the binding', { timeout: 10_000 }, async t => {
  const startupSweeps: Promise<void>[] = [];
  const sweep = RepostRegistry.prototype.sweep;
  t.mock.method(RepostRegistry.prototype, 'sweep', function (this: RepostRegistry) {
    const pending = sweep.call(this);
    startupSweeps.push(pending);
    return pending;
  });
  const caseDirectory = mkdtempSync(join(directory, 'media-cleanup-'));
  const settingsPath = join(caseDirectory, 'servers.json'), journalPath = join(caseDirectory, 'reposts.json');
  const botId = '1491240385031311470', authorId = '777777777777777777';
  const guildId = '987654321098765432', channelId = '123456789012345678';
  const snowflake = BigInt(Date.now() - 1_420_070_400_000) << 22n;
  const record = { guildId, channelId, sourceId: String(snowflake + 1n), replacementId: String(snowflake + 2n),
    authorId, mode: 'reply' as const };
  const saved = new RepostRegistry({ path: journalPath, botUserId: botId,
    fetchMessage: async () => assert.fail('Saving ownership must not fetch Discord'), canRetry: async () => false });
  assert.equal(await saved.remember(record), true); saved.stop();
  const journal = () => JSON.parse(readFileSync(journalPath, 'utf8')) as {
    records: typeof record[]; remove: string[]; refresh: string[];
  };
  let previewExists = true, deletes = 0;
  const source = { id: record.sourceId, guildId, channelId, author: { id: authorId },
    content: 'https://www.erome.com/a/Album123', editedTimestamp: null,
    delete: async () => assert.fail('Hosted-media cleanup must preserve the original') };
  const replacement = { id: record.replacementId, guildId, channelId, author: { id: botId },
    delete: async () => { previewExists = false; deletes++; } };
  const channel = { messages: { fetch: async (options: { message: string; force: boolean }) => {
    assert.equal(options.force, true);
    if (options.message === record.sourceId) return source;
    assert.equal(options.message, record.replacementId);
    return previewExists ? replacement : null;
  } } };
  const overrides: Partial<Config> = { settingsPath, channelIds: [channelId], translateTweets: false,
    eromeMedia: { key: 'unused', workerBaseUrl: 'https://workers.example.test', publicBaseUrl: 'https://media.example.test',
      directory: join(caseDirectory, 'media'), port: 8092 } };
  const startBot = async (startMedia: NonNullable<Parameters<typeof createBot>[3]>) => {
    const sweepCount = startupSweeps.length;
    const f = fixture(overrides, new ServerSettings(settingsPath), startMedia);
    Object.assign(f.client, { user: { id: botId } });
    t.mock.method(f.client.channels, 'fetch', async (id: string) => {
      if (id === record.replacementId) throw Object.assign(new Error('Unknown thread'), { code: 10003 });
      assert.equal(id, channelId);
      return channel as unknown as Awaited<ReturnType<typeof f.client.channels.fetch>>;
    });
    for (const listener of f.client.listeners(Events.ClientReady)) await listener({
      ...registeredBot, user: { id: botId, tag: 'Linky' },
      guilds: { cache: new Map() },
    } as unknown as Client<true>);
    assert.deepEqual(f.errors, []);
    assert.equal(startupSweeps.length, sweepCount + 1, 'Readiness must start ownership reconciliation');
    return { ...f, startupCleanup: startupSweeps[sweepCount] };
  };

  const failed = await startBot(async () => { throw Error('Storage unavailable'); });
  const replies: string[] = [];
  const copied: string[] = [];
  await dispatch(failed.client, { isButton: () => true, customId: 'linky:copy-link', guildId, channelId, user: { id: 'someone-else' },
    message: { id: replacement.id, components: repostControls('https://x.com/jack/status/20') },
    reply: async (payload: { content: string }) => { copied.push(payload.content); } });
  assert.deepEqual(copied, ['https://x.com/jack/status/20'], 'any viewer can copy the link');
  await dispatch(failed.client, { isButton: () => true, customId: 'linky:remove', guildId, channelId,
    user: { id: authorId }, message: replacement, deferred: true,
    editReply: async (payload: { content: string }) => { replies.push(payload.content); },
  });
  assert.deepEqual(replies, ['Could not remove the repost yet. Linky will retry.']);
  assert.equal(previewExists, false); assert.equal(deletes, 1);
  assert.deepEqual(journal(), { records: [record], remove: [record.replacementId], refresh: [] });
  await failed.client.destroy(); clients.splice(clients.indexOf(failed.client), 1);

  const released: string[] = [], bindings = new Set([record.replacementId]);
  const restored = await startBot(async () => ({ prepare: async () => null, bind: async () => true, unbind: async () => {}, cancelReservation: () => {},
    release: async id => {
      assert.equal(previewExists, false, 'The bot releases media only after confirmed Discord removal');
      bindings.delete(id); released.push(id);
    }, close: async () => {},
  }));
  // start() deliberately launches cleanup in the background. Its release callback runs before
  // the final durable write, so await that exact sweep instead of racing disk I/O with polling.
  await restored.startupCleanup;
  assert.deepEqual(restored.warnings, [], 'A cleanup failure must not be hidden as a polling timeout');
  assert.deepEqual(released, [record.replacementId]);
  assert.equal(bindings.size, 0);
  assert.deepEqual(journal(), { records: [], remove: [], refresh: [] });
  assert.equal(deletes, 1, 'Restart reconciles the missing reply without deleting it again');
  assert.deepEqual(restored.errors, []);
});

for (const hasSystemChannel of [true, false]) {
  test(`joining a server sends nothing (${hasSystemChannel ? 'with' : 'without'} a system channel)`, async () => {
    const { client, logs } = fixture();
    let sends = 0;
    const channel = { send: async () => { sends++; } };
    const guild = { id: '111111111111111111', systemChannel: hasSystemChannel ? channel : null, channels: { cache: new Map([['general', channel]]) } };
    client.emit(Events.GuildCreate, guild as unknown as Guild);
    for (const listener of client.listeners(Events.ClientReady)) await listener({ user: { id: '1491240385031311470', tag: 'Linky#0805' }, guilds: { cache: new Map([[guild.id, guild]]) },
      ...registeredBot,
    } as unknown as Client<true>);
    assert.equal(sends, 0);
    assert.ok(logs.some(entry => JSON.stringify(entry).includes('Logged in as Linky#0805')));
    assert.ok(logs.some(entry => JSON.stringify(entry).includes('Serving 1 guild(s).')));
  });
}

test('/help describes the active link features privately and without mentions', async () => {
  const { client } = fixture();
  const replies = await command(client, 'help');
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, MessageFlags.Ephemeral);
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
  assert.match(replies[0].content!, /enabled in this channel/);
  assert.match(replies[0].content!, /outdated.*reselect \/fix.*Apps → Fix with Linky/);
  assert.match(replies[0].content!, /X, Instagram, TikTok/);
  assert.match(replies[0].content!, /English with a small source-language label/);
  for (const page of ['privacy', 'terms', 'support']) assert.ok(replies[0].content!.includes(`https://linkybot.dev/${page}`));
  assert.match(replies[0].content!, /rule violations.*copyright.*correction or deletion.*@gmail\.com/);
});

test('/autofix dispatch saves a private per-server choice and restart cleanup retains only joined guilds', async () => {
  const path = join(mkdtempSync(join(directory, 'personal-dispatch-')), 'servers.json');
  const guildId = '111111111111111111', departed = '222222222222222222', userId = '333333333333333333';
  const personalPath = join(path, '..', 'personal-preferences.json');
  const first = fixture({ settingsPath: path });
  for (const guild of [guildId, departed]) first.client.guilds.cache.set(guild, { id: guild } as Guild);
  const replies: string[] = [];
  for (const guild of [guildId, departed]) await dispatch(first.client, {
    isChatInputCommand: () => true, commandName: 'autofix', guildId: guild, user: { id: userId },
    options: { getBoolean: () => false },
    deferReply: async (value: { flags: number }) => assert.equal(value.flags, MessageFlags.Ephemeral),
    editReply: async (value: { content: string; allowedMentions: unknown }) => {
      assert.deepEqual(value.allowedMentions, { parse: [] }); replies.push(value.content);
    },
  });
  await first.client.destroy();
  assert.equal(replies.length, 2);
  assert.ok(replies.every(reply => reply.startsWith('Automatic fixing is off')));
  assert.deepEqual(JSON.parse(readFileSync(personalPath, 'utf8')), { [guildId]: [userId], [departed]: [userId] });
  const restarted = fixture({ settingsPath: path });
  for (const listener of restarted.client.listeners(Events.ClientReady)) await listener({
    ...registeredBot, user: { id: '1491240385031311470', tag: 'Linky' },
    guilds: { cache: new Map([[guildId, {}]]) },
  } as unknown as Client<true>);
  assert.deepEqual(JSON.parse(readFileSync(personalPath, 'utf8')), { [guildId]: [userId] });
  restarted.client.emit(Events.GuildDelete, { id: guildId } as Guild);
  await restarted.client.destroy();
  assert.deepEqual(JSON.parse(readFileSync(personalPath, 'utf8')), {});
  assert.deepEqual([...first.errors, ...restarted.errors], []);
});

test('/autofix cannot recreate departed-guild records after a delayed acknowledgement and works after rejoin', async () => {
  const caseDirectory = mkdtempSync(join(directory, 'personal-departure-race-'));
  const settingsPath = join(caseDirectory, 'servers.json'), personalPath = join(caseDirectory, 'personal-preferences.json');
  const guildId = '111111111111111111', userId = '333333333333333333';
  const { client, errors } = fixture({ settingsPath });
  const guild = { id: guildId } as Guild;
  client.guilds.cache.set(guildId, guild);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const replies: string[] = [];
  const input = {
    isChatInputCommand: () => true, commandName: 'autofix', guildId, user: { id: userId },
    options: { getBoolean: () => false },
    deferReply: async (value: { flags: number }) => { assert.equal(value.flags, MessageFlags.Ephemeral); await gate; },
    editReply: async (value: { content: string; allowedMentions: unknown }) => {
      assert.deepEqual(value.allowedMentions, { parse: [] }); replies.push(value.content);
    },
  };
  const pending = dispatch(client, input);
  // Discord removes the guild from its cache before emitting GuildDelete.
  client.guilds.cache.delete(guildId);
  client.emit(Events.GuildDelete, guild);
  await new Promise<void>(resolve => setImmediate(resolve));
  release(); await pending;
  assert.equal(new PersonalPreferences(personalPath).isOptedOut(guildId, userId), false,
    'the delayed command must not restore a record after departure cleanup');
  assert.match(replies[0], /no longer in this server/);
  client.guilds.cache.set(guildId, guild);
  client.emit(Events.GuildCreate, guild);
  await dispatch(client, { ...input,
    deferReply: async (value: { flags: number }) => { assert.equal(value.flags, MessageFlags.Ephemeral); },
  });
  assert.equal(new PersonalPreferences(personalPath).isOptedOut(guildId, userId), true);
  assert.match(replies[1], /Automatic fixing is off/);
  assert.deepEqual(errors, []);
});

test('/help accurately shows channel scope, disabled platforms and translation settings', async () => {
  const { client } = fixture({ rewritePlatforms: ['instagram'], translateTweets: false });
  const replies = await command(client, 'help', 'unconfigured-channel');
  assert.match(replies[0].content!, /disabled in this channel/);
  assert.match(replies[0].content!, /Supported platforms: Instagram\./);
  assert.match(replies[0].content!, /X translation is currently disabled/);
  assert.match(replies[0].content!, /Instagram posts show their media without the caption/);
});

test('/help fits Discord\'s message limit with every feature on', async () => {
  const { client } = fixture({ rewritePlatforms: REWRITE_PLATFORMS, translateTweets: true, eromeGuildIds: undefined,
    personalWrappedKey: randomBytes(32).toString('hex'), settingsPath: join(mkdtempSync(join(directory, 'help-')), 'servers.json') });
  const guildId = '987654321098765432';
  const content = (await command(client, 'help', 'configured-channel', guildId))[0].content!;
  assert.match(content, /Automatic Erome previews/);
  assert.match(content, /\/fix or \/wrapped starts counts.*shares in servers.*private:true.*off:true/);
  assert.match(content, /Report to Linky/);
  // Whole-server scope and Replies on add at most this much more.
  assert(content.length <= 1_900, String(content.length));
});

test('/help reports when all platforms are disabled', async () => {
  const { client } = fixture({ rewritePlatforms: [] });
  assert.match((await command(client, 'help'))[0].content!, /All platforms are currently disabled/);
});

test('unknown commands do not trigger replies', async () => {
  const { client } = fixture();
  assert.deepEqual(await command(client, 'unknown'), []);
});

test('/prompt dispatch reports unavailable coding privately when the operator has not enabled it', async () => {
  const { client, errors } = fixture();
  const replies: InteractionReplyOptions[] = [];
  await dispatch(client, { isChatInputCommand: () => true, commandName: 'prompt', guildId: 'configured-server',
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    reply: async (payload: InteractionReplyOptions) => { replies.push(payload); } });
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, MessageFlags.Ephemeral);
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
  assert.match(replies[0].content!, /Coding requests are not available/);
  assert.deepEqual(errors, []);
});

test('coding status buttons are dispatched and cannot bypass current administrator permissions', async () => {
  const { client, errors } = fixture();
  const replies: InteractionReplyOptions[] = [];
  await dispatch(client, { isButton: () => true, customId: 'prompt-status:1491242185331576884',
    guildId: 'configured-server', memberPermissions: new PermissionsBitField(),
    reply: async (payload: InteractionReplyOptions) => { replies.push(payload); } });
  assert.equal(replies.length, 1);
  assert.match(replies[0].content!, /Administrator permission/);
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
  assert.deepEqual(errors, []);
});

test('non-command interactions do not trigger replies or dispatch errors', async () => {
  const { client, errors } = fixture();
  await dispatch(client, {
    reply: () => { assert.fail('Unexpected interaction reply'); },
  });
  assert.deepEqual(errors, []);
});

test('expired command replies are logged without sending another reply', async () => {
  const { client, errors } = fixture();
  let attempts = 0;
  client.emit(Events.InteractionCreate, {
    isChatInputCommand: () => true, commandName: 'help', channelId: 'configured-channel',
    reply: async () => { attempts++; throw new Error('Unknown interaction'); },
  } as unknown as Interaction);
  await new Promise<void>(resolve => setImmediate(resolve));
  await client.destroy();
  assert.equal(attempts, 1);
  assert.equal(errors.length, 1);
});

test('registration installs the public slash commands and message context action', async () => {
  const calls: unknown[] = [];
  const id = registeredBot.application.id;
  await registerCommands({
    get: async route => { calls.push(route); return route === Routes.oauth2CurrentApplication() ? { id } : []; },
    put: async (route, options) => { calls.push([route, options]); return publishedCommands(id); },
  });
  assert.deepEqual(calls, [Routes.oauth2CurrentApplication(), Routes.applicationCommands(id),
    [Routes.applicationCommands(id), { body: commandDefinitions }]]);
  assert.deepEqual(commandDefinitions.map(command => command.name), ['help', 'setup', 'settings', 'diagnose', 'fix', 'prompt', 'autofix', 'personal', 'wrapped', 'leetify', 'report', 'Fix with Linky', 'Report to Linky']);
  const fix = commandDefinitions.find(command => command.name === 'fix');
  assert(fix && 'options' in fix && fix.options?.some(option => option.name === 'replies' && !option.required));
  assert.equal(data.toJSON().name, 'help');
});

test('failed application authentication leaves registered commands untouched', async () => {
  await assert.rejects(registerCommands({
    get: async () => { throw new Error('Unauthorized'); },
    put: async () => { assert.fail('Cannot replace commands without an authenticated application'); },
  }), /Unauthorized/);
});

test('startup logs an unchanged command count without issuing a write or including a remote object', async () => {
  const { client, logs, errors } = fixture();
  await startBot(client);
  assert.deepEqual(errors, []);
  const sync = logs.filter(line => Array.isArray(line) && line[1] === 'Discord command sync');
  assert.deepEqual(sync, [[{ status: 'unchanged', commands: commandDefinitions.length }, 'Discord command sync']]);
  assert.ok(logs.some(line => JSON.stringify(line).includes('Logged in as Linky')));
});

test('startup installs all commands before reporting readiness', async () => {
  const { client, logs, errors } = fixture();
  const calls: unknown[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const rest = { get: async () => [], put: async (_route: string, options: { body: unknown }) => {
    calls.push(options.body);
    await gate;
    return publishedCommands();
  } };
  assert.deepEqual(calls, []);
  const ready = { ...registeredBot, rest, user: { id: '1491240385031311470', tag: 'Linky' }, guilds: { cache: new Map() } } as unknown as Client<true>;
  const listeners = client.listeners(Events.ClientReady);
  assert.equal(listeners.length, 1);
  // EventEmitter.emit does not await an async listener. Observe its actual completion,
  // including diagnostics initialization, while registration stays explicitly gated.
  const startup = Promise.all(listeners.map(listener => listener(ready)));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [commandDefinitions]);
  assert.equal(logs.some(entry => JSON.stringify(entry).includes('Logged in as')), false);
  release();
  await startup;
  await client.destroy();
  assert.deepEqual(calls, [commandDefinitions], 'The complete command set is installed exactly once');
  assert.ok(logs.some(line => JSON.stringify(line).includes('"status":"updated"')));
  assert.deepEqual(errors, []);
  assert.ok(logs.some(entry => JSON.stringify(entry).includes('Logged in as Linky')));
});

test('failed startup registration disconnects without reporting readiness', async () => {
  const { client, logs, errors } = fixture();
  let destroyed = false;
  const destroy = client.destroy.bind(client);
  client.destroy = async () => { destroyed = true; await destroy(); };
  client.emit(Events.ClientReady, {
    ...registeredBot, rest: { get: async () => { throw new Error('Registration unavailable'); } },
  } as unknown as Client<true>);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(destroyed, true);
  await client.destroy();
  assert.equal(errors.length, 1);
  assert.equal(logs.some(entry => /Logged in as|Serving /.test(JSON.stringify(entry))), false);
});

test('an unconfirmed write cannot start Wrapped or claim a successful login', async () => {
  const { client, logs, errors } = fixture();
  const partial = publishedCommands().slice(1);
  for (const listener of client.listeners(Events.ClientReady)) await listener({
    ...registeredBot, rest: { get: async () => partial, put: async () => partial },
    user: { id: registeredBot.application.id, tag: 'Linky' }, guilds: { cache: new Map() },
  } as unknown as Client<true>);
  assert.equal(errors.length, 1);
  assert.match(JSON.stringify(errors), /Command registration failed/);
  assert.doesNotMatch(JSON.stringify(logs), /Logged in as|Serving |Discord command sync/);
});

test('startup restores repost ownership and fetches reply excerpts across bot restarts', { timeout: 5000 }, async () => {
  const caseDirectory = mkdtempSync(join(directory, 'reply-owner-'));
  const settingsPath = join(caseDirectory, 'servers.json');
  const botId = '1491240385031311470', guildId = '987654321098765432', channelId = '123456789012345678';
  const parentAuthorId = '666666666666666666', sharerId = '777777777777777777';
  const now = BigInt(Date.now() - 1_420_070_400_000) << 22n;
  const snowflake = (sequence: number) => String(now + BigInt(sequence));
  const parent = { guildId, channelId, sourceId: snowflake(1), replacementId: snowflake(2),
    authorId: parentAuthorId, mode: 'replace' as const };
  const saved = new RepostRegistry({ path: join(caseDirectory, 'reposts.json'), botUserId: botId,
    fetchMessage: async () => assert.fail('Saving ownership must not fetch Discord messages'),
    canRetry: async () => false });
  assert.equal(await saved.remember(parent), true);
  saved.stop();

  for (const restart of [0, 1]) {
    const { client, errors } = fixture({ settingsPath, channelIds: [channelId], rewritePlatforms: ['x'],
      translateTweets: false }, new ServerSettings(settingsPath));
    Object.assign(client, { user: { id: botId } });
    for (const listener of client.listeners(Events.ClientReady)) await listener({
      ...registeredBot, user: { id: botId, tag: 'Linky' },
      guilds: { cache: new Map() },
    } as unknown as Client<true>);
    assert.deepEqual(errors, []);
    const sent: MessageCreateOptions[] = [];
    let sourceDeleted = false;
    let referenceFetches = 0;
    let complete!: () => void;
    const completed = new Promise<void>(resolve => { complete = resolve; });
    const replacement = {
      id: snowflake(4 + restart * 2), guildId, channelId, author: { id: botId, bot: true },
      attachments: new Collection(), embeds: [{ toJSON: () => ({ url: 'https://fixupx.com/jack/status/20',
        title: 'Jack', description: 'Public tweet' }) }],
      fetch: async () => replacement,
      edit: async () => { complete(); return replacement; },
      delete: async () => assert.fail('A verified repost must be retained'),
    };
    const source = {
      id: snowflake(3 + restart * 2), guildId, channelId, client,
      content: 'https://x.com/jack/status/20', author: { id: sharerId, bot: false },
      guild: { members: { me: { id: botId } } }, type: MessageType.Reply, partial: false,
      webhookId: null, poll: null, pinned: false, hasThread: false, editedTimestamp: null,
      stickers: new Collection(), components: [], messageSnapshots: new Collection(),
      flags: new MessageFlagsBitField(), attachments: new Collection(),
      reference: { messageId: parent.replacementId, guildId, channelId },
      mentions: { repliedUser: { id: botId } },
      fetchReference: async () => {
        referenceFetches++;
        return { id: parent.replacementId, guildId, channelId, author: { id: botId, bot: true }, webhookId: null,
          content: `> **Shared by <@${parentAuthorId}>** (reply to <@${sharerId}>)\n-# *Older quoted context.*\n` +
            '> This is the parent message.\nhttps://fixupx.com/jack/status/20' };
      },
      inGuild: () => true, deletable: true,
      channel: { isSendable: () => true, isThread: () => false,
        permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
        send: async (options: MessageCreateOptions) => { sent.push(options); return replacement; } },
      fetch: async () => source,
      delete: async () => { sourceDeleted = true; },
    };
    client.emit(Events.MessageCreate, source as unknown as Message<true>);
    await completed;
    // The final edit signals publication before the handler settles; include late errors.
    await client.destroy();
    assert.deepEqual(errors, [], `restart ${restart}`);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].content!.split('\n').slice(0, 2), [
      `> **Reply to <@${parentAuthorId}>**`,
      '-# *This is the parent message. [link]*',
    ]);
    assert.equal(referenceFetches, 1, 'Persisted ownership does not replace fetching the actual parent text');
    assert(!sent[0].content!.includes('discord.com/channels/'));
    assert(!sent[0].content!.includes('Older quoted context'));
    assert.deepEqual(sent[0].allowedMentions, { parse: [], users: [], roles: [], repliedUser: false });
    assert.equal(sourceDeleted, true);
  }
});

test('/help reflects persisted choices before and after restarting', async () => {
  const path = join(directory, 'help.json');
  const guildId = '111111111111111111';
  const servers = new ServerSettings(path);
  const { client } = fixture({ serverIds: [guildId] }, servers);
  await servers.set(guildId, false);
  assert.match((await command(client, 'help', 'configured-channel', guildId))[0].content!, /disabled in this channel/);
  await servers.set(guildId, true);
  const restarted = fixture({ channelIds: [] }, new ServerSettings(path));
  const reply = (await command(restarted.client, 'help', 'new-channel', guildId))[0];
  assert.match(reply.content!, /enabled throughout this server/);
  assert.match(reply.content!, /\/setup selects channels, mode and platforms/);
});

test('the running bot routes setup to persistence and immediately updates help', { timeout: 3000 }, async () => {
  const path = join(directory, 'setup.json');
  const guildId = '222222222222222222';
  const servers = new ServerSettings(path);
  const { client } = fixture({ channelIds: [], serverIds: [] }, servers);
  assert.match((await command(client, 'help', 'new-channel', guildId))[0].content!, /disabled in this channel/);
  await new Promise<void>((resolve) => {
    client.emit(Events.InteractionCreate, {
      isChatInputCommand: () => true, commandName: 'setup', guildId,
      memberPermissions: new PermissionsBitField(PermissionFlagsBits.ManageGuild),
      options: { getBoolean: () => true },
      deferReply: async () => {},
      editReply: async () => { resolve(); },
    } as unknown as Interaction);
  });
  assert.equal(new ServerSettings(path).get(guildId), true);
  assert.match((await command(client, 'help', 'new-channel', guildId))[0].content!, /enabled throughout this server/);
});


test('server-only configuration registers message handling and preserves permission checks', async () => {
  const { client } = fixture({ channelIds: [], serverIds: ['whole-server'] });
  assert.equal(client.listenerCount(Events.MessageCreate), 1);
  assert.deepEqual(client.options.intents.toArray().sort(), ['Guilds', 'GuildMessages', 'MessageContent'].sort());
  let checked = 0;
  client.emit(Events.MessageCreate, {
    id: 'new-message', channelId: 'new-channel', guildId: 'whole-server', content: 'https://x.com/user/status/1',
    author: { bot: false }, inGuild: () => true, type: 0,
    stickers: new Collection(), components: [], messageSnapshots: new Collection(), attachments: new Collection(),
    flags: { has: () => false }, guild: { members: { me: {} } }, deletable: true,
    channel: { isSendable: () => true, isThread: () => false, permissionsFor: () => {
      checked++; return { has: () => false };
    }, send: () => assert.fail('Missing permissions must preserve the original') },
  } as unknown as Message<true>);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(checked, 1);
});

test('/help distinguishes whole-server scope from unconfigured servers and DMs', async () => {
  const { client } = fixture({ channelIds: [], serverIds: ['whole-server'] });
  const active = (await command(client, 'help', 'new-channel', 'whole-server'))[0];
  assert.match(active.content!, /enabled throughout this server/);
  assert.equal(active.flags, MessageFlags.Ephemeral);
  assert.match((await command(client, 'help', 'new-channel', 'other-server'))[0].content!, /disabled in this channel/);
  const dm = (await command(client, 'help', 'new-channel', null))[0];
  assert.equal(dm.flags, MessageFlags.Ephemeral);
  assert.match(dm.content!, /Top comment: On/);
  assert.match(dm.content!, /\/personal/);
  assert.doesNotMatch(dm.content!, /disabled in this channel|Manage Server/);
});

test('DM dispatch honors saved choices and one-shot overrides on both manual YouTube entry points', async t => {
  const path = join(mkdtempSync(join(directory, 'manual-video-')), 'settings.json');
  const videoId = 'abcdefghijk', url = 'https://www.youtube.com/watch?v=' + videoId;
  const user = { id: '111111111111111111' }, bot = { id: '222222222222222222' };
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const endpoint = new URL(input).pathname;
    calls.push(endpoint);
    if (endpoint.endsWith('/videos')) return Response.json({ items: [{ id: videoId,
      status: { privacyStatus: 'public', embeddable: true }, statistics: { viewCount: '24', commentCount: '5' } }] });
    if (endpoint.endsWith('/commentThreads')) return Response.json({ items: [{ snippet: { videoId,
      topLevelComment: { snippet: { authorDisplayName: 'Visitor', textDisplay: 'A synthetic comment' } } } }] });
    throw new Error('Unexpected endpoint');
  });
  const { client, errors } = fixture({ settingsPath: path, rewritePlatforms: ['youtube'], youtubeApiKey: 'unused' });
  Object.assign(client, { user: bot });
  const base = { guildId: null, channelId: '333333333333333333', user, inGuild: () => false };
  const personal = async (setting: string, enabled: boolean) => {
    const messages: InteractionReplyOptions[] = [];
    await dispatch(client, { ...base, isChatInputCommand: () => true, commandName: 'personal',
      options: { getBoolean: (key: string) => setting === key ? enabled : null, getString: () => null },
      deferReply: async (p: InteractionReplyOptions) => { assert.equal(p.flags, MessageFlags.Ephemeral); },
      editReply: async (p: InteractionReplyOptions) => { messages.push(p); } });
    assert.match(messages[0].content!, /preferences were (saved|reset)/);
  };
  const check = async (menu: boolean, show: boolean, once?: boolean) => {
    const response = { id: '444444444444444444', channelId: base.channelId, author: bot,
      embeds: [{ toJSON: () => ({ url, video: { url: 'https://www.youtube.com/embed/' + videoId } }) }] };
    const posts: InteractionReplyOptions[] = [], details: InteractionReplyOptions[] = [];
    await dispatch(client, { ...base, isChatInputCommand: () => !menu, isMessageContextMenuCommand: () => menu,
      commandName: menu ? 'Fix with Linky' : 'fix', options: { getString: () => url, getBoolean: (key: string) => key === 'replies' ? once : null },
      targetMessage: { content: url, channel: null, fetch: async () => assert.fail('No channel access in account-only DMs') },
      deferReply: async () => {}, fetchReply: async () => response,
      editReply: async (p: InteractionReplyOptions) => { posts.push(p); return response; },
      followUp: async (p: InteractionReplyOptions) => { details.push(p); return { id: '555555555555555555' }; } });
    assert.deepEqual(errors, []);
    assert.equal(posts.at(-1)?.content, url);
    assert.doesNotMatch(JSON.stringify(posts), /synthetic comment|YouTube stats/);
    assert.match(JSON.stringify(posts.at(-1)?.components), show ? /linky:dm-video:full/ : /linky:dm-video:counts/);
    assert.equal(details.length, 1);
    assert.equal(details[0].flags, MessageFlags.Ephemeral);
    assert.match(JSON.stringify(details), /Views/);
    assert.equal(JSON.stringify(details).includes('A synthetic comment'), show);
  };
  await check(false, true);
  await check(false, false, false);
  await personal('replies', false);
  await check(true, false);
  await check(false, true, true);
  await check(false, false);
  await personal('reset', true);
  await check(true, true);
  assert.deepEqual(calls, ['/youtube/v3/videos', '/youtube/v3/commentThreads']);
});

test('/help respects selected channel restrictions instead of reporting an excluded channel active', async () => {
  const path = join(directory, 'help-channel-scope.json');
  const guildId = '333333333333333333';
  const servers = new ServerSettings(path);
  await servers.set(guildId, true);
  await servers.update(guildId, { channelIds: [] });
  const { client, errors } = fixture({}, servers);
  const reply = (await command(client, 'help', 'unselected-channel', guildId))[0];
  assert.match(reply.content!, /disabled in this channel/i);
  assert.doesNotMatch(reply.content!, /enabled throughout this server/i);
  assert.deepEqual(errors, []);
});

test('explicit slash and context-menu fixes dispatch without changing automatic server enablement', async () => {
  const servers = new ServerSettings(join(directory, 'manual-dispatch.json'), async () => assert.fail('Manual fixing must not write server settings'));
  const { client, errors } = fixture({ translateTweets: false }, servers);
  Object.assign(client, { user: { id: '222222222222222222' } });
  for (const contextMenu of [false, true]) {
    const events: any[] = [];
    const response = {
      id: contextMenu ? '333333333333333334' : '333333333333333333', channelId: '555555555555555555', author: { id: '222222222222222222' }, content: '',
      embeds: [{ toJSON: () => ({ url: 'https://fixupx.com/jack/status/20', title: 'Jack', description: 'The requested post.' }) }],
      fetch: async () => response,
    };
    await dispatch(client, {
      isChatInputCommand: () => !contextMenu, isMessageContextMenuCommand: () => contextMenu,
      commandName: contextMenu ? 'Fix with Linky' : 'fix', inGuild: () => true,
      guildId: '444444444444444444', channelId: '555555555555555555', user: { id: '111111111111111111' },
      memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages),
      channel: { isThread: () => false },
      options: { getString: () => 'https://twitter.com/jack/status/20' },
      targetMessage: { content: 'https://twitter.com/jack/status/20', delete: () => assert.fail('Context action must not delete source'),
        edit: () => assert.fail('Context action must not edit source') },
      deferReply: async (payload: unknown) => { events.push(['defer', payload]); },
      editReply: async (payload: any) => { events.push(['edit', payload]); if (typeof payload.content === 'string') response.content = payload.content; return response; },
    });
    assert.equal(events.length, 2);
    assert(!JSON.stringify(events).includes('linky:details:'));
    assert.equal(events[1][1].content, 'https://fixupx.com/jack/status/20');
    assert.equal(response.content, events[1][1].content);
    assert.equal(servers.get('444444444444444444'), undefined);
    assert.deepEqual(errors, [], 'default manual preview verification must complete without a caught dispatch error');
  }
  assert.deepEqual(errors, []);
});

test('both manual command dispatches use the real tweet translation adapter in servers and DMs', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    requests.push(String(url));
    return new Response(JSON.stringify({ code: 200, status: {
      type: 'status', lang: null, text: '', url: 'https://x.com/jack/status/20', translation: null,
      author: { name: 'An author', url: 'https://x.com/jack' },
      media: { all: [{ type: 'photo', url: 'https://media.example/root.jpg' }] },
      quote: { type: 'status', id: '21', lang: 'ja', text: 'Original quoted text',
        author: { name: 'Quoted author', url: 'https://x.com/quoted' }, media: {},
        translation: { text: 'The translated dispatch.', source_lang: 'ja', target_lang: 'en' } },
    } }));
  });
  const servers = new ServerSettings(join(directory, 'translated-manual-dispatch.json'), async () => assert.fail('Manual fixing must not write server settings'));
  const { client, errors } = fixture({}, servers), botId = '222222222222222222';
  Object.assign(client, { user: { id: botId } });
  for (const contextMenu of [false, true]) for (const guildId of ['444444444444444444', null]) {
    const events: InteractionReplyOptions[] = [];
    const response = {
      id: String(333333333333333330n + BigInt(requests.length)), channelId: '555555555555555555',
      author: { id: botId }, content: '',
      embeds: [{ toJSON: (): APIEmbed => ({ url: 'https://fixupx.com/jack/status/20', title: 'Native post',
        description: 'Original caption', image: { url: 'https://media.example/root.jpg' } }) }],
      fetch: async () => response,
    };
    await dispatch(client, {
      isChatInputCommand: () => !contextMenu, isMessageContextMenuCommand: () => contextMenu,
      commandName: contextMenu ? 'Fix with Linky' : 'fix', inGuild: () => guildId !== null,
      guildId, channelId: response.channelId, user: { id: '111111111111111111' },
      memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), channel: { isThread: () => false },
      options: { getString: () => 'https://x.com/jack/status/20' }, targetMessage: { content: 'https://x.com/jack/status/20' },
      deferReply: async () => {},
      editReply: async (payload: InteractionReplyOptions) => {
        events.push(payload);
        if (typeof payload.content === 'string') response.content = payload.content;
        if (payload.embeds) response.embeds = payload.embeds.map(embed => ({
          toJSON: () => 'toJSON' in embed ? embed.toJSON() : embed,
        }));
        return response;
      },
    });
    assert.equal(response.embeds[0]?.toJSON().image?.url, 'https://media.example/root.jpg');
    assert.equal(response.embeds[0]?.toJSON().footer, undefined);
    assert.equal(response.embeds[1]?.toJSON().description, 'The translated dispatch.');
    assert.equal(response.embeds[1]?.toJSON().footer?.text, 'Translated from Japanese');
    assert(events.some(payload => JSON.stringify(payload.components).includes('linky:remove-manual')));
    assert.deepEqual(errors, []);
  }
  // Every dispatch translated above; translation and the one-post block share one five-minute status cache.
  assert.deepEqual(requests, ['https://api.fxtwitter.com/2/status/20?lang=en']);
  assert.equal(servers.get('444444444444444444'), undefined);
});

test('manual dispatch keeps source-sensitive X posts quiet through the real status adapter with translation off', async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    requests.push(String(url));
    return new Response(JSON.stringify({ code: 200, status: { possibly_sensitive: true, text: 'Synthetic private caption' } }));
  });
  const { client, errors } = fixture({ translateTweets: false });
  for (const contextMenu of [false, true]) for (const guildId of ['444444444444444444', null]) {
    const events: InteractionReplyOptions[] = [];
    await dispatch(client, {
      isChatInputCommand: () => !contextMenu, isMessageContextMenuCommand: () => contextMenu,
      commandName: contextMenu ? 'Fix with Linky' : 'fix', inGuild: () => guildId !== null,
      guildId, channelId: '555555555555555555', user: { id: '111111111111111111' },
      memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), channel: { isThread: () => false },
      options: { getString: () => 'https://x.com/jack/status/20' },
      targetMessage: { content: 'https://x.com/jack/status/20', delete: () => assert.fail('Must retain source') },
      deferReply: async () => {},
      editReply: async (payload: InteractionReplyOptions) => { events.push(payload); return {}; },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].content, 'Linky withheld the preview because the post is marked sensitive by its source provider. The original is unchanged.\n<https://x.com/jack/status/20>');
    assert.equal(events[0].flags, MessageFlags.SuppressEmbeds);
    assert.deepEqual(events[0].allowedMentions, { parse: [], repliedUser: false });
    assert.deepEqual(events[0].embeds, []);
    assert.deepEqual(errors, []);
  }
  assert.deepEqual(requests, ['https://api.fxtwitter.com/2/status/20']);
});

test('setup component and diagnose dispatch retain private admin checks', async () => {
  const servers = new ServerSettings(join(directory, 'private-dispatch.json'), async () => assert.fail('Unauthorized write'));
  const { client, errors } = fixture({}, servers);
  for (const button of [true, false]) {
    const replies: InteractionReplyOptions[] = [];
    await dispatch(client, {
      isChatInputCommand: () => !button, isButton: () => button,
      commandName: 'diagnose', customId: 'linky:setup:enable',
      guildId: '555555555555555555', channelId: 'channel', memberPermissions: new PermissionsBitField(0n),
      reply: async (payload: InteractionReplyOptions) => { replies.push(payload); },
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].flags, MessageFlags.Ephemeral);
    assert.match(replies[0].content!, /Manage Server/);
  }
  assert.deepEqual(errors, []);
});

test('manual Remove button dispatch validates ownership and does not fall through to other handlers', async () => {
  const { client, errors } = fixture();
  const events: string[] = [];
  const botId = '1491240385031311470', ownerId = '666666666666666666';
  await dispatch(client, {
    isButton: () => true, customId: 'linky:remove-manual', inGuild: () => false,
    client: { user: { id: botId } }, applicationId: botId, user: { id: ownerId },
    memberPermissions: new PermissionsBitField(0n),
    message: { author: { id: botId }, webhookId: botId, interactionMetadata: { user: { id: ownerId } } },
    deferUpdate: async () => { events.push('defer'); }, deleteReply: async () => { events.push('delete'); },
  });
  assert.deepEqual(events, ['defer', 'delete']);
  assert.deepEqual(errors, []);
});

test('unknown buttons and context menus are ignored without command errors', async () => {
  const { client, errors } = fixture();
  for (const input of [
    { isButton: () => true, customId: 'unknown:button' },
    { isMessageContextMenuCommand: () => true, commandName: 'Unknown action' },
    { isStringSelectMenu: () => true, customId: 'unknown:menu' },
  ]) {
    await dispatch(client, { ...input, reply: () => assert.fail('Unknown interaction reply') });
  }
  assert.deepEqual(errors, []);
});

test('a direct-message event never starts passive link processing', async () => {
  const { client, errors } = fixture();
  client.emit(Events.MessageCreate, {
    inGuild: () => false,
    get content() { return assert.fail('A private message must not be read by automatic fixing'); },
    get channel() { return assert.fail('A private channel must not be accessed by automatic fixing'); },
  } as unknown as ClientEvents[Events.MessageCreate][0]);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(errors, []);
});

test('YouTube controls obey current server scope, thread inheritance, operator limits and display preferences', async t => {
  const guildId = '1491242184391917590', channelId = '1491242185331576884';
  const parentId = '1491242185331576890', messageId = '1491242185331576885', botId = '1491240385031311470';
  const videoId = 'dQw4w9WgXcQ';
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input)); requests.push(url.pathname);
    assert.equal(url.origin, 'https://www.googleapis.com');
    return new Response(JSON.stringify({ items: url.pathname.endsWith('/videos') ? [{
      id: videoId, status: { privacyStatus: 'public', embeddable: true }, statistics: { viewCount: '42' },
    }] : [{ snippet: { videoId, topLevelComment: { snippet: { textDisplay: 'A useful video', authorDisplayName: 'Viewer' } } } }] }),
    { status: 200 });
  });
  const scenarios: { name: string; enabled?: boolean; preferences?: ServerPreferences; action?: 'stats' | 'comment';
    operator?: 'server' | 'parent'; thread?: boolean; key?: boolean; platform?: boolean; allowed: boolean }[] = [
    { name: 'enabled counts', enabled: true, preferences: { youtubeDisplay: 'counts' }, allowed: true },
    { name: 'enabled comment', enabled: true, action: 'comment', allowed: true },
    { name: 'operator enabled', operator: 'server', allowed: true },
    { name: 'unconfigured server', allowed: false },
    { name: 'explicit disable overrides operator', enabled: false, operator: 'server', allowed: false },
    { name: 'selected parent includes thread', enabled: true, preferences: { channelIds: [parentId] }, thread: true, allowed: true },
    { name: 'legacy parent scope stays exact', operator: 'parent', thread: true, allowed: false },
    { name: 'empty selection excludes channel', enabled: true, preferences: { channelIds: [] }, allowed: false },
    { name: 'server platform disabled', enabled: true, preferences: { platforms: { youtube: false } }, allowed: false },
    { name: 'operator platform disabled', enabled: true, platform: false, allowed: false },
    { name: 'operator key absent', enabled: true, key: false, allowed: false },
    { name: 'preview disables stats', enabled: true, preferences: { youtubeDisplay: 'preview' }, allowed: false },
    { name: 'preview disables comments', enabled: true, preferences: { youtubeDisplay: 'preview' }, action: 'comment', allowed: false },
    { name: 'counts disables comments', enabled: true, preferences: { youtubeDisplay: 'counts' }, action: 'comment', allowed: false },
  ];
  for (const scenario of scenarios) {
    const caseDirectory = mkdtempSync(join(directory, 'youtube-dispatch-'));
    const settingsPath = join(caseDirectory, 'servers.json');
    writeFileSync(join(caseDirectory, 'youtube-stats.json'), JSON.stringify([{ kind: 'controls', channelId,
      messageId, expiresAt: Date.now() + 60_000, videoIds: [videoId] }]));
    const servers = new ServerSettings(settingsPath);
    if (scenario.enabled !== undefined) await servers.set(guildId, scenario.enabled);
    if (scenario.preferences) await servers.update(guildId, scenario.preferences);
    const { client, errors } = fixture({ settingsPath, channelIds: scenario.operator === 'parent' ? [parentId] : [],
      serverIds: scenario.operator === 'server' ? [guildId] : [], rewritePlatforms: scenario.platform === false ? [] : ['youtube'],
      youtubeApiKey: scenario.key === false ? undefined : 'unit-test-key' }, servers);
    for (const listener of client.listeners(Events.ClientReady)) await listener({
      ...registeredBot, user: { id: botId, tag: 'Linky' }, guilds: { cache: new Map() },
    } as unknown as Client<true>);
    requests.length = 0;
    const events: { name: string; payload: any }[] = [];
    await dispatch(client, {
      isButton: () => true, customId: `linky:yt:${scenario.action ?? 'stats'}:${videoId}`, guildId, channelId,
      channel: { isThread: () => scenario.thread ?? false, parentId },
      message: { id: messageId, guildId, channelId, author: { id: botId } },
      reply: async (payload: unknown) => { events.push({ name: 'reply', payload }); },
      deferReply: async (payload: unknown) => { events.push({ name: 'defer', payload }); },
      editReply: async (payload: unknown) => { events.push({ name: 'edit', payload }); },
    });
    assert.deepEqual(errors, [], scenario.name);
    assert.deepEqual(events.map(event => event.name), scenario.allowed ? ['defer', 'edit'] : ['reply'], scenario.name);
    assert.equal(events[0].payload.flags, MessageFlags.Ephemeral, scenario.name);
    assert.deepEqual(requests, scenario.allowed ? ['/youtube/v3/videos',
      ...(scenario.action === 'comment' ? ['/youtube/v3/commentThreads'] : [])] : [], scenario.name);
    for (const event of events.filter(event => event.name !== 'defer')) assert.deepEqual(event.payload.allowedMentions,
      { parse: [], users: [], roles: [], repliedUser: false }, scenario.name);
  }
});

test('failed YouTube interactions do not log private response bodies or raw provider errors', async () => {
  const { client, errors } = fixture();
  await dispatch(client, {
    isButton: () => true, customId: 'linky:yt:stats:dQw4w9WgXcQ',
    guildId: null, channelId: null, message: { id: 'untracked', channelId: null, author: { id: 'untracked' } },
    reply: async () => { throw Object.assign(new Error('secret-comment-and-key'), { code: 10062,
      requestBody: { json: { content: 'secret-comment-and-key' } } }); },
  });
  assert.equal(errors.length, 1);
  assert(!JSON.stringify(errors).includes('secret-comment-and-key'));
  assert(JSON.stringify(errors).includes('10062'));
});

const restartBotId = '1491240385031311470', restartGuildId = '987654321098765432', restartChannelId = '123456789012345678';
let replacements = 1000;
const snowflakeAt = (timestamp: number, sequence = 0) => String((BigInt(timestamp - 1_420_070_400_000) << 22n) + BigInt(sequence));

async function startBot(client: Client) {
  Object.assign(client, { user: { id: restartBotId } });
  for (const listener of client.listeners(Events.ClientReady)) await listener({
    ...registeredBot, user: { id: restartBotId, tag: 'Linky' }, guilds: { cache: new Map() },
  } as unknown as Client<true>);
}

/** A replaceable X link whose delivery records its result; `gate` holds the send until released. */
function linkMessage(client: Client, id: string, createdTimestamp: number, content = 'https://x.com/jack/status/20', gate?: Promise<void>) {
  const record = { sent: [] as MessageCreateOptions[], deleted: false };
  let complete!: () => void;
  const completed = new Promise<void>(resolve => { complete = resolve; });
  const replacement = {
    id: snowflakeAt(createdTimestamp, replacements++), guildId: restartGuildId, channelId: restartChannelId, author: { id: restartBotId, bot: true },
    attachments: new Collection(), embeds: [{ toJSON: () => ({ url: 'https://fixupx.com/jack/status/20', title: 'Jack', description: 'Public tweet' }) }],
    fetch: async () => replacement, edit: async () => replacement, delete: async () => assert.fail('A verified repost must be retained'),
  };
  const source = {
    id, guildId: restartGuildId, channelId: restartChannelId, client, content, createdTimestamp,
    author: { id: '777777777777777777', bot: false }, guild: { members: { me: { id: restartBotId } } },
    type: MessageType.Default, partial: false, webhookId: null, poll: null, pinned: false, hasThread: false, editedTimestamp: null,
    stickers: new Collection(), components: [], messageSnapshots: new Collection(), flags: new MessageFlagsBitField(),
    attachments: new Collection(), reference: null, mentions: { repliedUser: null },
    inGuild: () => true, deletable: true,
    channel: { isSendable: () => true, isThread: () => false, permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
      send: async (options: MessageCreateOptions) => { await gate; record.sent.push(options); return replacement; } },
    fetch: async () => source,
    delete: async () => { record.deleted = true; complete(); },
  };
  return { source: source as unknown as Message<true>, record, completed };
}

function restartFixture(caseDirectory: string, overrides: Partial<Config> = {}) {
  const settingsPath = join(caseDirectory, 'servers.json');
  return fixture({ settingsPath, channelIds: [restartChannelId], rewritePlatforms: ['x'], translateTweets: false, ...overrides },
    new ServerSettings(settingsPath));
}

test('a QB Dimes share copied without https:// still reaches the card', { timeout: 5000 }, async () => {
  const { client } = restartFixture(mkdtempSync(join(directory, 'qbdimes-')), { rewritePlatforms: ['qbdimes'] });
  await startBot(client);
  // A Keys result needs no daily numbers, so nothing is requested.
  const share = linkMessage(client, snowflakeAt(Date.now()), Date.now(), 'Dimes Keys No. 17\n7/8 right reads · 1.02s\n🟩🟨🟧🟩🟩🟩🟩🟩\nqbdimes.io');
  client.emit(Events.MessageCreate, share.source);
  await share.completed;
  assert.match(JSON.stringify(share.record.sent[0].components), /# 7\/8/);
  await client.destroy();
});

test('shutdown lets a running delivery finish before cleanup and ignores new work meanwhile', { timeout: 5000 }, async () => {
  const { client, warnings } = restartFixture(mkdtempSync(join(directory, 'drain-')));
  await startBot(client);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const running = linkMessage(client, snowflakeAt(Date.now()), Date.now(), undefined, gate);
  client.emit(Events.MessageCreate, running.source);
  await new Promise<void>(resolve => setImmediate(resolve));

  let closed = false;
  const closing = client.destroy().then(() => { closed = true; });
  const late = linkMessage(client, snowflakeAt(Date.now(), 5), Date.now());
  client.emit(Events.MessageCreate, late.source);
  const replies: InteractionReplyOptions[] = [];
  await dispatch(client, { isChatInputCommand: () => true, commandName: 'help', isRepliable: () => true,
    reply: async (payload: InteractionReplyOptions) => { replies.push(payload); } });
  assert.deepEqual(replies, [{ content: RESTARTING_REPLY, flags: MessageFlags.Ephemeral }],
    'An interaction during shutdown gets a private restarting reply instead of running');

  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(closed, false, 'Shutdown waits for the running delivery');
  release();
  await running.completed;
  await closing;
  assert.equal(running.record.sent.length, 1);
  assert.equal(running.record.deleted, true, 'The running delivery completed instead of being cancelled');
  assert.deepEqual(late.record.sent, [], 'A message arriving during shutdown is not processed');
  assert.equal(warnings.some(entry => JSON.stringify(entry).includes('did not finish')), false);
  clients.splice(clients.indexOf(client), 1);
});

test('shutdown cancels work still running at the drain limit and still completes', { timeout: 5000 }, async () => {
  const caseDirectory = mkdtempSync(join(directory, 'drain-limit-'));
  const { client, warnings } = restartFixture(caseDirectory, { shutdownDrainMs: 20 });
  await startBot(client);
  const replies: unknown[] = [];
  void dispatch(client, { isChatInputCommand: () => true, commandName: 'help',
    reply: (payload: unknown) => { replies.push(payload); return new Promise(() => {}); } });
  await client.destroy();
  assert.equal(replies.length, 1);
  assert.ok(warnings.some(entry => JSON.stringify(entry).includes('{"unfinished":1}')));
  const saved = JSON.parse(readFileSync(join(caseDirectory, 'service-checkpoint.json'), 'utf8')) as { stoppedAt?: number };
  assert.equal(typeof saved.stoppedAt, 'number', 'Cleanup after the drain limit still records the stop');
  clients.splice(clients.indexOf(client), 1);
});

test('Compose allows the shutdown drain plus cleanup before Docker kills the bot', () => {
  const compose = readFileSync(join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  const grace = /^\s+stop_grace_period: (\d+)s\s*$/m.exec(compose);
  assert.ok(grace, 'docker-compose.yml sets stop_grace_period in seconds');
  assert.ok(Number(grace[1]) * 1000 >= SHUTDOWN_DRAIN_MS + 10_000);
});

for (const catchUp of [false, true]) {
  test(`startup reports the offline time after a clean stop and none after a crash (catch-up ${catchUp ? 'on' : 'off'})`, { timeout: 5000 }, async () => {
    const caseDirectory = mkdtempSync(join(directory, 'offline-'));
    const first = restartFixture(caseDirectory, { catchUp });
    await startBot(first.client);
    await first.client.destroy();
    clients.splice(clients.indexOf(first.client), 1);

    const second = restartFixture(caseDirectory, { catchUp });
    await startBot(second.client);
    const lines = second.logs.map(entry => JSON.stringify(entry));
    const offline = lines.findIndex(line => /Back online after \d+\.\d s offline/.test(line));
    assert.ok(offline >= 0, 'A clean stop is reported on the next startup');
    assert.ok(offline < lines.findIndex(line => line.includes('Logged in as')), 'The report precedes the readiness lines deploy.sh waits for');

    // `second` keeps running without stopping, so the next process sees a crash.
    const third = restartFixture(caseDirectory, { catchUp });
    await startBot(third.client);
    assert.equal(third.logs.some(entry => JSON.stringify(entry).includes('Back online')), false);
  });
}

test('catch-up fixes a link posted while offline in a channel the previous process served', { timeout: 5000 }, async () => {
  const caseDirectory = mkdtempSync(join(directory, 'catch-up-'));
  const first = restartFixture(caseDirectory, { catchUp: true, serverIds: [restartGuildId] });
  await startBot(first.client);
  // Only served channels where a link was posted are remembered.
  const chat = linkMessage(first.client, snowflakeAt(Date.now()), Date.now(), 'hello without links');
  Object.assign(chat.source, { channelId: '223456789012345678' });
  const elsewhere = linkMessage(first.client, snowflakeAt(Date.now(), 1), Date.now());
  Object.assign(elsewhere.source, { guildId: '887654321098765432', channelId: '323456789012345678' });
  first.client.emit(Events.MessageCreate, chat.source);
  first.client.emit(Events.MessageCreate, elsewhere.source);
  const served = linkMessage(first.client, snowflakeAt(Date.now(), 7), Date.now());
  first.client.emit(Events.MessageCreate, served.source);
  await served.completed;
  await first.client.destroy();
  clients.splice(clients.indexOf(first.client), 1);
  const saved = JSON.parse(readFileSync(join(caseDirectory, 'service-checkpoint.json'), 'utf8')) as { stoppedAt: number; channels: string[] };
  assert.deepEqual(saved.channels, [restartChannelId]);

  const reposted = snowflakeAt(saved.stoppedAt, 2);
  const registry = new RepostRegistry({ path: join(caseDirectory, 'reposts.json'), botUserId: restartBotId,
    fetchMessage: async () => null, canRetry: async () => false });
  assert.equal(await registry.remember({ guildId: restartGuildId, channelId: restartChannelId, sourceId: reposted,
    replacementId: snowflakeAt(saved.stoppedAt, 3), authorId: '777777777777777777', mode: 'reply' }), true);
  registry.stop();

  const second = restartFixture(caseDirectory, { catchUp: true });
  const missed = linkMessage(second.client, snowflakeAt(saved.stoppedAt, 1), saved.stoppedAt);
  const already = linkMessage(second.client, reposted, saved.stoppedAt);
  const accepted = saved.stoppedAt - CATCH_UP_CLOCK_MARGIN_MS - 1;
  const tooOld = linkMessage(second.client, snowflakeAt(accepted), accepted);
  const live = linkMessage(second.client, snowflakeAt(saved.stoppedAt + 1), saved.stoppedAt + 1);
  // The live attempt fails, so only the session's own record stops catch-up from trying again.
  let liveAttempts = 0;
  Object.assign(live.source.channel, { send: async () => { liveAttempts++; throw Object.assign(Error('Unavailable'), { status: 503 }); } });
  const all = [missed, already, tooOld, live];
  const requests: unknown[] = [];
  let fetched!: () => void, release!: () => void;
  const fetching = new Promise<void>(resolve => { fetched = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  Object.assign(second.client.channels, { fetch: async (id: string) => id !== restartChannelId ? null : {
    isDMBased: () => false, permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
    messages: { fetch: async (options: { message?: string }) => {
      if (options.message) return all.find(item => item.source.id === options.message)?.source;
      requests.push(options);
      fetched();
      await gate;
      return new Collection(all.map(item => [item.source.id, item.source]));
    } },
  } });
  await new Promise(resolve => setTimeout(resolve, 5));
  await startBot(second.client);
  await fetching;
  // The live session receives this gap message while catch-up is still fetching.
  second.client.emit(Events.MessageCreate, live.source);
  release();
  await missed.completed;
  for (let attempt = 0; attempt < 100 && !second.logs.some(entry => JSON.stringify(entry).includes('Checked for messages')); attempt++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(requests, [{ after: snowflakeBefore(saved.stoppedAt - CATCH_UP_CLOCK_MARGIN_MS), limit: CATCH_UP_MESSAGE_LIMIT }]);
  assert.equal(missed.record.sent.length, 1);
  assert.equal(liveAttempts, 1, 'A message the live session handled is not delivered again');
  assert.deepEqual(already.record.sent, [], 'A message Linky already reposted is skipped');
  assert.deepEqual(tooOld.record.sent, [], 'A message the previous process accepted is skipped');
  await second.client.destroy();
  clients.splice(clients.indexOf(second.client), 1);
  assert.ok(second.logs.some(entry => JSON.stringify(entry).includes('{"channels":1,"unavailable":0,"delivered":1}')));
});

test('catch-up skips a channel where Linky cannot read message history', { timeout: 5000 }, async () => {
  const caseDirectory = mkdtempSync(join(directory, 'catch-up-history-'));
  writeFileSync(join(caseDirectory, 'service-checkpoint.json'), JSON.stringify({ stoppedAt: Date.now() - 1000, channels: [restartChannelId] }));
  const { client, logs } = restartFixture(caseDirectory, { catchUp: true });
  let reads = 0;
  Object.assign(client.channels, { fetch: async () => ({ isDMBased: () => false,
    permissionsFor: () => new PermissionsBitField([PermissionFlagsBits.ViewChannel]),
    messages: { fetch: async () => { reads++; return new Collection(); } } }) });
  await startBot(client);
  await client.destroy();
  clients.splice(clients.indexOf(client), 1);
  assert.equal(reads, 0);
  assert.ok(logs.some(entry => JSON.stringify(entry).includes('{"channels":0,"unavailable":1,"delivered":0}')));
});

test('without catch-up no channel IDs are stored and no history is fetched', { timeout: 5000 }, async () => {
  const caseDirectory = mkdtempSync(join(directory, 'no-catch-up-'));
  const first = restartFixture(caseDirectory);
  await startBot(first.client);
  const served = linkMessage(first.client, snowflakeAt(Date.now()), Date.now());
  first.client.emit(Events.MessageCreate, served.source);
  await served.completed;
  await first.client.destroy();
  clients.splice(clients.indexOf(first.client), 1);
  const saved = JSON.parse(readFileSync(join(caseDirectory, 'service-checkpoint.json'), 'utf8')) as { channels: string[] };
  assert.deepEqual(saved.channels, []);

  writeFileSync(join(caseDirectory, 'service-checkpoint.json'), JSON.stringify({ stoppedAt: Date.now() - 1000, channels: [restartChannelId] }));
  const second = restartFixture(caseDirectory);
  let fetches = 0;
  Object.assign(second.client.channels, { fetch: async () => { fetches++; return null; } });
  await startBot(second.client);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetches, 0);
});

test('source edits are synchronized while running and ignored once shutdown starts', { timeout: 5000 }, async t => {
  const updates = t.mock.method(RepostRegistry.prototype, 'handleSourceUpdate', async () => {});
  const { client } = restartFixture(mkdtempSync(join(directory, 'edit-drain-')));
  await startBot(client);
  const edit = () => client.emit(Events.MessageUpdate, ...[{ id: '1' }, { id: '1' }] as unknown as ClientEvents[Events.MessageUpdate]);
  edit();
  assert.equal(updates.mock.callCount(), 1);
  const closing = client.destroy();
  edit();
  await closing;
  assert.equal(updates.mock.callCount(), 1);
  clients.splice(clients.indexOf(client), 1);
});


test('gateway single and bulk manual-parent deletion queue reply cleanup without registry records', async t => {
  // The saved history names both parents; Discord has already cleared their thread flags.
  const path = join(mkdtempSync(join(directory, 'F2-gateway-')), 'servers.json');
  writeFileSync(join(path, '..', 'reply-creation-history.json'), '["333333333333333333","444444444444444444"]');
  const f = fixture({ settingsPath: path }, new ServerSettings(path)); const queued: unknown[] = [];
  Object.assign(f.client, { user: { id: 'bot' }, application: { id: 'app' } });
  t.mock.method(ReplyCleanupJournal.prototype, 'enqueue', async (entry: Parameters<ReplyCleanupJournal['enqueue']>[0]) => { queued.push(entry); });
  const parent = { id: '333333333333333333', guildId: '111111111111111111', channelId: '222222222222222222',
    author: { id: 'bot' }, webhookId: 'app', interactionMetadata: { user: { id: 'owner' } }, channel: { type: 0 }, partial: false };
  Reflect.apply(f.client.emit, f.client, [Events.MessageDelete, parent]);
  const second = { ...parent, id: '444444444444444444' };
  const ordinary = { ...parent, id: '555555555555555555' };
  Reflect.apply(f.client.emit, f.client, [Events.MessageBulkDelete, new Collection([[second.id, second], [ordinary.id, ordinary]]), {}]);
  assert.deepEqual(queued, [parent, second].map(message => ({ guildId: message.guildId, channelId: message.channelId, threadId: message.id })));
});


for (const parentExists of [false, true]) test(`rejected manual deletion reconciles ${parentExists ? 'existing' : 'already gone'} parent on the same-process sweep without gateway events`, async t => {
  const caseDirectory = mkdtempSync(join(directory, 'F2-settled-removal-'));
  const settingsPath = join(caseDirectory, 'servers.json'), servers = new ServerSettings(settingsPath);
  const guildId = '111111111111111111', channelId = '222222222222222222', threadId = '333333333333333333';
  const f = fixture({ settingsPath }, servers);
  Object.assign(f.client, { user: { id: 'bot' }, application: { id: 'app' } });
  let journal: ReplyCleanupJournal | undefined, parentDeleted = 0, cleaned = 0;
  const reserve = ReplyCleanupJournal.prototype.reserve;
  t.mock.method(ReplyCleanupJournal.prototype, 'reserve', async function (this: ReplyCleanupJournal, entry: Parameters<ReplyCleanupJournal['reserve']>[0]) {
    journal = this; await reserve.call(this, entry);
  });
  const parent = { id: threadId, guildId, channelId, author: { id: 'bot' }, webhookId: 'app', interactionMetadata: { user: { id: 'owner' } },
    hasThread: true, flags: new MessageFlagsBitField(), channel: { type: 0 }, delete: async () => { parentDeleted++; } };
  t.mock.method(f.client.channels, 'fetch', async () => ({ messages: { fetch: async () => {
    if (!parentExists) throw Object.assign(new Error('Unknown message'), { code: 10008 });
    return parent;
  } } }) as never);
  t.mock.method(ReplyThreads.prototype, 'cleanup', async () => { cleaned++; });
  await dispatch(f.client, { isButton: () => true, customId: 'linky:remove-manual', guildId, channelId,
    applicationId: 'app', client: f.client, user: { id: 'owner' }, message: parent,
    deferUpdate: async () => {}, deleteReply: async () => { throw Error('Deletion request failed ambiguously'); } });
  assert.ok(journal); assert.equal(journal.has(threadId), true);
  await journal.sweep();
  assert.equal(parentDeleted, parentExists ? 1 : 0); assert.equal(cleaned, 1);
  assert.equal(journal.has(threadId), false);
  assert.deepEqual(JSON.parse(readFileSync(join(caseDirectory, 'reply-cleanup.json'), 'utf8')), []);
});

/** Capture createBot's real expiry queue over a post from an earlier version whose thread holds copied comments. */
async function youtubeBot(t: TestContext, evidence: 'flag' | 'history' | 'none' = 'flag') {
  const caseDirectory = mkdtempSync(join(directory, 'production-youtube-'));
  const settingsPath = join(caseDirectory, 'servers.json');
  const servers = new ServerSettings(settingsPath);
  await servers.set(restartGuildId, true);
  let stats!: YouTubeStats, now = Date.now(), threadFetches = 0, edits = 0, failingThread = false;
  let release: (() => void) | undefined, entered: (() => void) | undefined, gate: Promise<void> | undefined;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(YouTubeStats.prototype, 'start', function(this: YouTubeStats) { stats = this; });
  const copied = new Map<string, any>();
  const thread: any = { id: '1491242185331576885', guildId: restartGuildId, parentId: restartChannelId, ownerId: restartBotId,
    name: 'YouTube comments', archived: false, locked: false, isThread: () => true, permissionsFor: () => new PermissionsBitField(),
    messages: { fetch: async () => { entered?.(); await gate; return new Collection(copied); } },
    setName: async (name: string) => { thread.name = name; }, setArchived: async (value: boolean) => { thread.archived = value; } };
  if (evidence !== 'none') for (const id of ['1491242185331576886', '1491242185331576887']) copied.set(id, { id, author: { id: restartBotId }, type: MessageType.Default,
    components: [{ type: ComponentType.Container, id: REPLY_PAGE_MARKER, components: [] }], createdTimestamp: now, delete: async () => { copied.delete(id); } });
  if (evidence === 'history') writeFileSync(join(caseDirectory, 'reply-creation-history.json'), JSON.stringify([thread.id]));
  const channel: any = { id: restartChannelId, guildId: restartGuildId, type: 0, isThread: () => false, isTextBased: () => true,
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All), threads: { cache: new Collection() },
    messages: { fetch: async () => message } };
  let components: any[] = [];
  const message: any = { id: thread.id, guildId: restartGuildId, channelId: restartChannelId, author: { id: restartBotId, bot: true },
    createdTimestamp: now, content: `Watch https://youtu.be/dQw4w9WgXcQ${YOUTUBE_COMMENT}`, hasThread: evidence === 'flag', channel, get components() { return components; },
    fetch: async () => message, delete: async () => {},
    edit: async (payload: any) => { edits++; if (payload.content !== undefined) message.content = payload.content;
      components = payload.components.map((row: any) => ({ ...row, toJSON: () => row })); return message; } };
  const f = fixture({ settingsPath, channelIds: [], serverIds: [], rewritePlatforms: ['youtube'], youtubeApiKey: 'synthetic-key' }, servers);
  t.mock.method(f.client.channels, 'fetch', async (id: string) => {
    if (id === message.id) { threadFetches++; if (failingThread) throw Error('transient thread fetch'); return thread; }
    assert.equal(id, restartChannelId); return channel;
  });
  await startBot(f.client);
  const publish = () => stats.publish(message, [formatYouTubeStatistics({ commentCount: '7' }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')!]);
  return { ...f, stats, servers, message, thread, channel, copied, publish,
    get threadFetches() { return threadFetches; }, get edits() { return edits; },
    controls: () => JSON.stringify(components.map(row => row.toJSON())),
    expire: () => { now += 86400000; }, failThread: () => { failingThread = true; }, allowThread: () => { failingThread = false; },
    holdCleanup: () => { const started = new Promise<void>(r => { entered = r; }); gate = new Promise<void>(r => { release = r; }); return { started, release: () => release!() }; },
    records: () => JSON.parse(readFileSync(join(caseDirectory, 'youtube-stats.json'), 'utf8')),
  };
}
const YOUTUBE_COMMENT = '\n-# 💬 Top YouTube comment · **Viewer**\n> Great video';

test('createBot YouTube controls carry no comments-thread button', async t => {
  const f = await youtubeBot(t, 'none'); await f.publish();
  assert.match(f.controls(), /linky:yt:/); assert.doesNotMatch(f.controls(), /linky:yt:replies/);
});

for (const evidence of ['flag', 'history', 'none'] as const) test(`createBot YouTube expiry removes the shown comment and any copied pages: ${evidence}`, async t => {
  const f = await youtubeBot(t, evidence); await f.publish();
  await f.stats.sweep(); assert.ok(f.message.content.endsWith(YOUTUBE_COMMENT), 'kept for its first day');
  f.expire(); await f.stats.sweep();
  assert.equal(f.message.content, 'Watch https://youtu.be/dQw4w9WgXcQ'); assert(!f.controls().includes('linky:yt:'));
  assert.equal(f.copied.size, 0); assert.equal(f.threadFetches, evidence === 'none' ? 0 : 1); assert.equal(f.thread.archived, evidence !== 'none');
  assert.equal(f.records().length, 0); assert.deepEqual(f.errors, []);
});

test('createBot YouTube expiry removes the comment even after its buttons are gone', async t => {
  const f = await youtubeBot(t, 'none'); await f.publish(); await f.message.edit({ components: [] });
  f.expire(); await f.stats.sweep(); assert.equal(f.message.content, 'Watch https://youtu.be/dQw4w9WgXcQ');
});

test('createBot YouTube expiry bypasses cached member-owned thread discovery even when fetch would fail', async t => {
  const f = await youtubeBot(t, 'none'); await f.publish();
  f.message.hasThread = true; f.thread.ownerId = 'member'; f.channel.threads.cache.set(f.message.id, f.thread); f.failThread();
  f.expire(); await f.stats.sweep();
  assert(!f.controls().includes('linky:yt:')); assert.equal(f.threadFetches, 0); assert.equal(f.records().length, 0);
});

test('createBot YouTube expiry removes controls before transient thread failure and retries cleanup alone', async t => {
  const f = await youtubeBot(t); await f.publish();
  f.failThread(); f.expire(); const edits = f.edits; await f.stats.sweep();
  assert(!f.controls().includes('linky:yt:')); assert.equal(f.edits, edits + 1); assert.equal(f.records().length, 1);
  assert(f.warnings.some(value => JSON.stringify(value).includes('YouTube comments cleanup')));
  assert(!f.warnings.some(value => JSON.stringify(value).includes('YouTube statistics cleanup')));
  await f.stats.sweep(); assert.equal(f.edits, edits + 1); assert.equal(f.records().length, 1);
  f.allowThread(); await f.stats.sweep(); assert.equal(f.edits, edits + 1); assert.equal(f.records().length, 0);
  assert.equal(f.copied.size, 0); assert.equal(f.thread.name, 'Replies removed'); assert.equal(f.thread.archived, true);
});

test('createBot YouTube held comment cleanup never holds unrelated publication or parent removal', async t => {
  const f = await youtubeBot(t); await f.publish();
  const held = f.holdCleanup(); f.expire(); const sweep = f.stats.sweep(); await held.started;
  let published = false, removed = false, publishedBeforeRelease = false, removedBeforeRelease = false;
  const unrelated: any = { ...f.message, id: '1491242185331576888', guildId: '987654321098765433', hasThread: false, components: [],
    edit: async () => { published = true; } };
  await f.servers.set(unrelated.guildId, true);
  const publish = f.stats.publish(unrelated, [formatYouTubeStatistics({ commentCount: '7' }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')!]);
  const remove = f.stats.removeForMessage(f.message.id).then(() => { removed = true; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.all([publish, remove]), new Promise<void>(resolve => { timer = setTimeout(resolve, 500); })]);
    publishedBeforeRelease = published; removedBeforeRelease = removed;
  } finally { clearTimeout(timer); held.release(); await sweep; await publish; await remove; }
  assert.equal(publishedBeforeRelease, true); assert.equal(removedBeforeRelease, true);
  assert.equal(f.threadFetches, 1, 'Only the expiry job performs thread cleanup, not removeForMessage');
});

test('createBot YouTube removeForMessage skips comment cleanup before parent removal', async t => {
  const f = await youtubeBot(t); await f.publish(); await f.stats.removeForMessage(f.message.id);
  assert.equal(f.threadFetches, 0); assert(f.copied.size > 0); assert.equal(f.records().length, 0);
});

test('createBot YouTube concurrent expiry sweeps share cleanup and cannot retire a newer publication', async t => {
  const f = await youtubeBot(t); await f.publish();
  const held = f.holdCleanup(); f.expire(); const first = f.stats.sweep(); await held.started;
  const second = f.stats.sweep(); await new Promise<void>(r => setImmediate(r));
  let replaced = false, replacedBeforeRelease = false;
  const replace = (async () => { await f.stats.removeForMessage(f.message.id); await f.publish(); replaced = true; })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([replace, new Promise<void>(resolve => { timer = setTimeout(resolve, 500); })]);
    replacedBeforeRelease = replaced;
  } finally { clearTimeout(timer); held.release(); await first; await second; await replace; }
  assert(replacedBeforeRelease, 'Replacement must complete outside the held comment cleanup');
  assert.equal(f.threadFetches, 1); assert.equal(f.records().length, 1);
  assert(f.stats.canView(f.message, 'dQw4w9WgXcQ'), 'Old cleanup cannot retire the replacement entry');
});

test('createBot YouTube comment cleanup retirement write failure preserves retry state', async t => {
  const f = await youtubeBot(t); await f.publish(); f.expire();
  const writer = (f.stats as any).write;
  t.mock.method(f.stats as any, 'write', async (path: string, content: string) => {
    if (f.thread.archived) throw Error('retirement write failure'); return writer(path, content);
  });
  await f.stats.sweep(); assert.equal(f.records().length, 1); assert.equal(f.copied.size, 0);
  assert(f.warnings.some(value => JSON.stringify(value).includes('YouTube comments cleanup')));
  t.mock.method(f.stats as any, 'write', writer); await f.stats.sweep(); assert.equal(f.records().length, 0);
});

test('createBot YouTube terminal comments cleanup retains seven days then drops with comments logging', async t => {
  const f = await youtubeBot(t); await f.publish(); f.failThread(); f.expire();
  for (let i = 0; i < 7; i++) f.expire();
  await f.stats.sweep(); assert.equal(f.records().length, 1);
  f.expire(); await f.stats.sweep(); assert.equal(f.records().length, 0);
  assert(f.warnings.some(value => JSON.stringify(value).includes('YouTube comments cleanup still failed more than seven days')));
});

test('the operator\'s Leetify key serves only its listed servers, and leaving a server deletes that server\'s key', async () => {
  const home = mkdtempSync(join(directory, 'leetify-')), keyFile = join(home, 'leetify-keys.json');
  const listed = '123456789012345678', other = '987654321098765432';
  writeFileSync(keyFile, JSON.stringify({ [other]: 'synthetic-server-key-1' }));
  const { client } = fixture({ settingsPath: join(home, 'servers.json'), leetifyApiKey: 'synthetic-operator-key', leetifyGuildIds: [listed] });
  const status = async (guildId: string) => {
    let text = '';
    await dispatch(client, { isChatInputCommand: () => true, commandName: 'leetify', guildId,
      memberPermissions: new PermissionsBitField(PermissionFlagsBits.ManageGuild),
      reply: async (payload: InteractionReplyOptions) => { text = String(payload.content); } });
    return text;
  };
  assert.match(await status(listed), /operator's key/);
  assert.match(await status(other), /this server's key/);
  assert.match(await status('123456789012345679'), /cards are off/);
  client.emit(Events.GuildDelete, { id: other } as Guild);
  await client.destroy();
  assert.deepEqual(JSON.parse(readFileSync(keyFile, 'utf8')), {});
});

test('/report asks what is wrong, opens a form and saves it beside the settings', async () => {
  const home = mkdtempSync(join(directory, 'report-'));
  const { client, errors } = fixture({ settingsPath: join(home, 'servers.json') });
  let customId = '', answer = '';
  await dispatch(client, { isChatInputCommand: () => true, commandName: 'report', id: '1', guildId: null, channelId: '2', user: { id: '3' },
    reply: async ({ components }: { components: { toJSON(): { components: { custom_id: string }[] } }[] }) => { customId = components[0].toJSON().components[0].custom_id; } });
  await dispatch(client, { isButton: () => true, customId, user: { id: '3' },
    showModal: async (modal: { toJSON(): { custom_id: string } }) => { customId = modal.toJSON().custom_id; } });
  await dispatch(client, { isModalSubmit: () => true, customId, user: { id: '3' }, fields: { getTextInputValue: () => 'It broke', getRadioGroup: () => null, getUploadedFiles: () => null },
    deferUpdate: async () => {}, editReply: async (payload: InteractionReplyOptions) => { answer = String(payload.content); } });
  assert.match(answer, /look into it/);
  assert.equal(readdirSync(join(home, 'reports', 'open')).length, 1);
  assert.deepEqual(errors, []);
});

test('message commands answer on a poll in a channel Linky has not joined', async t => {
  const { client, errors } = fixture(), sent: string[] = [];
  Object.assign(client, { user: { id: '50' } });
  for (const method of ['post', 'patch'] as const) t.mock.method(client.rest, method, async (_route: string, request?: { body?: unknown }) => {
    sent.push(JSON.stringify(request?.body));
    return {};
  });
  const user = { id: '10', username: 'member', discriminator: '0', avatar: null };
  const poll = { question: { text: 'Lunch?' }, answers: [{ answer_id: 1, poll_media: { text: 'Yes' } }], expiry: null, allow_multiselect: false, layout_type: 1 };
  const message = { id: '20', channel_id: '30', author: user, content: '', type: 0, attachments: [], embeds: [], mentions: [], mention_roles: [],
    timestamp: '2026-01-01T00:00:00Z', edited_timestamp: null, components: [], flags: 0, poll };
  // discord.js builds the message itself, so the packet goes through its own handler.
  const { InteractionCreate } = (client as unknown as { actions: { InteractionCreate: { handle(packet: unknown): void } } }).actions;
  for (const [name, reply] of [['Report to Linky', 'What went wrong?'], ['Fix with Linky', 'link']] as const) {
    sent.length = 0;
    InteractionCreate.handle({ id: '40', application_id: '50', type: 2, token: 'token', version: 1, channel_id: '30', channel: { id: '30', type: 0 },
      guild_id: '60', user, entitlements: [], authorizing_integration_owners: { 1: user.id }, context: 0, attachment_size_limit: 1,
      data: { id: '70', name, type: 3, target_id: message.id, resolved: { messages: { [message.id]: message } } } });
    await t.waitFor(() => assert(sent.some(body => body.includes(reply)), `${name} did not answer: ${sent}`));
  }
  assert.deepEqual(errors, []);
});
