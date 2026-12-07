import { YouTubeStats } from '../src/services/YouTubeStats';
import { formatYouTubeStatistics } from '../src/services/YouTube';
import { ReplyThreads } from '../src/services/ReplyThreads';
import { ReplyCleanupJournal } from '../src/services/ReplyCleanupJournal';
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test, type TestContext } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Collection, Events, GatewayIntentBits, MessageFlags, MessageFlagsBitField, MessageType, Partials, PermissionFlagsBits, PermissionsBitField, Routes, type APIEmbed, type ClientEvents, type Interaction, type Guild, type Message, type MessageCreateOptions, type InteractionReplyOptions } from 'discord.js';
import { createBot, RESTARTING_REPLY, SHUTDOWN_DRAIN_MS } from '../src/bot';
import type { Config } from '../src/config';
import { data } from '../src/commands/help';
import { commandDefinitions, registerCommands } from '../src/commands/register';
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
  isButton: () => false, isStringSelectMenu: () => false, isChannelSelectMenu: () => false, isRoleSelectMenu: () => false,
};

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
    application: { commands: { set: async () => {} } }, user: { id: botId, tag: 'Linky' },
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
      application: { commands: { set: async () => {} } }, user: { id: botId, tag: 'Linky' },
      guilds: { cache: new Map() },
    } as unknown as Client<true>);
    assert.deepEqual(f.errors, []);
    assert.equal(startupSweeps.length, sweepCount + 1, 'Readiness must start ownership reconciliation');
    return { ...f, startupCleanup: startupSweeps[sweepCount] };
  };

  const failed = await startBot(async () => { throw Error('Storage unavailable'); });
  const replies: string[] = [];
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
      application: { commands: { set: async () => [] } },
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
  assert.match(replies[0].content!, /X, Instagram, TikTok/);
  assert.match(replies[0].content!, /English with a small source-language label/);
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
    application: { commands: { set: async () => {} } }, user: { id: '1491240385031311470', tag: 'Linky' },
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
  await registerCommands({
    get: async route => { calls.push(route); return { id: 'application-id' }; },
    put: async (route, options) => { calls.push([route, options]); return []; },
  });
  assert.deepEqual(calls, [Routes.oauth2CurrentApplication(), [Routes.applicationCommands('application-id'), { body: commandDefinitions }]]);
  assert.deepEqual(commandDefinitions.map(command => command.name), ['help', 'setup', 'settings', 'diagnose', 'fix', 'prompt', 'autofix', 'Fix with Linky']);
  assert.equal(data.toJSON().name, 'help');
});

test('failed application authentication leaves registered commands untouched', async () => {
  await assert.rejects(registerCommands({
    get: async () => { throw new Error('Unauthorized'); },
    put: async () => { assert.fail('Cannot replace commands without an authenticated application'); },
  }), /Unauthorized/);
});

