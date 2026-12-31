import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApplicationIntegrationType, InteractionContextType, MessageFlags, PermissionFlagsBits, PermissionsBitField, type ChatInputCommandInteraction } from 'discord.js';
import type { Config } from '../src/config';
import { data, effectivePreferences, execute } from '../src/commands/settings';
import { execute as help } from '../src/commands/help';
import { ServerSettings } from '../src/services/ServerSettings';
import { REWRITE_PLATFORMS } from '../src/services/SocialLinkService';

const directory = mkdtempSync(join(tmpdir(), 'linky-settings-command-'));
after(() => rmSync(directory, { recursive: true, force: true }));
const SERVER = '111111111111111111';
let nextFile = 0;
const file = () => join(directory, `${nextFile++}.json`);
const config: Config = {
  discordToken: 'test', channelIds: [], serverIds: [], rewritePlatforms: ['instagram', 'tiktok', 'x'],
  translateTweets: true, settingsPath: 'unused',
};

function interaction(options: Record<string, string | boolean> = {}, guildId: string | null = SERVER,
  permissions: bigint = PermissionFlagsBits.ManageGuild) {
  const events: { name: string; payload: any }[] = [];
  const command = {
    guildId, channelId: 'channel', memberPermissions: new PermissionsBitField(permissions),
    options: { getBoolean: (name: string) => options[name] ?? null, getString: (name: string) => options[name] ?? null },
    reply: async (payload: unknown) => { events.push({ name: 'reply', payload }); },
    deferReply: async (payload: unknown) => { events.push({ name: 'defer', payload }); },
    editReply: async (payload: unknown) => { events.push({ name: 'edit', payload }); },
  };
  return { command: command as unknown as ChatInputCommandInteraction, events };
}

test('settings states that Instagram shows media without the caption, with no Instagram caption options', async () => {
  const servers = new ServerSettings(file());
  const f = interaction();
  await execute(f.command, config, servers);
  assert.match(f.events[1].payload.content, /Instagram posts show their author and media without the caption\./);
  assert.doesNotMatch(f.events[1].payload.content, /Instagram caption translation|Media-first|Compact/);
  assert.doesNotMatch(JSON.stringify(data.toJSON()), /translate_instagram|instagram_presentation/);
});

test('help fits Discord with all platforms, translations and scope', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  const f = interaction();
  await help(f.command, { ...config, rewritePlatforms: REWRITE_PLATFORMS }, servers);
  assert.ok(f.events[0].payload.content.length <= 2000, `${f.events[0].payload.content.length} characters`);
  assert.match(f.events[0].payload.content, /\/autofix enabled:false/);
  assert.match(f.events[0].payload.content, /Test here/);
  assert.match(f.events[0].payload.content, /\/fix media_only:true for private Bluesky image files/);
  assert.match(f.events[0].payload.content, /Instagram posts show their media without the caption/);
});

test('settings fits Discord with all platforms and explains community support without a video API key', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  const f = interaction();
  await execute(f.command, { ...config, rewritePlatforms: REWRITE_PLATFORMS }, servers);
  const content = f.events[1].payload.content;
  assert.ok(content.length <= 2000, `${content.length} characters`);
  assert.match(content, /community posts need no API key/);
});

test('settings is restricted to server installs and Manage Server with optional choices', () => {
  const command = data.toJSON();
  assert.deepEqual(command.contexts, [InteractionContextType.Guild]);
  assert.deepEqual(command.integration_types, [ApplicationIntegrationType.GuildInstall]);
  assert.equal(command.default_member_permissions, PermissionFlagsBits.ManageGuild.toString());
  assert.deepEqual(command.options?.map(option => option.name), ['mode', 'reply_suppress_embeds', 'instagram', 'tiktok', 'x', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'pixiv', 'qbdimes', 'erome', 'replies', 'translate_tweets', 'youtube_display']);
  assert.doesNotMatch(JSON.stringify(command), /erome_channels/);
  assert.equal(command.options?.some(option => option.required), false);
});

