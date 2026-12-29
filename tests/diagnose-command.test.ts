import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApplicationIntegrationType, GuildMFALevel, InteractionContextType, MessageFlags, PermissionFlagsBits, PermissionsBitField,
  type ChatInputCommandInteraction } from 'discord.js';
import type { Config } from '../src/config';
import { ServerSettings } from '../src/services/ServerSettings';
import { data, execute } from '../src/commands/diagnose';
import { commandInteraction, sendableChannel, type InteractionEvent } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-diagnose-'));
after(() => rmSync(directory, { recursive: true, force: true }));
const SERVER = '111111111111111111', CHANNEL = '222222222222222222';
let nextFile = 0;
const file = () => join(directory, `${nextFile++}.json`);
const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['instagram', 'x', 'youtube'],
  translateTweets: true, settingsPath: '', youtubeApiKey: 'test' };
const plain = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory |
  PermissionFlagsBits.EmbedLinks | PermissionFlagsBits.SendMessages;

test('diagnose identifies operator-blocked Erome without querying providers or suggesting a server override', async () => {
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { eromeChannels: 'all', platforms: { erome: true } });
  const f = interaction('https://www.erome.com/a/Synthetic01');
  await execute(f.command, { ...config, rewritePlatforms: ['instagram', 'erome'], eromeGuildIds: [] }, servers,
    async () => assert.fail('Blocked Erome must not query its provider'));
  const content = f.events.at(-1)!.payload.content;
  assert.match(content, /Platforms: Instagram\./);
  assert.match(content, /unavailable from the bot operator/);
  assert.match(content, /self-host/);
  assert.doesNotMatch(content, /erome_channels|Erome channels:|server admin permits Erome/);
});

function interaction(link: string | null = null, permissions = plain | PermissionFlagsBits.ManageMessages) {
  const events: InteractionEvent[] = [];
  const input = commandInteraction(events, {
    guildId: SERVER as string | null, channelId: CHANNEL,
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.ManageGuild),
    guild: { mfaLevel: GuildMFALevel.None, members: { me: { id: 'bot' } } },
    channel: sendableChannel({ parentId: null as string | null, nsfw: false, parent: null as { nsfw: boolean } | null,
      permissionsFor: () => new PermissionsBitField(permissions),
      send: async () => assert.fail('Diagnostics must not send a channel message') }),
    options: { getString: () => link },
  });
  return { input, events, command: input as unknown as ChatInputCommandInteraction };
}

test('diagnose is an optional-link guild command limited to Manage Server', () => {
  const command = data.toJSON();
  assert.deepEqual(command.contexts, [InteractionContextType.Guild]);
  assert.deepEqual(command.integration_types, [ApplicationIntegrationType.GuildInstall]);
  assert.equal(command.default_member_permissions, PermissionFlagsBits.ManageGuild.toString());
  assert.equal(command.options?.[0].name, 'link');
  assert.equal(command.options?.[0].required ?? false, false);
});

test('Mastodon diagnostics name the two instances, public-only eligibility and Articles control without fetching', async () => {
  const servers = new ServerSettings(file());
  for (const host of ['mastodon.social', 'hachyderm.io']) {
    for (const path of ['/@Mastodon/117746010667745733', '/users/Mastodon/statuses/117746010667745733', '/@Mastodon']) {
      const f = interaction(`https://${host}${path}`);
      await execute(f.command, { ...config, rewritePlatforms: ['articles'] }, servers, async () => assert.fail('No diagnostic lookup'));
      const content = f.events.at(-1)!.payload.content;
      assert.match(content, path === '/@Mastodon' ? /not a supported status URL; no article fallback/ : /recognized Mastodon status/);
      assert.match(content, /mastodon.social and hachyderm.io under the Articles setting/);
      assert.match(content, /local public status with sensitive:false and no content warning/);
      assert.match(content, /Unlisted, private, direct, sensitive, warned, boosted, remote, deleted or unverified/);
      assert.match(content, /No post was fetched/);
      assert.deepEqual(f.events.at(-1)!.payload.allowedMentions, { parse: [] });
    }
  }
  await servers.update(SERVER, { platforms: { articles: false } });
  const disabled = interaction('https://mastodon.social/@Mastodon/1');
  await execute(disabled.command, { ...config, rewritePlatforms: ['articles'] }, servers);
  assert.match(disabled.events.at(-1)!.payload.content, /disabled in this server/);
  const unknown = interaction('https://unknown.instance/@a/1');
  await execute(unknown.command, { ...config, rewritePlatforms: ['articles'] }, new ServerSettings(file()));
  assert.match(unknown.events.at(-1)!.payload.content, /public article candidate/);
});