test('startup installs all commands before reporting readiness', async () => {
  const { client, logs, errors } = fixture();
  const calls: unknown[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const application = { commands: { set: async (definitions: unknown) => { calls.push(definitions); await gate; } } };
  assert.deepEqual(calls, []);
  const ready = { application, user: { id: '1491240385031311470', tag: 'Linky' }, guilds: { cache: new Map() } } as unknown as Client<true>;
  const listeners = client.listeners(Events.ClientReady);
  assert.equal(listeners.length, 1);
  // EventEmitter.emit does not await an async listener. Observe its actual completion,
  // including diagnostics initialization, while registration stays explicitly gated.
  const startup = Promise.all(listeners.map(listener => listener(ready)));
  assert.deepEqual(calls, [commandDefinitions]);
  assert.equal(logs.some(entry => JSON.stringify(entry).includes('Logged in as')), false);
  release();
  await startup;
  await client.destroy();
  assert.deepEqual(calls, [commandDefinitions], 'The complete command set is installed exactly once');
  assert.deepEqual(errors, []);
  assert.ok(logs.some(entry => JSON.stringify(entry).includes('Logged in as Linky')));
});

test('failed startup registration disconnects without reporting readiness', async () => {
  const { client, logs, errors } = fixture();
  let destroyed = false;
  const destroy = client.destroy.bind(client);
  client.destroy = async () => { destroyed = true; await destroy(); };
  client.emit(Events.ClientReady, {
    application: { commands: { set: async () => { throw new Error('Registration unavailable'); } } },
  } as unknown as Client<true>);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(destroyed, true);
  await client.destroy();
  assert.equal(errors.length, 1);
  assert.equal(logs.some(entry => /Logged in as|Serving /.test(JSON.stringify(entry))), false);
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
      application: { commands: { set: async () => {} } }, user: { id: botId, tag: 'Linky' },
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
      `> **Shared by <@${sharerId}>** (reply to <@${parentAuthorId}>)`,
      '-# *This is the parent message. [link]*',
    ]);
    assert.equal(referenceFetches, 1, 'Persisted ownership does not replace fetching the actual parent text');
    assert(!sent[0].content!.includes('discord.com/channels/'));
    assert(!sent[0].content!.includes('Older quoted context'));
    assert.deepEqual(sent[0].allowedMentions, { parse: [], users: [sharerId], roles: [], repliedUser: false });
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
  assert.match(reply.content!, /open \/setup for channels, mode and platforms/);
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
  for (const guildId of ['other-server', null]) {
    assert.match((await command(client, 'help', 'new-channel', guildId))[0].content!, /disabled in this channel/);
  }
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
    assert.equal(events.length, 3);
    assert(JSON.stringify(events[2]).includes('linky:details:'));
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
      application: { commands: { set: async () => {} } }, user: { id: botId, tag: 'Linky' }, guilds: { cache: new Map() },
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
    application: { commands: { set: async () => {} } }, user: { id: restartBotId, tag: 'Linky' }, guilds: { cache: new Map() },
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
  const path = join(directory, 'F2-gateway-on.json'), servers = new ServerSettings(path);
  await servers.update('111111111111111111', { replies: true });
  const f = fixture({ settingsPath: path }, servers); const queued: unknown[] = [];
  Object.assign(f.client, { user: { id: 'bot' }, application: { id: 'app' } });
  t.mock.method(ReplyCleanupJournal.prototype, 'enqueue', async (entry: Parameters<ReplyCleanupJournal['enqueue']>[0]) => { queued.push(entry); });
  const parent = { id: '333333333333333333', guildId: '111111111111111111', channelId: '222222222222222222',
    author: { id: 'bot' }, webhookId: 'app', interactionMetadata: { user: { id: 'owner' } }, channel: { type: 0 }, partial: false };
  Reflect.apply(f.client.emit, f.client, [Events.MessageDelete, parent]);
  const second = { ...parent, id: '444444444444444444' };
  Reflect.apply(f.client.emit, f.client, [Events.MessageBulkDelete, new Collection([[second.id, second]]), {}]);
  assert.deepEqual(queued, [parent, second].map(message => ({ guildId: message.guildId, channelId: message.channelId, threadId: message.id })));
});


test('manual reply clicks cannot bypass a pending cleanup reservation', async t => {
  const path = join(directory, 'F2-reserved-settings.json'), servers = new ServerSettings(path);
  const guildId = '111111111111111111'; await servers.update(guildId, { replies: true });
  const f = fixture({ settingsPath: path }, servers); Object.assign(f.client, { user: { id: 'bot' }, application: { id: 'app' } });
  t.mock.method(ReplyCleanupJournal.prototype, 'has', () => true);
  const replies: string[] = [];
  await dispatch(f.client, { isButton: () => true, customId: 'linky:replies:x:20:NASA', guildId,
    user: { id: 'owner' }, message: { id: '333333333333333333', guildId, channelId: '222222222222222222',
      author: { id: 'bot' }, webhookId: 'app', interactionMetadata: { user: { id: 'owner' } }, flags: new MessageFlagsBitField(),
      channel: { type: 0 } },
    reply: async (payload: { content: string }) => { replies.push(payload.content); } });
  assert.deepEqual(replies, ['Replies are unavailable for this post']);
});