test('Reply suppression defaults off, saves privately per server without enabling it, and is effective only in Reply mode', async () => {
  const path = file(), servers = new ServerSettings(path);
  assert.equal(effectivePreferences(config, {}).replySuppressEmbeds, false);
  const f = interaction({ mode: 'reply', reply_suppress_embeds: true });
  await execute(f.command, config, servers);
  const saved = new ServerSettings(path);
  assert.equal(saved.get(SERVER), undefined);
  assert.deepEqual(saved.getPreferences(SERVER), { mode: 'reply', replySuppressEmbeds: true });
  assert.equal(saved.getPreferences('222222222222222222').replySuppressEmbeds, undefined);
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(f.events[1].payload.content, /Hide native previews in Reply: On \(needs Manage Messages\)/);
  assert.match(f.events[1].payload.content, /Stays hidden after Remove\. No Linky undo; repost with this off/);
  const replace = interaction({ mode: 'replace' });
  await execute(replace.command, config, servers);
  assert.match(replace.events[1].payload.content, /Hide native previews in Reply: Off \(saved on; requires Reply mode\)/);
  assert.equal(effectivePreferences(config, servers.getPreferences(SERVER)).replySuppressEmbeds, false);
  assert.equal(servers.getPreferences(SERVER).replySuppressEmbeds, true);
  await execute(interaction({ reply_suppress_embeds: false }).command, config, servers);
  assert.equal(new ServerSettings(path).getPreferences(SERVER).replySuppressEmbeds, false);
});

test('ordinary members cannot enable Reply suppression', async () => {
  const servers = new ServerSettings(file());
  const f = interaction({ mode: 'reply', reply_suppress_embeds: true }, SERVER, 0n);
  await execute(f.command, config, servers);
  assert.deepEqual(servers.getPreferences(SERVER), {});
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
});

for (const [name, guildId, permissions] of [
  ['DM', null, PermissionFlagsBits.ManageGuild],
  ['ordinary member', SERVER, PermissionFlagsBits.SendMessages],
] as const) {
  test(`settings denies a ${name} privately without reading options or saving`, async () => {
    const servers = new ServerSettings(file(), async () => assert.fail('Unauthorized write'));
    const { command, events } = interaction({ mode: 'reply', translate_tweets: true, erome_channels: 'all' }, guildId, permissions);
    command.options.getString = () => assert.fail('Unauthorized option access');
    command.options.getBoolean = () => assert.fail('Unauthorized option access');
    await execute(command, config, servers);
    assert.equal(events.length, 1);
    assert.equal(events[0].name, 'reply');
    assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
    assert.deepEqual(events[0].payload.allowedMentions, { parse: [] });
    assert.deepEqual(servers.getPreferences(SERVER), {});
  });
}

test('settings with no options displays effective defaults without writing or opting in', async () => {
  const servers = new ServerSettings(file(), async () => assert.fail('Read-only command wrote settings'));
  const { command, events } = interaction();
  await execute(command, config, servers);
  assert.equal(events[0].name, 'defer');
  assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(events[1].payload.content, /Current server preferences/);
  assert.match(events[1].payload.content, /Disabled in this channel/);
  assert.match(events[1].payload.content, /Mode: Replace/);
  assert.match(events[1].payload.content, /Instagram: On/);
  assert.match(events[1].payload.content, /Erome is unavailable on this bot/);
  assert.equal(servers.get(SERVER), undefined);
  assert.deepEqual(servers.getPreferences(SERVER), {});
});