test('Leetify diagnostics recognize a match and say when the server has no key', async () => {
  const servers = new ServerSettings(file()), link = 'https://leetify.com/app/match-details/0a1b2c3d-1111-4222-8333-444455556666/overview';
  for (const hasKey of [true, false]) {
    const f = interaction(link);
    await execute(f.command, { ...config, rewritePlatforms: ['articles'], leetifyApiKey: 'synthetic-leetify-key' }, servers, async () => assert.fail('No diagnostic lookup'), () => hasKey);
    const content = f.events.at(-1)!.payload.content;
    assert.match(content, /recognized Leetify match/);
    assert.match(content, hasKey ? /No match was fetched/ : /need operator configuration.*\/leetify.*Never send a key/);
    assert.doesNotMatch(content, /synthetic-leetify-key/);
  }
});

test('TikTok share diagnostics identify the resolver requirement without making a lookup', async () => {
  const servers = new ServerSettings(file());
  for (const link of ['https://www.tiktok.com/t/ZPLBWgdad/', 'https://vm.tiktok.com/ZPLBWgdad/']) {
    const f = interaction(link);
    await execute(f.command, { ...config, rewritePlatforms: ['tiktok'] }, servers,
      async () => assert.fail('Share diagnostics cannot query a provider'));
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    const content = f.events.at(-1)!.payload.content;
    assert.match(content, /recognized TikTok URL/);
    assert.match(content, /require a public destination/);
    assert.match(content, /No link was resolved or fetched/);
  }
});

test('diagnose rejects DMs and non-admins privately before reading options or provider status', async () => {
  for (const dm of [true, false]) {
    const servers = new ServerSettings(file(), async () => assert.fail('Read-only command wrote'));
    const f = interaction();
    if (dm) f.input.guildId = null;
    else f.input.memberPermissions = new PermissionsBitField(0n);
    f.input.options.getString = () => assert.fail('Unauthorized option read');
    await execute(f.command, config, servers, async () => assert.fail('Unauthorized diagnostic'));
    assert.equal(f.events.length, 1);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
});

test('diagnose reports disabled scope and exact missing permissions without mutating settings', async () => {
  const servers = new ServerSettings(file(), async () => assert.fail('Read-only command wrote'));
  const f = interaction(null, PermissionFlagsBits.ViewChannel);
  await execute(f.command, config, servers);
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  const content = f.events[1].payload.content;
  assert.match(content, /Disabled in this channel/);
  assert.match(content, /Missing channel permissions: Read Message History, Embed Links, Send Messages, Manage Messages/);
  assert.match(content, /Attach Files is also needed when copying attachments/);
  assert.equal(servers.get(SERVER), undefined);
  assert.deepEqual(servers.getPreferences(SERVER), {});
});

test('diagnose flags moderator two-factor requirements only for elevated MFA in replace mode', async () => {
  for (const mode of ['replace', 'reply'] as const) for (const mfaLevel of [GuildMFALevel.None, GuildMFALevel.Elevated]) {
    const servers = new ServerSettings(file()), f = interaction();
    await servers.update(SERVER, { mode });
    f.input.guild.mfaLevel = mfaLevel;
    await execute(f.command, config, servers);
    const content = f.events[1].payload.content;
    if (mode === 'replace' && mfaLevel === GuildMFALevel.Elevated) {
      assert.match(content, /This server requires two-factor authentication for moderation/);
      assert.match(content, /error 60003/);
      assert.match(content, /bot owner account has 2FA enabled/);
      assert.match(content, /Linky keeps originals and posts its preview alongside/);
      assert.match(content, /Enable 2FA on the bot owner account or use \/settings mode:reply\./);
    } else assert.doesNotMatch(content, /two-factor|60003|2FA/);
  }
});

test('reply diagnostics do not require Manage Messages or source attachment copying', async () => {
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { mode: 'reply' });
  await servers.set(SERVER, true);
  const f = interaction(null, plain);
  await execute(f.command, config, servers);
  const content = f.events[1].payload.content;
  assert.match(content, /Required permissions for a plain link are present/);
  assert.doesNotMatch(content, /Missing channel permissions:.*Manage Messages/);
  assert.match(content, /Manage Messages in this channel: missing; Reply still posts/);
  assert.match(content, /Original attachments stay on the source/);
});