for (const parentExists of [false, true]) test(`rejected manual deletion reconciles ${parentExists ? 'existing' : 'already gone'} parent on the same-process sweep without gateway events`, async t => {
  const caseDirectory = mkdtempSync(join(directory, 'F2-settled-removal-'));
  const settingsPath = join(caseDirectory, 'servers.json'), servers = new ServerSettings(settingsPath);
  const guildId = '111111111111111111', channelId = '222222222222222222', threadId = '333333333333333333';
  await servers.update(guildId, { replies: true });
  const f = fixture({ settingsPath }, servers);
  Object.assign(f.client, { user: { id: 'bot' }, application: { id: 'app' } });
  let journal: ReplyCleanupJournal | undefined, parentDeleted = 0, cleaned = 0;
  const reserve = ReplyCleanupJournal.prototype.reserve;
  t.mock.method(ReplyCleanupJournal.prototype, 'reserve', async function (this: ReplyCleanupJournal, entry: Parameters<ReplyCleanupJournal['reserve']>[0]) {
    journal = this; await reserve.call(this, entry);
  });
  const parent = { id: threadId, guildId, channelId, author: { id: 'bot' }, webhookId: 'app', interactionMetadata: { user: { id: 'owner' } },
    flags: new MessageFlagsBitField(), channel: { type: 0 }, delete: async () => { parentDeleted++; } };
  t.mock.method(f.client.channels, 'fetch', async () => ({ messages: { fetch: async () => {
    if (!parentExists) throw Object.assign(new Error('Unknown message'), { code: 10008 });
    return parent;
  } } }) as never);
  t.mock.method(ReplyThreads.prototype, 'cleanup', async () => { cleaned++; });
  await dispatch(f.client, { isButton: () => true, customId: 'linky:remove-manual', guildId, channelId,
    applicationId: 'app', client: f.client, user: { id: 'owner' }, message: parent,
    deferUpdate: async () => {}, deleteReply: async () => { throw Error('Deletion request failed ambiguously'); } });
  assert.ok(journal); assert.equal(journal.has(threadId), true);
  const replies: string[] = [];
  const click = () => dispatch(f.client, { isButton: () => true, customId: 'linky:replies:x:20:NASA', guildId,
    user: { id: 'owner' }, message: parent, reply: async (payload: { content: string }) => { replies.push(payload.content); } });
  await click(); assert.equal(replies.at(-1), 'Replies are unavailable for this post');
  await journal.sweep();
  assert.equal(parentDeleted, parentExists ? 1 : 0); assert.equal(cleaned, 1);
  assert.equal(journal.has(threadId), false);
  assert.deepEqual(JSON.parse(readFileSync(join(caseDirectory, 'reply-cleanup.json'), 'utf8')), []);
  await click(); assert.match(replies.at(-1)!, /Missing permission:/);
});