test('settings saves per-server preferences without enabling an unconfigured or disabled server', async () => {
  const path = file();
  const servers = new ServerSettings(path);
  const { command, events } = interaction({ mode: 'reply', instagram: false, translate_tweets: false }, SERVER, PermissionFlagsBits.Administrator);
  await execute(command, config, servers);
  assert.equal(servers.get(SERVER), undefined);
  assert.equal(new ServerSettings(path).get(SERVER), undefined);
  assert.deepEqual(servers.getPreferences(SERVER), { mode: 'reply', platforms: { instagram: false }, translateTweets: false });
  assert.match(events[1].payload.content, /Enablement and channel scope are unchanged/);
  assert.match(events[1].payload.content, /Mode: Reply/);
  assert.match(events[1].payload.content, /Instagram: Off/);
  await servers.set(SERVER, false);
  await execute(interaction({ tiktok: false }).command, config, servers);
  assert.equal(new ServerSettings(path).get(SERVER), false);
  assert.deepEqual(new ServerSettings(path).getPreferences(SERVER).platforms, { instagram: false, tiktok: false });
});

test('settings reports operator-disabled features as off even if the server requests them', async () => {
  const servers = new ServerSettings(file());
  const { command, events } = interaction({ x: true, tiktok: true, translate_tweets: true });
  await execute(command, { ...config, rewritePlatforms: ['instagram'], translateTweets: false }, servers);
  const content = events[1].payload.content;
  assert.match(content, /X: Off \(disabled by the bot operator\)/);
  assert.match(content, /TikTok: Off \(disabled by the bot operator\)/);
  assert.match(content, /English tweet translation: Off \(disabled by the bot operator\)/);
  assert.equal(servers.getPreferences(SERVER).platforms?.x, true);
  assert.equal(servers.get(SERVER), undefined);
});

for (const platform of REWRITE_PLATFORMS) {
  test(`settings persists the ${platform} option without changing enablement`, async () => {
    const path = file();
    const servers = new ServerSettings(path);
    await execute(interaction({ [platform]: false }).command, config, servers);
    assert.equal(new ServerSettings(path).getPreferences(SERVER).platforms?.[platform], false);
    assert.equal(new ServerSettings(path).get(SERVER), undefined);
  });
}

test('effective translation is off when X link fixing is disabled', async () => {
  const servers = new ServerSettings(file());
  const { command, events } = interaction({ x: false, translate_tweets: true });
  await execute(command, config, servers);
  assert.match(events[1].payload.content, /English tweet translation: Off \(X link fixing is disabled\)/);
  assert.equal(servers.getPreferences(SERVER).translateTweets, true);
});

test('settings preserves operator-configured channel scope without creating a server override', async () => {
  const servers = new ServerSettings(file());
  const { command, events } = interaction({ mode: 'reply' });
  await execute(command, { ...config, channelIds: ['channel'] }, servers);
  assert.equal(servers.get(SERVER), undefined);
  assert.match(events[1].payload.content, /Enabled in this channel by the bot operator/);
});

test('settings acknowledges a change only after persistence completes', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const servers = new ServerSettings(file(), async () => { await gate; });
  const { command, events } = interaction({ mode: 'reply' });
  const pending = execute(command, config, servers);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
  assert.deepEqual(servers.getPreferences(SERVER), {});
  release();
  await pending;
  assert.match(events[1].payload.content, /Server preferences saved/);
  assert.deepEqual(events[1].payload.allowedMentions, { parse: [] });
});

test('settings reports failed persistence and retains previous preferences', async () => {
  let fail = false;
  const servers = new ServerSettings(file(), async () => { if (fail) throw new Error('Disk full'); });
  await servers.set(SERVER, false);
  await servers.update(SERVER, { mode: 'replace' });
  fail = true;
  const { command, events } = interaction({ mode: 'reply' });
  await assert.rejects(execute(command, config, servers), /Disk full/);
  assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(events[1].payload.content, /previous configuration is unchanged/);
  assert.equal(servers.get(SERVER), false);
  assert.deepEqual(servers.getPreferences(SERVER), { mode: 'replace' });
});