test('thread diagnostics match selected parent scope and require thread sending', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  await servers.update(SERVER, { channelIds: [CHANNEL] });
  const f = interaction();
  f.input.channelId = '333333333333333333';
  f.input.channel.isThread = () => true;
  f.input.channel.parentId = CHANNEL;
  await execute(f.command, config, servers);
  assert.match(f.events[1].payload.content, /Enabled in this channel/);
  assert.match(f.events[1].payload.content, /Missing channel permissions: Send Messages in Threads/);
});

test('unsupported and disabled links do not call the provider observation hook', async () => {
  const servers = new ServerSettings(file());
  for (const link of ['https://example.test/post', 'hello https://x.com/u/status/123']) {
    const f = interaction(link);
    await execute(f.command, config, servers, async () => assert.fail('Unsupported lookup'));
    assert.match(f.events[1].payload.content, /Link format: unsupported/);
  }
  const unrelated = interaction('https://x.com.evil/status/123');
  await execute(unrelated.command, config, servers, async () => assert.fail('Unrelated host reached social provider'));
  assert.match(unrelated.events[1].payload.content, /public article candidate; metadata has not been fetched/);
  assert.match(unrelated.events[1].payload.content, /unavailable from the bot operator/);
  await servers.update(SERVER, { platforms: { x: false } });
  const f = interaction('https://x.com/u/status/123');
  await execute(f.command, config, servers, async () => assert.fail('Disabled lookup'));
  assert.match(f.events[1].payload.content, /disabled in this server/);
});

test('provider observations are bounded, escaped and explicitly do not guarantee previews', async () => {
  const servers = new ServerSettings(file(), async () => assert.fail('Read-only command wrote'));
  const f = interaction('https://x.com/u/status/123');
  await execute(f.command, config, servers, async link => {
    assert.equal(link, 'https://x.com/u/status/123');
    return '@everyone **timeout**\n' + 'x'.repeat(3000);
  });
  const content = f.events[1].payload.content;
  assert.match(content, /Provider observation:/);
  assert.doesNotMatch(content, /@everyone/);
  assert.ok(content.length < 2000);
  assert.match(content, /No message was posted or removed/);
  assert.deepEqual(f.events[1].payload.allowedMentions, { parse: [] });
});

test('preview-only YouTube and provider failures remain private read-only diagnostics', async () => {
  const servers = new ServerSettings(file());
  await servers.update(SERVER, { youtubeDisplay: 'preview' });
  const youtube = interaction('https://youtu.be/dQw4w9WgXcQ');
  await execute(youtube.command, config, servers, async () => assert.fail('Preview-only lookup'));
  assert.match(youtube.events[1].payload.content, /without fetching counts or comments/);
  const failed = interaction('https://x.com/u/status/123');
  await execute(failed.command, config, servers, async () => { throw new Error('unavailable'); });
  assert.match(failed.events[1].payload.content, /Provider status is unavailable/);
  assert.equal(servers.get(SERVER), undefined);
});

