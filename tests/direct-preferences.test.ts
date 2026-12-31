import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ApplicationIntegrationType, InteractionContextType, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { execute as help } from '../src/commands/help';
import { data, execute } from '../src/commands/personal';
import type { Config } from '../src/config';
import { atomicWrite } from '../src/services/AtomicWrite';
import { DirectPreferences, DIRECT_PREFERENCE_LIMIT } from '../src/services/DirectPreferences';
import { REWRITE_PLATFORMS } from '../src/services/LinkConfiguration';
import { ServerSettings } from '../src/services/ServerSettings';
import { TEST_GUILD_ID, TEST_USER_ID as USER } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-direct-'));
after(() => rmSync(directory, { recursive: true, force: true }));
let next = 0;
const file = () => join(directory, `${next++}.json`);
const OTHER = '222222222222222222';
const defaults = { replies: true, translateTweets: true, youtubeDisplay: 'counts-and-comment' };
const config: Config = { channelIds: [], serverIds: [], settingsPath: 'unused', discordToken: 'unused',
  rewritePlatforms: REWRITE_PLATFORMS, translateTweets: true, youtubeApiKey: 'fixture' };

function request(options: Record<string, string | boolean> = {}, context = InteractionContextType.BotDM, id = USER) {
  const events: { flags?: number; content?: string; allowedMentions?: unknown }[] = [];
  const send = async (payload: typeof events[number]) => { events.push(payload); };
  const interaction = { context, user: { id }, guildId: context === InteractionContextType.Guild ? TEST_GUILD_ID : null,
    options: { getBoolean: (name: string) => options[name] ?? null, getString: (name: string) => options[name] ?? null },
    reply: send, deferReply: send, editReply: send } as unknown as ChatInputCommandInteraction;
  return { interaction, events, content() {
    assert.equal(events[0].flags, MessageFlags.Ephemeral);
    assert.deepEqual(events.at(-1)?.allowedMentions, { parse: [] });
    const text = events.at(-1)?.content;
    assert(text && text.length <= 2000);
    return text;
  } };
}

test('DM preferences persist deviations only, merge queued changes and erase just the requester on reset', async () => {
  const path = file(), store = new DirectPreferences(path);
  assert.deepEqual(store.get(USER), defaults);
  await store.update(USER, { replies: true, translateTweets: true, youtubeDisplay: 'counts-and-comment', platforms: { x: true } });
  assert(!existsSync(path));
  const patch = { platforms: { x: false } };
  const writes = [store.update(USER, patch), store.update(OTHER, { translateTweets: false }),
    store.update(USER, { replies: false, youtubeDisplay: 'counts', platforms: { instagram: false } })];
  patch.platforms.x = true;
  await store.flush();
  const restarted = new DirectPreferences(path);
  await Promise.all(writes);
  const saved = { replies: false, youtubeDisplay: 'counts', platforms: { x: false, instagram: false } };
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { [USER]: saved, [OTHER]: { translateTweets: false } });
  restarted.get(USER).platforms!.x = true;
  assert.deepEqual(restarted.get(USER), { ...defaults, ...saved });
  await restarted.update(USER, { replies: true, youtubeDisplay: 'counts-and-comment', platforms: { x: true } });
  assert.deepEqual(new DirectPreferences(path).get(USER), { ...defaults, platforms: { instagram: false } });
  await restarted.reset(USER);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { [OTHER]: { translateTweets: false } });
  await restarted.update(OTHER, { translateTweets: true });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {});
});

test('invalid IDs, server controls, non-boolean flags and invalid platform or display choices are rejected on load and update', async () => {
  const path = file(), store = new DirectPreferences(path, async () => assert.fail('invalid write'));
  for (const bad of [true, [], null, { replies: 'yes' }, { translateTweets: 1 }, { youtubeDisplay: 'unknown' },
    { mode: 'replace' }, { enabled: true }, { channelIds: [] }, { eromeChannels: 'all' }, { platforms: [] },
    { platforms: { erome: true } }, { platforms: { unknown: false } }, { platforms: { x: 0 } }]) {
    await assert.rejects(store.update(USER, bad as never));
    writeFileSync(path, JSON.stringify({ [USER]: bad }));
    assert.throws(() => new DirectPreferences(path));
  }
  await assert.rejects(store.update('bad', { replies: false }));
  await assert.rejects(store.reset('bad'));
  for (const json of ['{', '[]', 'null', '{"bad":{"replies":false}}', '{}'.padEnd(4 * 1024 * 1024 + 1)]) {
    writeFileSync(path, json);
    assert.throws(() => new DirectPreferences(path));
  }
});

test('DM record limits reject excess accounts without evicting users or preventing reset', async () => {
  const path = file();
  const full = Object.fromEntries(Array.from({ length: DIRECT_PREFERENCE_LIMIT }, (_, i) => [`1000000000000${String(i).padStart(5, '0')}`, { replies: false }]));
  writeFileSync(path, JSON.stringify({ ...full, [USER]: { replies: false } }));
  assert.throws(() => new DirectPreferences(path));
  writeFileSync(path, JSON.stringify(full));
  const store = new DirectPreferences(path);
  await assert.rejects(store.update(USER, { replies: false }), /limit/);
  assert.equal(readFileSync(path, 'utf8'), JSON.stringify(full));
  await store.reset(Object.keys(full)[0]);
  await store.update(USER, { replies: false });
  assert.equal(new DirectPreferences(path).get(USER).replies, false);
});