test('help describes reply mode and effective preferences without promising a preview', async () => {
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { mode: 'reply', platforms: { instagram: false }, translateTweets: false });
  await servers.set(SERVER, true);
  const { command, events } = interaction();
  await help(command, config, servers);
  const content = events[0].payload.content;
  assert.match(content, /reply.*keeping your original message/);
  assert.match(content, /Supported platforms: TikTok, X/);
  assert.match(content, /X translation is currently disabled/);
  assert.match(content, /Instagram posts show their media without the caption/);
  assert.match(content, /checks for a useful preview/);
  assert.doesNotMatch(content, /working preview/);
  assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
});

for (const display of ['preview', 'counts', 'counts-and-comment']) {
  test(`settings persists YouTube ${display} without enabling the server or overriding operator availability`, async () => {
    const path = file();
    const servers = new ServerSettings(path);
    const { command, events } = interaction({ youtube_display: display });
    await execute(command, config, servers);
    assert.equal(new ServerSettings(path).getPreferences(SERVER).youtubeDisplay, display);
    assert.equal(servers.get(SERVER), undefined);
    assert.match(events[1].payload.content, /YouTube is currently off/);
    assert.match(events[1].payload.content, /YouTube: Off \(disabled by the bot operator\)/);
  });
}

test('settings reports selected channel exclusion instead of server-wide enablement', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  await servers.update(SERVER, { channelIds: [] });
  const { command, events } = interaction();
  await execute(command, config, servers);
  assert.match(events[1].payload.content, /Disabled in this channel by the selected channel restriction/);
  assert.equal(servers.get(SERVER), true);
});

test('a saved retired Instagram choice is ignored and the next save drops it without changing other choices', async () => {
  const path = file();
  const previous = { channelIds: ['222222222222222222'], translateTweets: false, youtubeDisplay: 'counts' as const,
    mode: 'reply' as const, platforms: { tiktok: false } };
  writeFileSync(path, JSON.stringify({ [SERVER]: { ...previous, enabled: true, translateInstagram: true, instagramPresentation: 'compact' } }));
  const servers = new ServerSettings(path);
  assert.deepEqual(servers.getPreferences(SERVER), previous);
  const { command, events } = interaction({ translate_tweets: true });
  await execute(command, { ...config, translateTweets: true }, servers);
  const restarted = new ServerSettings(path);
  assert.equal(restarted.get(SERVER), true);
  assert.deepEqual(restarted.getPreferences(SERVER), { ...previous, translateTweets: true });
  assert.doesNotMatch(readFileSync(path, 'utf8'), /translateInstagram|instagramPresentation/);
  assert.match(events[1].payload.content, /YouTube display: Counts only/);
});

test('Erome channel policy stays age-restricted even when legacy eromeChannels:all is stored', async () => {
  const eromeConfig: Config = { ...config, rewritePlatforms: [...config.rewritePlatforms, 'erome'] };
  assert.equal(effectivePreferences(eromeConfig, {}).eromeChannels, 'age-restricted');
  assert.equal(effectivePreferences(eromeConfig, { eromeChannels: 'all' }).eromeChannels, 'age-restricted');
  for (const enabled of [undefined, false, true]) {
    const path = file(), servers = new ServerSettings(path);
    if (enabled !== undefined) await servers.set(SERVER, enabled);
    await servers.update(SERVER, { channelIds: [], platforms: { erome: false }, eromeChannels: 'all' });
    const restored = new ServerSettings(path);
    assert.equal(restored.get(SERVER), enabled);
    assert.deepEqual(restored.getPreferences(SERVER), { channelIds: [], platforms: { erome: false }, eromeChannels: 'all' });
    const { command, events } = interaction({ erome_channels: 'all' });
    await execute(command, eromeConfig, restored);
    assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
    assert.match(events[1].payload.content, /Current server preferences/);
    assert.match(events[1].payload.content, /Erome channels: Age-restricted channels only\./);
    assert.doesNotMatch(events[1].payload.content, /All enabled channels|erome_channels/);
    assert.match(events[1].payload.content, /Erome: Off\./);
    assert.deepEqual(events[1].payload.allowedMentions, { parse: [] });
    const updated = interaction({ mode: 'reply' });
    await execute(updated.command, eromeConfig, restored);
    assert.equal(new ServerSettings(path).get(SERVER), enabled);
    assert.equal(new ServerSettings(path).getPreferences(SERVER).mode, 'reply');
    assert.equal(new ServerSettings(path).getPreferences(SERVER).eromeChannels, 'all');
    assert.match(updated.events[1].payload.content, /Erome channels: Age-restricted channels only\./);
  }
});