test('Erome diagnostics require age-restricted channels in ordinary channels even with legacy eromeChannels:all', async () => {
  for (const eromeChannels of [undefined, 'all', 'age-restricted'] as const) {
    const servers = new ServerSettings(file());
    await servers.set(SERVER, true);
    if (eromeChannels) await servers.update(SERVER, { eromeChannels });
    const f = interaction('https://www.erome.com/a/Synthetic01', plain | PermissionFlagsBits.AttachFiles);
    await execute(f.command, { ...config, rewritePlatforms: ['erome'] }, servers,
      async () => assert.fail('Erome diagnostics must not fetch media or provider observations'));
    const content = f.events[1].payload.content;
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    assert.deepEqual(f.events[1].payload.allowedMentions, { parse: [] });
    assert.match(content, /recognized Erome URL/);
    assert.match(content, /Enabled in this channel/);
    assert.match(content, /Erome channels: Age-restricted channels only\./);
    assert.match(content, /Erome previews require an age-restricted server channel or a thread in one\. No media was fetched\./);
    assert.doesNotMatch(content, /erome_channels|All enabled channels|server admin permits Erome/i);
    assert.match(content, /No message was posted or removed/);
    assert(content.length <= 2000);
  }
});

test('Erome diagnostics recognize an age-restricted parent and report missing attachment permission', async () => {
  const servers = new ServerSettings(file()), f = interaction('https://www.erome.com/a/Synthetic01');
  f.input.channel.isThread = () => true;
  f.input.channel.parent = { nsfw: true };
  await execute(f.command, { ...config, rewritePlatforms: ['erome'] }, servers, async () => assert.fail('No provider request'));
  assert.match(f.events[1].payload.content, /This channel meets the age restriction for Erome\./);
  assert.match(f.events[1].payload.content, /Missing Erome permission: Attach Files/);
});