test('/personal offers only optional DM settings across both installs and refuses guild requests before reading options', async () => {
  const command = data.toJSON();
  assert.deepEqual(command.integration_types, [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall]);
  assert.deepEqual(command.contexts, [InteractionContextType.BotDM, InteractionContextType.PrivateChannel]);
  assert.equal(command.default_member_permissions, undefined);
  assert.deepEqual(command.options?.map(option => option.name), ['replies', 'translate_tweets', 'youtube_display', 'reset',
    ...REWRITE_PLATFORMS.filter(platform => platform !== 'erome')]);
  assert(!command.options?.some(option => option.required));
  const path = file(), store = new DirectPreferences(path);
  for (const context of [InteractionContextType.Guild, InteractionContextType.PrivateChannel]) {
    const f = request({ reset: true }, context);
    Object.assign(f.interaction, { guildId: context === InteractionContextType.Guild ? null : TEST_GUILD_ID, options: undefined });
    await execute(f.interaction, config, store);
    assert.match(f.content(), /Use \/personal in a DM or group DM/);
  }
  assert(!existsSync(path));
});

test('/personal in bot and group DMs shares only the requester’s settings, including each supported platform', async () => {
  const path = file(), store = new DirectPreferences(path);
  const view = request();
  await execute(view.interaction, config, store);
  assert.match(view.content(), /Top comment: On/);
  assert.match(view.content(), /English tweet translation: On/);
  assert.match(view.content(), /YouTube display: Counts and top comment/);
  assert.doesNotMatch(view.content(), /Erome|\/settings|\/autofix/);
  assert(!existsSync(path));
  const platforms = Object.fromEntries(REWRITE_PLATFORMS.filter(name => name !== 'erome').map(name => [name, false]));
  const change = request({ ...platforms, replies: false, youtube_display: 'preview', translate_tweets: false }, InteractionContextType.PrivateChannel);
  await execute(change.interaction, config, store);
  assert.match(change.content(), /All platforms are currently disabled/);
  assert.deepEqual(new DirectPreferences(path).get(USER), { platforms, replies: false, translateTweets: false, youtubeDisplay: 'preview' });
  assert.deepEqual(store.get(OTHER), defaults);
  const conflict = request({ reset: true, x: true });
  await execute(conflict.interaction, config, store);
  assert.match(conflict.content(), /by itself/);
  assert.equal(store.get(USER).platforms?.x, false);
  const reset = request({ reset: true });
  await execute(reset.interaction, config, store);
  assert.match(reset.content(), /were reset/);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {});
});

test('/personal acknowledges only durable updates and recovers after invalid input and failed writes', async () => {
  const path = file();
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let fail = false;
  const store = new DirectPreferences(path, async (target, content) => {
    await gate;
    if (fail) throw new Error('Disk full');
    await atomicWrite(target, content);
  });
  const first = request({ youtube_display: 'counts' });
  const pending = execute(first.interaction, config, store);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(first.events.length, 1);
  assert.deepEqual(store.get(USER), defaults);
  resume();
  await pending;
  assert.match(first.content(), /YouTube display: Counts only/);
  fail = true;
  for (const f of [request({ reset: true }), request({ youtube_display: 'bad' })]) {
    await assert.rejects(execute(f.interaction, config, store));
    assert.match(f.content(), /previous choices are unchanged/);
    assert.equal(store.get(USER).youtubeDisplay, 'counts');
    assert.equal(new DirectPreferences(path).get(USER).youtubeDisplay, 'counts');
  }
  fail = false;
  await store.reset(USER);
  assert.deepEqual(new DirectPreferences(path).get(USER), defaults);
});

test('private DM help follows personal and operator limits and never offers automatic or administrative actions', async () => {
  const store = new DirectPreferences(file()), servers = new ServerSettings(file());
  const restricted: Config = { ...config, rewritePlatforms: ['x', 'youtube', 'erome'], translateTweets: false, youtubeApiKey: undefined };
  const f = request({ replies: false, translate_tweets: true, instagram: true, youtube_display: 'counts-and-comment' });
  await execute(f.interaction, restricted, store);
  assert.match(f.content(), /Disabled by the bot operator: Instagram/);
  assert.match(f.content(), /English tweet translation: Off \(disabled by the bot operator\)/);
  assert.match(f.content(), /Video details are unavailable/);
  await store.update(USER, { platforms: { bluesky: false } });
  for (const id of [USER, OTHER]) {
    const dm = request({}, InteractionContextType.PrivateChannel, id);
    await help(dm.interaction, config, servers, store);
    const text = dm.content();
    assert.match(text, /\/fix replies:false/);
    assert.match(text, /\/personal reset:true/);
    assert.match(text, /does not monitor DMs/);
    assert.match(text, /outdated.*reselect \/fix.*Apps → Fix with Linky/);
    assert.doesNotMatch(text, /Erome|\/settings|\/setup|\/autofix|Manage Server|repost/);
    if (id === USER) {
      assert.match(text, /Top comment: Off/);
      assert.match(text, /Only counts are shown privately/);
      assert.doesNotMatch(text, /Supported platforms:.*Bluesky|media_only/);
    } else {
      assert.match(text, /Top comment: On/);
      assert.match(text, /media_only:true/);
      assert.match(text, /Extra details for a single video are private/);
    }
  }
  const guild = request({}, InteractionContextType.Guild, OTHER);
  await help(guild.interaction, config, servers, store);
  assert.match(guild.content(), /Top comment: Off/);
  assert.match(guild.content(), /Manage Server/);
  assert.doesNotMatch(guild.content(), /\/personal/);
  assert.deepEqual(servers.getPreferences(TEST_GUILD_ID), {});
});