test('settings and help apply operator Erome restrictions per server without advertising an admin override', async () => {
  const other = '222222222222222222';
  const restricted: Config = { ...config, rewritePlatforms: [...config.rewritePlatforms, 'erome'], eromeGuildIds: [other] };
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { platforms: { erome: true }, eromeChannels: 'all' });
  const attempt = interaction({ erome: true, erome_channels: 'age-restricted', mode: 'reply' });
  await execute(attempt.command, restricted, servers);
  assert.deepEqual(servers.getPreferences(SERVER), { mode: 'reply', platforms: { erome: true }, eromeChannels: 'all' });
  assert.match(attempt.events[1].payload.content, /Erome: Off \(disabled by the bot operator\)/);
  assert.match(attempt.events[1].payload.content, /self-host/);
  assert.doesNotMatch(attempt.events[1].payload.content, /Erome channels:/);
  for (const guildId of [SERVER, null]) {
    const f = interaction({}, guildId); await help(f.command, restricted, servers);
    const content = f.events[0].payload.content;
    assert.doesNotMatch(content, /Supported platforms:[^\n]*Erome|erome_channels|Automatic Erome/);
    if (guildId) assert.match(content, /self-host/);
    else assert.doesNotMatch(content, /Erome|\/settings/);
    assert(content.length <= 2000);
  }
  assert.equal(effectivePreferences(restricted, { platforms: { erome: true } }, SERVER).platforms.includes('erome'), false);
  assert.equal(effectivePreferences(restricted, {}, other).platforms.includes('erome'), true);
});


test('replies default off, persist independently per server and fit help when enabled', async () => {
  const path = file(), servers = new ServerSettings(path);
  assert.equal(effectivePreferences(config, servers.getPreferences(SERVER)).replies, false);
  const enabled = interaction({ replies: true });
  await execute(enabled.command, config, servers);
  assert.match(enabled.events[1].payload.content, /Top comment: On \(single X, Bluesky, LinkedIn and YouTube posts\)/);
  assert.equal(new ServerSettings(path).getPreferences(SERVER).replies, true);
  assert.equal(new ServerSettings(path).getPreferences('222222222222222222').replies, undefined);
  const f = interaction(); await help(f.command, { ...config, rewritePlatforms: REWRITE_PLATFORMS }, servers);
  assert.match(f.events[0].payload.content, /Top comment: On/); assert.ok(f.events[0].payload.content.length <= 2000);
  await execute(interaction({ replies: false }).command, config, servers);
  assert.equal(new ServerSettings(path).getPreferences(SERVER).replies, false);
});

test('server help keeps recovery instructions within the Discord limit across 32 configurations', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  for (const mode of ['replace', 'reply'] as const) for (const replies of [false, true]) {
    await servers.update(SERVER, { mode, replies, eromeChannels: 'all', platforms: { erome: true } });
    for (const available of [false, true]) for (const translateTweets of [false, true]) for (const wrapped of [false, true]) {
      const f = interaction();
      await help(f.command, { ...config, rewritePlatforms: REWRITE_PLATFORMS, translateTweets,
        eromeGuildIds: available ? undefined : [], personalWrappedKey: wrapped ? 'synthetic' : undefined }, servers);
      const { content, flags } = f.events[0].payload;
      assert.equal(flags, MessageFlags.Ephemeral);
      assert.match(content, /throughout this server/);
      assert.match(content, /outdated.*reselect \/fix.*Apps → Fix with Linky/);
      assert.match(content, available ? /Automatic Erome previews/ : /Erome is unavailable/);
      assert.match(content, wrapped ? /private:true or off:true.*skip_wrapped:true/ : /Wrapped is off/);
      assert.match(content, replies ? /Top comment: On/ : /Top comment: Off/);
      assert.ok(content.length <= 2_000, JSON.stringify({ mode, replies, available, translateTweets, wrapped, length: content.length }));
    }
  }
});