test('legacy eromeChannels:all diagnostics report age-restricted only and keep server, channel and platform enablement independent', async () => {
  for (const restriction of ['server', 'channel', 'platform', 'operator']) {
    const servers = new ServerSettings(file());
    await servers.set(SERVER, restriction !== 'server');
    await servers.update(SERVER, { eromeChannels: 'all', ...(restriction === 'channel' ? { channelIds: [] } : {}),
      ...(restriction === 'platform' ? { platforms: { erome: false } } : {}) });
    const f = interaction('https://www.erome.com/a/Synthetic01');
    await execute(f.command, { ...config, rewritePlatforms: restriction === 'operator' ? [] : ['erome'] }, servers,
      async () => assert.fail('Erome diagnostics must not contact providers'));
    const content = f.events[1].payload.content;
    assert.match(content, restriction === 'operator' ? /Erome is unavailable on this bot/ : /Erome channels: Age-restricted channels only\./);
    assert.doesNotMatch(content, /All enabled channels|erome_channels|server admin permits Erome/i);
    if (restriction === 'server') assert.match(content, /Disabled throughout this server/);
    if (restriction === 'channel') assert.match(content, /Disabled in this channel by the selected channel restriction/);
    if (restriction === 'platform') assert.match(content, /platform is disabled in this server/);
    if (restriction === 'operator') assert.match(content, /platform is unavailable from the bot operator/);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
});

test('mobile redirect shares and direct Reddit aliases are recognized locally without provider requests', async () => {
  const servers = new ServerSettings(file());
  for (const [link, platform] of [
    ['https://www.instagram.com/share/ABCDefghi/', 'Instagram'],
    ['https://www.reddit.com/r/example/s/ABCDefghij', 'Reddit'],
    ['https://redd.it/90bu6w', 'Reddit'],
    ['https://m.reddit.com/r/example/comments/90bu6w/title/', 'Reddit'],
    ['https://www.facebook.com/share/r/1DTK3shLVM/', 'Facebook'],
  ]) {
    const f = interaction(link);
    await execute(f.command, { ...config, rewritePlatforms: ['instagram', 'reddit', 'facebook'] }, servers,
      async () => assert.fail('shape-only diagnostics must not request a provider'));
    assert.match(f.events[1].payload.content, new RegExp(`recognized ${platform} URL`));
    assert.match(f.events[1].payload.content, /No link was resolved or fetched/);
  }
  for (const link of ['<https://redd.it/90bu6w>',
    'https://www.instagram.com@evil.test/share/ABCDefghi/', 'https://redd.it:443/90bu6w']) {
    const f = interaction(link);
    await execute(f.command, { ...config, rewritePlatforms: ['instagram', 'reddit'] }, servers,
      async () => assert.fail('hostile or hidden shape reached provider'));
    assert.match(f.events[1].payload.content, /Link format: unsupported/);
  }
  const unrelated = interaction('https://reddit.com.evil/r/example/s/ABCDefghij');
  await execute(unrelated.command, { ...config, rewritePlatforms: ['instagram', 'reddit'] }, servers,
    async () => assert.fail('Unrelated host reached a mobile share provider'));
  assert.match(unrelated.events[1].payload.content, /public article candidate; metadata has not been fetched/);
  assert.match(unrelated.events[1].payload.content, /unavailable from the bot operator/);
});

test('community diagnostics explain public cards even without API credentials or video statistics', async () => {
  const servers = new ServerSettings(file()); await servers.update(SERVER, { youtubeDisplay: 'preview' });
  const f = interaction('https://www.youtube.com/post/UgkxCommunityPublicPost123456789');
  await execute(f.command, { ...config, youtubeApiKey: undefined }, servers, async () => assert.fail('No community fetch'));
  assert.match(f.events[1].payload.content, /recognized YouTube URL/);
  assert.match(f.events[1].payload.content, /Counts and comments apply only to videos/);
  assert.match(f.events[1].payload.content, /separate messages/);
  assert.match(f.events[1].payload.content, /guidance without Retry/);
  assert.match(f.events[1].payload.content, /No post was fetched/);
});


test('diagnose asks for no thread permission with the top comment on', async () => {
  const servers = new ServerSettings(file()); await servers.update(SERVER, { replies: true });
  const f = interaction(); await execute(f.command, config, servers);
  assert.doesNotMatch(f.events.at(-1)!.payload.content, /Thread/);
});


test('diagnose shows only the invoking user role exclusion and configured count, including unknown membership', async () => {
  for (const state of ['excluded', 'allowed', 'unknown', 'unconfigured']) {
    const servers = new ServerSettings(file());
    if (state !== 'unconfigured') await servers.update(SERVER, { excludedRoleIds: [CHANNEL] });
    const f = interaction();
    const member = { id: f.input.user.id, guild: { id: SERVER }, partial: false,
      roles: { cache: new Map(state === 'excluded' ? [[CHANNEL, { name: 'PRIVATE_ROLE_NAME' }]] : []) } };
    Object.assign(f.input.guild, { id: SERVER, members: { me: { id: 'bot' }, fetch: async () => {
      if (state === 'unconfigured') assert.fail('Empty exclusions fetched a member');
      if (state === 'unknown') throw new Error('unavailable');
      return member;
    } } });
    await execute(f.command, config, servers);
    const content = f.events.at(-1)!.payload.content;
    assert.match(content, state === 'unconfigured' ? /Role exclusions: none configured/ : /Role exclusions: 1 configured in this server/);
    assert.match(content, state === 'excluded' ? /Your automatic previews: excluded by a configured role/ : state === 'unknown'
      ? /role membership could not be verified/ : /Your automatic previews: not excluded by a configured role/);
    assert.doesNotMatch(content, /PRIVATE_ROLE_NAME|<@&/);
    assert.deepEqual(f.events.at(-1)!.payload.allowedMentions, { parse: [] });
  }
});

test('diagnose reports effective Reply suppression and Manage Messages independently of ordinary Reply readiness', async () => {
  const servers = new ServerSettings(file());
  await servers.set(SERVER, true);
  await servers.update(SERVER, { mode: 'reply', replySuppressEmbeds: true });
  for (const allowed of [true, false]) {
    const f = interaction(null, plain | (allowed ? PermissionFlagsBits.ManageMessages : 0n));
    await execute(f.command, config, servers);
    const content = f.events.at(-1)!.payload.content;
    assert.match(content, /Hide native previews in Reply: On for eligible single-link messages/);
    assert.match(content, allowed ? /Manage Messages in this channel: present/ : /Manage Messages in this channel: missing; Reply still posts/);
    assert.match(content, /Required permissions for a plain link are present/);
  }
  await servers.set(SERVER, false);
  const disabled = interaction(); await execute(disabled.command, config, servers);
  assert.match(disabled.events.at(-1)!.payload.content, /Hide native previews in Reply: Off/);
  await servers.update(SERVER, { mode: 'replace' });
  const replace = interaction(); await execute(replace.command, config, servers);
  assert.match(replace.events.at(-1)!.payload.content, /Off \(saved on; requires Reply mode\)/);
});


test('Pixiv diagnose distinguishes disabled unsupported and recent eligibility outcomes without probing media', async () => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { source, metadata, pages } = await import('./fixtures/pixiv');
  const servers = new ServerSettings(file());
  for (const scenario of ['disabled', 'operator', 'profile', 'unfetched', 'complete', 'partial', 'restricted', 'unknown', 'ugoira', 'unavailable', 'failed']) {
    const count = scenario === 'partial' ? 12 : 3;
    let requests = 0, observations = 0;
    const lookup = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async options => {
      requests++;
      if (scenario === 'unavailable') return new Response(null, { status: 404 });
      if (scenario === 'failed') throw Error('failed');
      return new Response(JSON.stringify(options.path?.endsWith('/pages') ? pages(count) : metadata({ pageCount: count,
        ...(scenario === 'restricted' ? { xRestrict: 1 } : scenario === 'unknown' ? { xRestrict: undefined } : scenario === 'ugoira' ? { illustType: 2 } : {}),
      })), { headers: { 'content-type': 'application/json' } });
    } });
    if (!['disabled', 'operator', 'profile', 'unfetched'].includes(scenario)) await lookup(source);
    const before = requests;
    await servers.update(SERVER, { platforms: { pixiv: scenario !== 'disabled' } });
    const f = interaction(scenario === 'profile' ? 'https://www.pixiv.net/users/1' : source);
    await execute(f.command, { ...config, rewritePlatforms: scenario === 'operator' ? ['articles'] : ['articles', 'pixiv'] }, servers,
      async raw => { observations++; return lookup.describe(raw); });
    assert.equal(requests, before, 'diagnostic must read memory only');
    assert.equal(observations, ['disabled', 'operator', 'profile'].includes(scenario) ? 0 : 1);
    const text = f.events.at(-1)!.payload.content;
    const expected: Record<string, RegExp> = { disabled: /disabled in this server/, operator: /unavailable from the bot operator/,
      profile: /Unsupported Pixiv URL/, unfetched: /has not been fetched/, complete: /complete ordered gallery/, partial: /Partial gallery/,
      restricted: /Restricted or unverified/, unknown: /Restricted or unverified/, ugoira: /Unsupported artwork type/,
      unavailable: /Unavailable, deleted/, failed: /failed/ };
    assert.match(text, expected[scenario]);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
});