/** Capture createBot's real expiry queue; all policy and cleanup callbacks remain production wiring. */
async function youtubeCommentsBot(t: TestContext, options: { replies?: boolean; display?: 'counts' | 'counts-and-comment'; key?: boolean; scope?: boolean; channelType?: number } = {}) {
  const caseDirectory = mkdtempSync(join(directory, 'F4-production-youtube-'));
  const settingsPath = join(caseDirectory, 'servers.json');
  const servers = new ServerSettings(settingsPath);
  await servers.set(restartGuildId, true);
  await servers.update(restartGuildId, { replies: options.replies ?? true, ...(options.display ? { youtubeDisplay: options.display } : {}),
    ...(options.scope === false ? { channelIds: [] } : {}) });
  let stats!: YouTubeStats, now = Date.now(), lookups = 0, threadFetches = 0, creates = 0, edits = 0;
  let visibleThread = true, failingThread = false;
  let lookupRelease: (() => void) | undefined, lookupEntered: (() => void) | undefined;
  let sendRelease: (() => void) | undefined, sendEntered: (() => void) | undefined;
  let lookupGate: Promise<void> | undefined, sendGate: Promise<void> | undefined;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(YouTubeStats.prototype, 'start', function(this: YouTubeStats) { stats = this; });
  const copied = new Map<string, any>(), answers: string[] = [];
  const thread: any = { id: '1491242185331576885', guildId: restartGuildId, parentId: restartChannelId, ownerId: restartBotId,
    name: 'YouTube comments', archived: false, locked: false, messageCount: 0, url: 'https://discord.com/channels/thread',
    isThread: () => true, permissionsFor: () => new PermissionsBitField(PermissionsBitField.All & ~PermissionFlagsBits.ManageMessages),
    send: async (payload: any) => { sendEntered?.(); await sendGate;
      const id = String(BigInt(message.id) + BigInt(copied.size + 1));
      copied.set(id, { id, author: { id: restartBotId }, type: MessageType.Default, components: payload.components,
        createdTimestamp: now, delete: async () => { copied.delete(id); } }); thread.messageCount++; },
    messages: { fetch: async () => new Collection(copied) },
    setName: async (name: string) => { thread.name = name; }, setArchived: async (value: boolean) => { thread.archived = value; } };
  const channel: any = { id: restartChannelId, guildId: restartGuildId, type: options.channelType ?? 0, isThread: () => false, isTextBased: () => true,
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All), threads: { cache: new Collection() },
    messages: { fetch: async () => message } };
  let components: any[] = [];
  const message: any = { id: thread.id, guildId: restartGuildId, channelId: restartChannelId, author: { id: restartBotId, bot: true },
    createdTimestamp: now, content: '', hasThread: false, channel, get components() { return components; },
    fetch: async () => message,
    edit: async (payload: any) => { edits++; components = payload.components.map((row: any) => ({ ...row,
      components: row.components.map((button: any) => ({ ...button, customId: button.custom_id })), toJSON: () => row })); return message; },
    startThread: async (options: { name: string }) => { thread.name = options.name; creates++; message.hasThread = visibleThread; return thread; }, delete: async () => {} };
  t.mock.method(globalThis, 'fetch', async (input: any) => {
    const url = new URL(String(input)); assert.equal(url.origin, 'https://www.googleapis.com');
    lookups++; lookupEntered?.(); await lookupGate;
    return new Response(JSON.stringify({ items: [{ id: 'thread', snippet: { videoId: 'dQw4w9WgXcQ', topLevelComment: { id: 'comment', snippet: {
      textDisplay: 'Comment text', authorDisplayName: 'Viewer', likeCount: 1, publishedAt: '2026-11-24T00:00:00Z' } } } }] }));
  });
  const f = fixture({ settingsPath, channelIds: [], serverIds: [], rewritePlatforms: ['youtube'], youtubeApiKey: options.key === false ? undefined : 'synthetic-key' }, servers);
  t.mock.method(f.client.channels, 'fetch', async (id: string) => {
    if (id === message.id) { threadFetches++; if (failingThread) throw Error('transient thread fetch'); return thread; }
    assert.equal(id, restartChannelId); return channel;
  });
  await startBot(f.client);
  const publish = () => stats.publish(message, [formatYouTubeStatistics({ commentCount: '7' }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')!]);
  const click = () => dispatch(f.client, { isButton: () => true, customId: 'linky:yt:replies:dQw4w9WgXcQ', guildId: restartGuildId,
    channelId: restartChannelId, channel, message, guild: { members: { me: { id: restartBotId } } }, user: { id: 'member' },
    reply: async (p: any) => { answers.push(p.content); }, deferReply: async () => {}, editReply: async (p: any) => { answers.push(p.content); }, deferred: true });
  return { ...f, stats, servers, message, thread, channel, copied, answers, publish, click,
    get lookups() { return lookups; }, get threadFetches() { return threadFetches; }, get creates() { return creates; }, get edits() { return edits; },
    controls: () => JSON.stringify(components.map(row => row.toJSON())),
    expire: () => { now += 86400000; }, hideThreadFlag: () => { visibleThread = false; },
    failThread: () => { failingThread = true; }, allowThread: () => { failingThread = false; },
    holdLookup: () => { assert(JSON.stringify(components).includes('linky:yt:replies:')); const entered = new Promise<void>(r => { lookupEntered = r; }); lookupGate = new Promise<void>(r => { lookupRelease = r; }); return { entered, release: () => lookupRelease!() }; },
    holdSend: () => { assert(JSON.stringify(components).includes('linky:yt:replies:')); const entered = new Promise<void>(r => { sendEntered = r; }); sendGate = new Promise<void>(r => { sendRelease = r; }); return { entered, release: () => sendRelease!() }; },
    records: () => JSON.parse(readFileSync(join(caseDirectory, 'youtube-stats.json'), 'utf8')),
  };
}

for (const scenario of [
  { name: 'default display enabled', allowed: true },
  { name: 'replies off', replies: false, allowed: false },
  { name: 'counts only', display: 'counts' as const, allowed: false },
  { name: 'key absent', key: false, allowed: false },
  { name: 'channel out of scope', scope: false, allowed: false },
  { name: 'forum channel', channelType: 15, allowed: false },
  { name: 'thread channel', channelType: 11, allowed: false },
]) test(`createBot YouTube publication gate: ${scenario.name}`, async t => {
  const f = await youtubeCommentsBot(t, scenario); await f.publish();
  assert.equal(f.controls().includes('linky:yt:replies:'), scenario.allowed);
  assert.equal(f.lookups, 0); assert.deepEqual(f.errors, []);
});

test('createBot YouTube clicks recheck current scope and pending cleanup before requests', async t => {
  const f = await youtubeCommentsBot(t); await f.publish();
  await f.servers.update(restartGuildId, { channelIds: [] }); await f.click();
  assert.equal(f.lookups, 0); assert.match(f.answers.at(-1)!, /Comments are unavailable/);
  await f.servers.update(restartGuildId, { channelIds: [restartChannelId] });
  t.mock.method(ReplyCleanupJournal.prototype, 'has', () => true); await f.click();
  assert.equal(f.lookups, 0); assert.equal(f.creates, 0); assert.deepEqual(f.errors, []);
});

for (const hidden of [false, true]) test(`createBot YouTube expiry cleans pages with ${hidden ? 'in-process creation' : 'HasThread'} evidence`, async t => {
  const f = await youtubeCommentsBot(t); await f.publish();
  if (hidden) f.hideThreadFlag();
  const send = f.holdSend(), click = f.click(); await send.entered;
  f.expire(); const sweep = f.stats.sweep(); await new Promise<void>(r => setImmediate(r));
  const controlsRemoved = !f.controls().includes('linky:yt:');
  send.release(); await click; await sweep;
  assert(controlsRemoved, 'Controls never wait for the thread in-flight send');
  assert.equal(f.copied.size, 0); assert.equal(f.thread.name, 'Replies removed'); assert.equal(f.thread.archived, true);
  assert.equal(f.records().length, 0); assert.deepEqual(f.errors, []);
});

test('createBot YouTube expiry bypasses cached member-owned thread discovery even when fetch would fail', async t => {
  const f = await youtubeCommentsBot(t, { replies: false }); await f.publish();
  f.message.hasThread = true; f.thread.ownerId = 'member'; f.channel.threads.cache.set(f.message.id, f.thread); f.failThread();
  f.expire(); await f.stats.sweep();
  assert(!f.controls().includes('linky:yt:')); assert.equal(f.threadFetches, 0); assert.equal(f.records().length, 0);
});

test('createBot YouTube expiry removes controls before transient thread failure and retries cleanup alone', async t => {
  const f = await youtubeCommentsBot(t); await f.publish(); await f.click();
  assert(f.copied.size > 0); f.failThread(); f.expire(); const edits = f.edits; await f.stats.sweep();
  assert(!f.controls().includes('linky:yt:')); assert.equal(f.edits, edits + 1); assert.equal(f.records().length, 1);
  await f.stats.sweep(); assert.equal(f.edits, edits + 1); assert.equal(f.records().length, 1);
  f.allowThread(); await f.stats.sweep(); assert.equal(f.edits, edits + 1); assert.equal(f.records().length, 0);
  assert.equal(f.copied.size, 0); assert.equal(f.thread.name, 'Replies removed'); assert.equal(f.thread.archived, true);
});

test('createBot YouTube lookup racing expiry refuses thread creation after lookup returns', async t => {
  const f = await youtubeCommentsBot(t); await f.publish(); const gate = f.holdLookup(), click = f.click(); await gate.entered;
  f.expire(); gate.release(); await click;
  assert.equal(f.creates, 0); assert.equal(f.copied.size, 0); assert.match(f.answers.at(-1)!, /comments thread.*removed/);
  assert.deepEqual(f.errors, []);
});

test('createBot YouTube header count time is the parent publication time rather than click time', async t => {
  const f = await youtubeCommentsBot(t); f.message.createdTimestamp = Date.now() - 123000;
  await f.publish(); await f.click();
  assert.equal(f.thread.name, 'YouTube comments');
  const output = JSON.stringify([...f.copied.values()].map(message => message.components));
  assert(output.includes(`Count as of <t:${Math.floor(f.message.createdTimestamp / 1000)}:f>`));
  assert(!output.includes(`Count as of <t:${Math.floor(Date.now() / 1000)}:f>`));
});

test('createBot YouTube expiry uses exact history membership after the conservative cap is full', async t => {
  let manager!: ReplyThreads; const handle = ReplyThreads.prototype.handle;
  t.mock.method(ReplyThreads.prototype, 'handle', function(this: ReplyThreads, ...args: Parameters<typeof handle>) { manager = this; return handle.apply(this, args); });
  const f = await youtubeCommentsBot(t, { replies: false }); await f.publish(); await f.click();
  Object.assign(manager, { created: new Set(Array.from({ length: 10000 }, (_, i) => `history-${i}`)), creationHistoryFull: true });
  assert.equal(manager.hasCreation(f.message.id), true); assert.equal(manager.hasExactCreation(f.message.id), false);
  assert.equal((f.stats as any).options.hasCommentCreation(f.message.id), false);
  f.expire(); await f.stats.sweep(); assert.equal(f.threadFetches, 0); assert.equal(f.lookups, 0); assert.equal(f.records().length, 0);
});

test('createBot YouTube held comment cleanup never holds unrelated publication or parent removal', async t => {
  const f = await youtubeCommentsBot(t); await f.publish();
  const send = f.holdSend(), click = f.click(); await send.entered;
  f.expire(); const sweep = f.stats.sweep(); await new Promise<void>(r => setImmediate(r));
  let published = false, removed = false, publishedBeforeRelease = false, removedBeforeRelease = false;
  const unrelated: any = { ...f.message, id: '1491242185331576886', guildId: '987654321098765433', hasThread: false, components: [],
    edit: async () => { published = true; } };
  await f.servers.set(unrelated.guildId, true); // Its replies preference stays off.
  const publish = f.stats.publish(unrelated, [formatYouTubeStatistics({ commentCount: '7' }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')!]);
  const remove = f.stats.removeForMessage(f.message.id).then(() => { removed = true; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.all([publish, remove]), new Promise<void>(resolve => { timer = setTimeout(resolve, 500); })]);
    publishedBeforeRelease = published; removedBeforeRelease = removed;
  } finally { clearTimeout(timer); send.release(); await click; await sweep; await publish; await remove; }
  assert.equal(publishedBeforeRelease, true, 'An unrelated replies-off server publishes before thread cleanup is released');
  assert.equal(removedBeforeRelease, true, 'Parent pre-delete removal completes before thread cleanup is released');
  assert.equal(f.threadFetches, 1, 'Only the expiry job performs thread cleanup, not removeForMessage');
});

test('createBot YouTube removeForMessage skips comment cleanup before parent removal', async t => {
  const f = await youtubeCommentsBot(t); await f.publish(); await f.click();
  await f.stats.removeForMessage(f.message.id);
  assert.equal(f.threadFetches, 0); assert(f.copied.size > 0); assert.equal(f.records().length, 0);
});

test('createBot YouTube failed comments cleanup has the correct log subsystem', async t => {
  const f = await youtubeCommentsBot(t); await f.publish(); await f.click(); f.failThread(); f.expire();
  await f.stats.sweep();
  assert(f.warnings.some(value => JSON.stringify(value).includes('YouTube comments cleanup')));
  assert(!f.warnings.some(value => JSON.stringify(value).includes('YouTube statistics cleanup')));
});

test('createBot YouTube concurrent expiry sweeps share cleanup and cannot retire a newer publication', async t => {
  const f = await youtubeCommentsBot(t); await f.publish();
  const send = f.holdSend(), click = f.click(); await send.entered; f.expire();
  const first = f.stats.sweep(); await new Promise<void>(r => setImmediate(r));
  const second = f.stats.sweep(); await new Promise<void>(r => setImmediate(r));
  let replaced = false, replacedBeforeRelease = false;
  const replace = (async () => { await f.stats.removeForMessage(f.message.id); await f.publish(); replaced = true; })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([replace, new Promise<void>(resolve => { timer = setTimeout(resolve, 500); })]);
    replacedBeforeRelease = replaced;
  } finally { clearTimeout(timer); send.release(); await click; await first; await second; await replace; }
  assert(replacedBeforeRelease, 'Replacement must complete outside the held comment cleanup');
  assert.equal(f.threadFetches, 1); assert.equal(f.records().length, 1);
  assert(f.stats.canView(f.message, 'dQw4w9WgXcQ'), 'Old cleanup cannot retire the replacement entry');
});

test('createBot YouTube comment cleanup retirement write failure preserves retry state', async t => {
  const f = await youtubeCommentsBot(t); await f.publish(); await f.click(); f.expire();
  const writer = (f.stats as any).write;
  t.mock.method(f.stats as any, 'write', async (path: string, content: string) => {
    if (f.thread.archived) throw Error('retirement write failure'); return writer(path, content);
  });
  await f.stats.sweep(); assert.equal(f.records().length, 1); assert.equal(f.copied.size, 0);
  assert(f.warnings.some(value => JSON.stringify(value).includes('YouTube comments cleanup')));
  t.mock.method(f.stats as any, 'write', writer); await f.stats.sweep(); assert.equal(f.records().length, 0);
});

test('createBot YouTube resolver itself rejects forum channels before the core channel guard', async t => {
  let manager!: ReplyThreads; const handle = ReplyThreads.prototype.handle;
  t.mock.method(ReplyThreads.prototype, 'handle', function(this: ReplyThreads, ...args: Parameters<typeof handle>) { manager = this; return handle.apply(this, args); });
  const f = await youtubeCommentsBot(t); await f.publish(); await f.click();
  f.channel.type = 15;
  const target = (manager as any).options.resolveTarget({ customId: 'linky:yt:replies:dQw4w9WgXcQ', message: f.message });
  assert.equal(target.valid(f.message), false);
});

test('createBot YouTube terminal comments cleanup retains seven days then drops with comments logging', async t => {
  const f = await youtubeCommentsBot(t); await f.publish(); await f.click(); f.failThread(); f.expire();
  for (let i = 0; i < 7; i++) f.expire();
  await f.stats.sweep(); assert.equal(f.records().length, 1);
  f.expire(); await f.stats.sweep(); assert.equal(f.records().length, 0);
  assert(f.warnings.some(value => JSON.stringify(value).includes('YouTube comments cleanup still failed more than seven days')));
});

test('R11 createBot wires the durable reply history literal beside the settings file', async t => {
  const caseDirectory = mkdtempSync(join(directory, 'F6-R11-wiring-'));
  const settingsPath = join(caseDirectory, 'custom-settings.json'); let historyPath: unknown;
  t.mock.method(ReplyThreads.prototype, 'handle', async function(this: ReplyThreads) {
    historyPath = (this as unknown as { options: { historyPath?: string } }).options.historyPath;
    return true;
  });
  const { client } = fixture({ settingsPath });
  await dispatch(client, { isButton: () => true, customId: 'linky:replies:x:20:NASA' });
  assert.equal(historyPath, join(caseDirectory, 'reply-creation-history.json'));
});

test('bot routes private role selections through the setup permission boundary', async () => {
  const settingsPath = join(directory, 'role-select-servers.json'), servers = new ServerSettings(settingsPath);
  const { client, errors } = fixture({ settingsPath }, servers);
  const guildId = '111111111111111111', roleId = '222222222222222222';
  const replies: unknown[] = [];
  await dispatch(client, { isRoleSelectMenu: () => true, customId: 'linky:setup:roles', values: [roleId],
    guildId, channelId: roleId, guild: { members: { me: null }, roles: { fetch: async () => ({ id: roleId, guild: { id: guildId } }) } },
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.ManageGuild),
    deferUpdate: async () => {}, editReply: async (payload: unknown) => { replies.push(payload); } });
  assert.deepEqual(errors, []);
  assert.deepEqual(servers.getPreferences(guildId), { excludedRoleIds: [roleId] });
  assert.equal(servers.get(guildId), undefined);
  assert.equal(replies.length, 1);
});

test('bot trusts member roles only from the same Gateway dispatch, never an old SDK cached member', async t => {
  let providerRequests = 0;
  t.mock.method(globalThis, 'fetch', async () => { providerRequests++; return new Response('{}', { status: 503 }); });
  for (const packet of ['fresh', 'missing-member', 'expired']) {
    const caseDirectory = mkdtempSync(join(directory, 'gateway-roles-'));
    const settingsPath = join(caseDirectory, 'servers.json'), servers = new ServerSettings(settingsPath);
    const role = '333333333333333333';
    await servers.update(restartGuildId, { excludedRoleIds: [role] });
    const { client, errors } = fixture({ settingsPath, channelIds: [restartChannelId], rewritePlatforms: ['x'] }, servers);
    const f = linkMessage(client, snowflakeAt(Date.now(), replacements++), Date.now());
    let fetches = 0;
    Object.assign(f.source.guild, { id: restartGuildId });
    const cached = { id: f.source.author.id, guild: { id: restartGuildId }, partial: false,
      roles: { cache: new Collection(packet === 'fresh' ? [[role, {}]] : []) } };
    Object.defineProperty(f.source, 'member', { value: cached });
    Object.assign(f.source.guild.members, { fetch: async () => {
      fetches++;
      return { ...cached, roles: { cache: new Collection([[role, {}]]) } };
    } });
    client.emit(Events.Raw, { t: 'MESSAGE_CREATE', d: { id: f.source.id, guild_id: restartGuildId,
      author: { id: f.source.author.id }, ...(packet === 'missing-member' ? {} : { member: { roles: [role] } }) } } as never);
    if (packet === 'expired') await new Promise<void>(resolve => { setImmediate(resolve); });
    client.emit(Events.MessageCreate, f.source);
    await client.destroy(); // drain the handler without Discord or provider network calls
    assert.deepEqual(errors, []);
    assert.equal(fetches, packet === 'fresh' ? 0 : 1, packet);
    assert.equal(providerRequests, 0, 'Excluded or stale members must be checked before any provider lookup');
    assert.equal(f.record.sent.length, 0);
    assert.equal(f.record.deleted, false);
  }
});