test('E75 help enables the whole server and every platform within the Discord limit', async () => {
  const servers = new ServerSettings(file()); await servers.set(SERVER, true);
  await servers.update(SERVER, { replies: true, mode: 'replace', eromeChannels: 'all', platforms: { erome: true } });
  const f = interaction();
  await help(f.command, { ...config, translateTweets: true, channelIds: [], serverIds: [], rewritePlatforms: REWRITE_PLATFORMS }, servers);
  const text = f.events[0].payload.content;
  assert.match(text, /throughout this server/); assert.match(text, /Automatic Erome previews/); assert.match(text, /Non-English tweets/);
  console.log(`E75 help worst-case length: ${text.length}`);
  assert.ok(text.length <= 1990, `${text.length} characters exceeds 1990 headroom target`);
  assert.ok(text.length <= 2000);
  assert.match(text, /Top comment: On for single X, Bluesky, LinkedIn and YouTube posts/);
});


test('replies option description names every platform that shows a top comment', () => {
  assert.equal(data.toJSON().options?.find(option => option.name === 'replies')?.description,
    'Show the top comment under X, Bluesky, LinkedIn and YouTube posts (off by default).');
});

test('settings suppression guidance fits Discord for all enabled and operator-disabled platforms', async () => {
  const servers = new ServerSettings(file());
  for (const rewritePlatforms of [REWRITE_PLATFORMS, []]) {
    for (const mode of ['reply', 'replace'] as const) {
      await servers.update(SERVER, { mode, replySuppressEmbeds: true, replies: true });
      const f = interaction();
      await execute(f.command, { ...config, rewritePlatforms: [...rewritePlatforms] }, servers);
      assert(f.events.at(-1)!.payload.content.length <= 2000, f.events.at(-1)!.payload.content.length);
    }
  }
});


test('Pixiv independent switch persists across restart without activating legacy server settings', async () => {
  for (const legacy of [false, { mode: 'reply', platforms: { articles: false } }]) {
    const path = file(); writeFileSync(path, JSON.stringify({ [SERVER]: legacy }));
    const servers = new ServerSettings(path);
    const all = { ...config, rewritePlatforms: REWRITE_PLATFORMS };
    assert(effectivePreferences(all, servers.getPreferences(SERVER)).platforms.includes('pixiv'), 'same absent=true convention as other platforms');
    const f = interaction({ pixiv: false }); await execute(f.command, all, servers);
    assert.match(f.events.at(-1)!.payload.content, /Pixiv: Off/);
    const reloaded = new ServerSettings(path);
    assert.equal(reloaded.get(SERVER), legacy === false ? false : undefined);
    assert.equal(reloaded.getPreferences(SERVER).platforms?.pixiv, false);
    assert(!effectivePreferences(all, reloaded.getPreferences(SERVER)).platforms.includes('pixiv'));
    const on = interaction({ pixiv: true }); await execute(on.command, all, reloaded);
    assert.equal(reloaded.get(SERVER), legacy === false ? false : undefined);
    assert.equal(new ServerSettings(path).getPreferences(SERVER).platforms?.pixiv, true);
  }
  assert(data.toJSON().options!.some(option => option.name === 'pixiv'));
  assert.throws(() => new ServerSettings((() => { const path = file(); writeFileSync(path, JSON.stringify({ [SERVER]: { platforms: { pixiv: 'true' } } })); return path; })()));
});
