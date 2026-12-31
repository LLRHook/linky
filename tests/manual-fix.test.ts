import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ApplicationCommandType, ApplicationIntegrationType, AttachmentBuilder, Client, Collection, ComponentType, DiscordAPIError, InteractionContextType, MessageFlags,
  PermissionFlagsBits, PermissionsBitField, type ButtonInteraction, type ChatInputCommandInteraction,
  type APIEmbed, type Message, type MessageContextMenuCommandInteraction } from 'discord.js';
import type { Config } from '../src/config';
import { data, contextData, execute, manualLinks, removeManual } from '../src/commands/fix';
import { inspectPreviews, type ExpectedPreview, type PreviewResult } from '../src/services/PreviewRecovery';
import { PreviewWatcher } from '../src/services/PreviewWatcher';
import type { DeliveryOutcome } from '../src/services/DeliveryContext';
import { DeliveryDiagnostics } from '../src/services/DeliveryDiagnostics';
import { createMobileShareLinkNormalizer } from '../src/services/MobileShareLinks';
import type { ServerPreferences } from '../src/services/ServerSettings';
import { createInstagramLookup, type InstagramPost } from '../src/services/InstagramPost';
import { fetchTweetStatus, type TweetTranslation } from '../src/services/TweetTranslation';
import { parseYouTubeCommunityUrl, type YouTubeCommunityPost } from '../src/services/YouTubeCommunity';
import { createArticleLookup, type ArticlePreview } from '../src/services/ArticlePreview';
import { myAnimeListHtml, myAnimeListImage, myAnimeListTitle, myAnimeListUrl } from './fixtures/myanimelist';
import { kitpPdf, pdfResponse, pdfTitle, pdfUrl } from './fixtures/pdf';
import { bingNewsFeed, telegraphBlocked, telegraphHeadline, telegraphUrl, telegraphUrlTitle } from './fixtures/telegraph';
import { buttonInteraction, commandInteraction, diagnosticsStub, loadedComponents, type InteractionEvent } from './support/discord';
import { capturedErrorSource, xProviderError } from './fixtures/provider-error';

const BOT = '1491240385031311470', REQUESTER = '111111111111111111', OTHER = '222222222222222222';
const UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['instagram', 'tiktok', 'x'],
  translateTweets: false, settingsPath: 'unused' };

test('manual captured error cards end both waits early, remain unconfirmed and preserve the source', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new Client({ intents: [] });
  Object.defineProperty(client, 'user', { value: { id: BOT } });
  const watcher = new PreviewWatcher(client);
  t.after(() => watcher.close());
  for (const context of [false, true]) {
    const f = command(capturedErrorSource, context), outcomes: DeliveryOutcome[] = [];
    f.state.render = () => [];
    Object.assign(f.response, { channelId: f.input.channelId, author: { id: BOT }, fetch: async () => {
      assert.fail('Recognised card must end the wait without REST');
    } });
    let waits = 0;
    await execute(f.interaction, config, { diagnostics: diagnosticsStub({ outcomes }), armPreview: (channel, expected, options) => {
      const watch = watcher.arm(channel, expected, options);
      return { close: () => watch.close(), verify: message => {
        const pending = watch.verify(message);
        t.mock.timers.tick(250); waits++;
        client.emit('raw', { t: 'MESSAGE_UPDATE', d: { id: message.id, channel_id: channel, embeds: [xProviderError(expected[0].url)] } } as never);
        return pending;
      } };
    } });
    assert.equal(waits, 2);
    assert.deepEqual(outcomes, ['metadata-unconfirmed']);
    assert.match(f.response.content, /useful preview could not be confirmed/i);
  }
});

test('manual fallback waits through a stale primary REST card and confirms provider two at 3 s', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new Client({ intents: [] });
  Object.defineProperty(client, 'user', { value: { id: BOT } });
  const watcher = new PreviewWatcher(client);
  t.after(() => watcher.close());
  for (const context of [false, true]) {
    const source = 'https://x.com/public/status/123';
    const primaryError = xProviderError(source.replace('x.com', 'fixupx.com'));
    const alternate = source.replace('x.com', 'vxtwitter.com');
    const f = command(source, context), outcomes: DeliveryOutcome[] = [];
    f.state.render = body => body.includes('vxtwitter.com') ? [primaryError] : [];
    Object.assign(f.response, { channelId: f.input.channelId, author: { id: BOT }, fetch: async () => {
      assert.fail('The useful fallback Gateway update arrives before reconciliation');
    } });
    let attempts = 0;
    await execute(f.interaction, config, { diagnostics: diagnosticsStub({ outcomes }), armPreview: (channel, expected, options) => {
      const watch = watcher.arm(channel, expected, options);
      return { close: () => watch.close(), verify: message => {
        const round = ++attempts;
        if (round === 2) assert.deepEqual(message.embeds.map(embed => embed.toJSON()), [primaryError], 'PATCH response still has prior card');
        const pending = watch.verify(message);
        t.mock.timers.tick(round === 1 ? 250 : 3_000);
        const card: APIEmbed = round === 1 ? primaryError : { url: alternate, title: 'Public post', description: 'Useful content' };
        Object.assign(message, { embeds: [{ toJSON: () => card }] });
        client.emit('raw', { t: 'MESSAGE_UPDATE', d: { id: message.id, channel_id: channel, embeds: [card] } } as never);
        return pending;
      } };
    } });
    assert.equal(attempts, 2);
    assert.deepEqual(outcomes, ['confirmed']);
    assert.match(f.response.content, /vxtwitter\.com/);
  }
});

function command(content = 'https://twitter.com/jack/status/20?s=46', context = false) {
  const events: InteractionEvent[] = [];
  const state = {
    render: (body: string, _edit: number, embeds?: APIEmbed[]): APIEmbed[] => embeds?.length ? embeds : (body.match(/https:\/\/\S+/g) ?? []).map(url => ({
      // A provider gallery card (g.) shows media without the post text.
      url, title: 'A public post', ...(new URL(url).hostname.startsWith('g.') ? {} : { description: 'The requested post.' }),
      video: { url: 'https://media.example/video.mp4' },
    })),
  };
  let edits = 0;
  const response = {
    id: '333333333333333333', content: '', components: [] as any[], embeds: [] as { toJSON(): APIEmbed }[],
    fetch: async () => response,
  };
  const input = commandInteraction(events, {
    isChatInputCommand: () => !context,
    guildId: 'guild' as string | null, channelId: 'channel', user: { id: REQUESTER },
    channel: { isThread: (): boolean => false, messages: { fetch: () => assert.fail('Explicit fixing must not fetch chat history') } },
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages),
    appPermissions: new PermissionsBitField(PermissionFlagsBits.AttachFiles), attachmentSizeLimit: 20 * 1024 * 1024,
    options: { getString: (name: string, required: boolean) => { assert.equal(name, 'link'); assert.equal(required, true); return content; } },
    targetMessage: { content, editedTimestamp: null as number | null, author: { id: OTHER }, delete: () => assert.fail('Manual fixing must preserve its source'),
      edit: () => assert.fail('Manual fixing must not edit its source') },
    editReply: async (payload: any) => {
      events.push({ name: 'edit', payload });
      if (typeof payload.content === 'string') response.content = payload.content;
      if (payload.components) response.components = payload.components;
      response.embeds = state.render(response.content, ++edits, payload.embeds).map(embed => ({ toJSON: () => embed }));
      return response as unknown as Message;
    },
    // The interaction webhook reads the same reply; tests that make the reply unreadable replace response.fetch.
    fetchReply: () => response.fetch(),
  });
  return { input, events, state, response, interaction: input as unknown as ChatInputCommandInteraction | MessageContextMenuCommandInteraction };
}

test('source-sensitive manual X requests return only quiet original links in servers and DMs for both commands', async () => {
  for (const context of [false, true]) for (const guild of [false, true]) for (const translateTweets of [false, true]) {
    const f = command('https://x.com/public/status/20 https://vm.tiktok.com/abc', context);
    f.input.guildId = guild ? 'guild' : null;
    const unwanted: string[] = [];
    const forbid = (name: string) => async (): Promise<never> => { unwanted.push(name); throw new Error(name); };
    await execute(f.interaction, { ...config, translateTweets }, {
      lookupTweetStatus: (id, options) => fetchTweetStatus(id, options, async url => {
        assert.equal(url, `https://api.fxtwitter.com/2/status/20${translateTweets ? '?lang=en' : ''}`);
        return new Response(JSON.stringify({ code: 200, status: context
          ? { possibly_sensitive: false, quote: { possibly_sensitive: true, text: 'Synthetic sensitive quote', media: { url: 'https://untrusted.example/a' } } }
          : { possibly_sensitive: true, text: 'Synthetic sensitive caption', poll: {} } }));
      }),
      normalizeMobileLinks: forbid('no new fetch for another supplied URL'),
      lookupTweet: forbid('positive label cannot fall through to panel adapter'),
      translateTweet: forbid('positive label cannot fall through to caption adapter'),
      probeMedia: forbid('no thumbnail or media fetch'),
      verifyPreview: forbid('no native preview or alternate'),
    });
    assert.deepEqual(unwanted, []);
    const payload = f.events.filter(event => event.name === 'edit').at(-1)!.payload as any;
    assert.equal(payload.content, 'Linky withheld the preview because the post is marked sensitive by its source provider. The original is unchanged.\n<https://x.com/public/status/20>');
    assert.deepEqual(payload.allowedMentions, { parse: [], repliedUser: false });
    assert.equal(payload.flags, MessageFlags.SuppressEmbeds);
    assert.deepEqual(payload.embeds, []);
    assert.deepEqual(payload.components, []);
    assert.deepEqual(payload.attachments, []);
    assert(!JSON.stringify(payload).includes('fixupx.com'));
    assert(!JSON.stringify(payload).includes('vxtwitter.com'));
    assert(!JSON.stringify(payload).includes('vm.tiktok.com'));
  }
});

test('mobile-share deduplication checks the sensitive X post entering the final manual delivery window', async () => {
  for (const context of [false, true]) for (const guild of [false, true]) {
    const shares = ['https://vm.tiktok.com/shareA', 'https://vm.tiktok.com/shareB'];
    const canonical = 'https://www.tiktok.com/@public/video/123456789';
    const clear = 'https://x.com/public/status/1', sensitive = 'https://x.com/public/status/2';
    const f = command([...shares, clear, sensitive].join(' '), context);
    f.input.guildId = guild ? 'guild' : null;
    const checked: string[] = [], unwanted: string[] = [];
    const forbid = (name: string) => async (): Promise<never> => { unwanted.push(name); throw new Error(name); };
    let normalized = 0;
    await execute(f.interaction, config, {
      lookupTweetStatus: (id, options) => {
        checked.push(id);
        return fetchTweetStatus(id, options, async () => new Response(JSON.stringify({
          code: 200, status: { possibly_sensitive: id === '2' },
        })));
      },
      normalizeMobileLinks: async (content, platforms) => {
        normalized++;
        assert.deepEqual(checked, ['1'], 'check the initial X link before resolving shares');
        assert(platforms.includes('tiktok'));
        return { content: content.replace(shares[0], canonical).replace(shares[1], canonical), originals: new Map() };
      },
      probeMedia: forbid('no media for a sensitive final delivery'),
      verifyPreview: forbid('no publication or native fallback for a sensitive final delivery'),
    });
    assert.equal(normalized, 1);
    assert.deepEqual(checked, ['1', '2'], 'check newly admitted IDs and reuse the original snapshot');
    assert.deepEqual(unwanted, []);
    const edits = f.events.filter(event => event.name === 'edit').map(event => event.payload as any);
    assert.equal(edits.length, 1, 'withhold before any preview publication');
    assert.match(edits[0].content, /withheld the preview/);
    assert(edits[0].content.includes(`<${sensitive}>`));
    assert.equal(edits[0].flags, MessageFlags.SuppressEmbeds);
    assert.deepEqual(edits[0].allowedMentions, { parse: [], repliedUser: false });
    for (const field of ['embeds', 'components', 'attachments']) assert.deepEqual(edits[0][field], []);
    assert(!JSON.stringify(edits).includes('fixupx.com'));
  }
});

test('clear and unknown manual X requests preserve native alternate recovery for both commands', async () => {
  for (const context of [false, true]) for (const sensitivity of ['clear', 'unknown'] as const) {
    const f = command('https://x.com/public/status/20', context);
    let checks = 0;
    await execute(f.interaction, config, {
      lookupTweetStatus: async () => ({ post: null, translation: null, sensitivity }),
      verifyPreview: async (_message, expected) => {
        checks++;
        assert.equal(expected[0].sensitivity, sensitivity);
        return { ok: checks > 1, missing: checks > 1 ? [] : [...expected], videoMetadata: false };
      },
    });
    assert.equal(checks, 2);
    assert(f.response.content.includes('vxtwitter.com'));
    assert(!f.response.content.includes('verified safe'));
  }
});

function previewChecks(fixture: ReturnType<typeof command>) {
  const checks: ExpectedPreview[][] = [], observations: { expected: ExpectedPreview[]; result: PreviewResult }[] = [];
  const dependencies: NonNullable<Parameters<typeof execute>[2]> = {
    verifyPreview: async (message, expected) => {
      assert.deepEqual(message.embeds, fixture.response.embeds, 'each check inspects the interaction response');
      checks.push(expected.map(item => ({ ...item })));
      return inspectPreviews(message.embeds.map(embed => embed.toJSON()), expected);
    },
    observePreview: (expected, result) => observations.push({ expected: [...expected], result }),
  };
  return { checks, observations, dependencies };
}

test('skip_wrapped still delivers a confirmed preview and anonymous outcome without recording that request personally', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'linky-manual-choice-'));
  const personal: boolean[] = [], anonymous: DeliveryOutcome[] = [], records: string[] = [];
  const diagnostics = new DeliveryDiagnostics({ path: join(directory, 'diagnostics.json'),
    write: async (_path, data) => { records.push(data); },
    beginPersonal: (id, mode) => {
      assert.equal(id, REQUESTER);
      assert.equal(mode, 'manual');
      return confirmed => { personal.push(confirmed); };
    }, onFinalized: summary => { anonymous.push(summary.outcome); } });
  t.after(async () => { await diagnostics.close(); await rm(directory, { recursive: true, force: true }); });
  await diagnostics.ready;
  for (const skip of [true, false]) {
    const f = command('https://x.com/public/status/123'), checks = previewChecks(f);
    Object.assign(f.input, { guildId: '888888888888888888', channelId: '777777777777777777' });
    Object.assign(f.input.options, { getBoolean: (name: string) => name === 'skip_wrapped' && skip });
    await execute(f.interaction, config, { diagnostics, ...checks.dependencies });
    assert.deepEqual(personal, skip ? [] : [true]);
    assert.match(f.response.content, /fixupx\.com\/public\/status\/123/);
  }
  assert.deepEqual(anonymous, ['confirmed', 'confirmed']);
  assert(await diagnostics.flush());
  assert.ok(records.length);
  assert.doesNotMatch(records.join(''), /skip_wrapped|skipPersonal/);
});

test('manual unreadable reconciles record metadata-unconfirmed and preserve the source', async t => {
  const client = new Client({ intents: [] });
  Object.defineProperty(client, 'user', { value: { id: BOT } });
  const watcher = new PreviewWatcher(client, { gatewayWaitMs: 0 });
  t.after(() => watcher.close());
  for (const context of [false, true]) {
    const f = command('https://x.com/public/status/123', context), outcomes: DeliveryOutcome[] = [];
    f.state.render = () => [];
    Object.assign(f.response, { channelId: f.input.channelId, author: { id: BOT }, fetch: async () => {
      throw new DiscordAPIError({ code: 50001, message: 'Missing Access' }, 50001, 403, 'GET', 'https://discord.example/message', {});
    } });
    await execute(f.interaction, config, { diagnostics: diagnosticsStub({ outcomes }),
      armPreview: (channel, expected, context) => watcher.arm(channel, expected, context) });
    assert.deepEqual(outcomes, ['metadata-unconfirmed']);
    assert.match(f.response.content, /useful preview could not be confirmed/i);
  }
});

test('a user-installed /fix confirms its card through its own reply where Linky cannot read the channel', async t => {
  const client = new Client({ intents: [] });
  Object.defineProperty(client, 'user', { value: { id: BOT } });
  const watcher = new PreviewWatcher(client, { gatewayWaitMs: 0 });
  t.after(() => watcher.close());
  for (const context of [false, true]) {
    const card: APIEmbed = { url: 'https://fixupx.com/public/status/123', title: 'Public post', description: 'Useful content' };
    const f = command('https://x.com/public/status/123', context), outcomes: DeliveryOutcome[] = [];
    // Discord attaches the card after the edit returns, and sends no Gateway update for a channel Linky is not in.
    f.state.render = () => [];
    Object.assign(f.response, { channelId: f.input.channelId, author: { id: BOT }, fetch: async () => {
      throw new DiscordAPIError({ code: 50001, message: 'Missing Access' }, 50001, 403, 'GET', 'https://discord.example/message', {});
    } });
    Object.assign(f.input, { fetchReply: async () => ({ ...f.response, embeds: [{ toJSON: () => card }] }) });
    await execute(f.interaction, config, { diagnostics: diagnosticsStub({ outcomes }),
      armPreview: (channel, expected, options) => watcher.arm(channel, expected, options) });
    assert.deepEqual(outcomes, ['confirmed']);
    const contents = f.events.flatMap(event => typeof event.payload?.content === 'string' ? [event.payload.content] : []);
    assert(contents.some(content => content.includes('https://fixupx.com/public/status/123')));
    assert(contents.every(content => !content.includes('vxtwitter.com')), 'a displayed card is not replaced by another provider');
    assert.doesNotMatch(f.response.content, /could not be confirmed/);
  }
});

test('explicit fixing rejects a vxTwitter service-error fallback and preserves the source', async () => {
  for (const context of [false, true]) {
    const f = command('https://x.com/public/status/123', context), checks = previewChecks(f);
    f.state.render = body => [{ url: body.includes('vxtwitter.com')
      ? 'https://vxtwitter.com/public/status/123' : 'https://fixupx.com/public/status/123',
      title: body.includes('vxtwitter.com') ? 'vxTwitter / fixvx' : 'Error',
      description: body.includes('vxtwitter.com') ? 'Failed to scan your link! This post is unavailable.' : 'Try again later' }];
    await execute(f.interaction, config, checks.dependencies);
    assert.equal(checks.checks.length, 2);
    assert(checks.observations.every(observation => !observation.result.ok));
    assert.match(f.response.content, /useful preview could not be confirmed/i);
  }
});

test('manual preview expiration stops provider retries and cannot record a late confirmation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const observed of [false, true]) {
    const f = command(), outcomes: DeliveryOutcome[] = [];
    const diagnostics = diagnosticsStub({ outcomes });
    let checks = 0;
    await execute(f.interaction, config, { diagnostics, verifyPreview: async (_message, expected) => {
      checks++;
      t.mock.timers.tick(120_000);
      return { ok: observed, missing: observed ? [] : [...expected], videoMetadata: observed };
    } });
    assert.equal(checks, 1);
    assert.ok(f.events.every(event => !String(event.payload?.content).includes('vxtwitter.com')));
    assert.match(f.response.content, /time limit/);
    assert.deepEqual(outcomes, ['timeout']);
  }
});

function originalControls(fixture: ReturnType<typeof command>) {
  const controls = fixture.response.components.map(row => row.toJSON()).filter(row => row.type === ComponentType.ActionRow).flatMap(row => row.components);
  assert.equal(controls.at(-1).custom_id, 'linky:remove-manual');
  return controls.filter(control => control.url).map(control => control.url);
}

test('manual preference changes during preview verification clear the stale preview before recovery', async () => {
  const f = command('https://x.com/jack/status/20');
  let preferences: ServerPreferences = {};
  await execute(f.interaction, config, { serverPreferences: () => preferences, verifyPreview: async (_message, expected) => {
    preferences = { platforms: { x: false } };
    return { ok: false, missing: [...expected], videoMetadata: false };
  } });
  assert(!f.events.some(event => String(event.payload?.content).includes('vxtwitter.com')));
  assert.match(f.response.content, /settings changed/i);
  const cleared = f.events.at(-1)!.payload;
  assert.deepEqual(cleared.embeds, []);
  assert.equal(cleared.flags, MessageFlags.SuppressEmbeds);
  assert.deepEqual(originalControls(f), ['https://x.com/jack/status/20']);
});

function button() {
  const events: InteractionEvent[] = [];
  const input = buttonInteraction(events, {
    customId: 'linky:remove-manual',
    user: { id: REQUESTER }, client: { user: { id: BOT } }, applicationId: BOT,
    message: { id: '333333333333333333', author: { id: BOT }, webhookId: BOT as string | null,
      interactionMetadata: { user: { id: REQUESTER } } as { user: { id: string } } | null },
  });
  return { input, events, interaction: input as unknown as ButtonInteraction };
}

test('manual commands support guild and user installs with explicit guild, bot-DM and private-channel contexts', () => {
  for (const definition of [data.toJSON(), contextData.toJSON()]) {
    assert.deepEqual(definition.integration_types, [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall]);
    assert.deepEqual(definition.contexts, [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel]);
    assert.equal(definition.default_member_permissions, undefined);
  }
  assert.equal(contextData.toJSON().type, ApplicationCommandType.Message);
  assert.equal(contextData.toJSON().name, 'Fix with Linky');
  assert.equal(data.toJSON().options?.[0].required, true);
});

test('manual parser uses supported explicit URLs, canonicalizes Twitter and deduplicates repeated shares', () => {
  assert.deepEqual(manualLinks('https://twitter.com/jack/status/20?s=46 https://x.com/jack/status/20?other=1', config),
    [{ source: 'https://x.com/jack/status/20', fixed: 'https://fixupx.com/jack/status/20' }]);
  assert.deepEqual(manualLinks('https://www.instagram.com/reel/ABC/?igsh=share', config),
    [{ source: 'https://www.instagram.com/reel/ABC/', fixed: 'https://oginstagram.com/reel/ABC/' }]);
  assert.deepEqual(manualLinks('https://vm.tiktok.com/ABC/', config),
    [{ source: 'https://vm.tiktok.com/ABC/', fixed: 'https://tnktok.com/ABC/' }]);
});

test('manual parser skips hidden links, unsupported authorities and URLs nested inside other URLs', () => {
  const url = 'https://x.com/jack/status/20';
  for (const content of [`<${url}>`, `\`${url}\``, `\`\`\`\n${url}\n\`\`\``, `||${url}||`,
    `https://example.test/?next=${url}`, 'https://x.com.evil.test/jack/status/20',
    'https://attacker@x.com/jack/status/20', 'https://x.com:443/jack/status/20', 'http://x.com/jack/status/20']) {
    assert.deepEqual(manualLinks(content, config), [], content);
  }
  assert.equal(manualLinks(`||${url}|| https://x.com/jack/status/21`, config)[0]?.source, 'https://x.com/jack/status/21');
});

test('manual parser caps unique posts and respects disabled social providers while native YouTube needs no key', () => {
  assert.equal(manualLinks([20, 21, 22, 23].map(id => `https://x.com/jack/status/${id}`).join(' '), config).length, 3);
  assert.deepEqual(manualLinks('https://x.com/jack/status/20', { rewritePlatforms: [] }), []);
  assert.deepEqual(manualLinks('https://youtu.be/dQw4w9WgXcQ?t=1m20s', { rewritePlatforms: [] }),
    [{ source: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=80', fixed: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=80' }]);
});

for (const context of [false, true]) {
  test(`${context ? 'message menu' : 'slash fix'} sends explicit links with original-post buttons and no mentions or source deletion`, async () => {
    const f = command(undefined, context);
    await execute(f.interaction, config);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
    assert.deepEqual(f.events[0].payload, {});
    assert.equal(f.events[1].payload.content, 'https://fixupx.com/jack/status/20');
    assert.deepEqual(f.events[1].payload.allowedMentions, { parse: [] });
    const row = f.events[1].payload.components[0].toJSON();
    assert.equal(row.components[0].url, 'https://x.com/jack/status/20');
    assert.equal(row.components.at(-1).custom_id, 'linky:remove-manual');
  });
}

test('unsupported explicit requests fail privately without deferring a public response', async () => {
  const f = command('||https://x.com/jack/status/20||');
  await execute(f.interaction, config);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].name, 'reply');
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  assert.deepEqual(f.events[0].payload.allowedMentions, { parse: [] });
});

test('manual fixing falls back to a private guild reply when the requester cannot send messages', async () => {
  const f = command();
  f.input.memberPermissions = new PermissionsBitField(0n);
  await execute(f.interaction, config);
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
});

test('uncached account-install channels require both send permissions for a public guild fix', async () => {
  const { SendMessages, SendMessagesInThreads } = PermissionFlagsBits;
  for (const context of [false, true]) for (const permission of [SendMessages, SendMessagesInThreads, SendMessages | SendMessagesInThreads]) {
    const f = command(undefined, context);
    Object.assign(f.input, { channel: null, memberPermissions: new PermissionsBitField(permission) });
    await execute(f.interaction, config);
    assert.deepEqual(f.events[0].payload, permission === (SendMessages | SendMessagesInThreads) ? {} : { flags: MessageFlags.Ephemeral });
  }
});

test('manual fixing uses thread-send permission in threads', async () => {
  const denied = command();
  denied.input.channel.isThread = () => true;
  await execute(denied.interaction, config);
  assert.equal(denied.events[0].payload.flags, MessageFlags.Ephemeral);
  const permitted = command();
  permitted.input.channel.isThread = () => true;
  permitted.input.memberPermissions = new PermissionsBitField(PermissionFlagsBits.SendMessagesInThreads);
  await execute(permitted.interaction, config);
  assert.deepEqual(permitted.events[0].payload, {});
});

test('explicit personal-install fixing works outside a guild without depending on guild permission bits', async () => {
  const f = command();
  f.input.inGuild = () => false;
  f.input.memberPermissions = new PermissionsBitField(0n);
  await execute(f.interaction, config);
  assert.deepEqual(f.events[0].payload, {});
  assert.match(f.events[1].payload.content, /fixupx/);
});

test('manual response content and original-post buttons stay within Discord payload limits', async () => {
  const long = [20, 21, 22].map(id => `https://x.com/jack/status/${id}#${'a'.repeat(800)}`).join(' ');
  const f = command(long, true);
  await execute(f.interaction, config);
  const response = f.events.at(-1)!.payload;
  assert.ok(response.content.length <= 2000);
  for (const row of response.components ?? []) {
    for (const control of row.toJSON().components) if (control.url) assert.ok(control.url.length <= 512);
  }
});

const JAPANESE_TWEET: TweetTranslation = {
  text: 'The English translation.', language: 'Japanese', url: 'https://x.com/jack/status/20',
  author: { name: 'An author', url: 'https://x.com/jack' }, photos: [], hasMedia: false, hasVideo: false,
};

test('manual tweet translation renders English cards in server and private contexts for both commands', async () => {
  for (const contextMenu of [false, true]) for (const guildId of ['guild', null]) for (const photos of [[], ['https://media.example/one.jpg', 'https://media.example/two.jpg']]) {
    const f = command(undefined, contextMenu), preview = previewChecks(f), lookups: string[] = [];
    f.input.guildId = guildId;
    await execute(f.interaction, { ...config, translateTweets: true }, {
      ...preview.dependencies, translateTweet: async id => { lookups.push(id); return { ...JAPANESE_TWEET, photos, hasMedia: photos.length > 0 }; },
    });
    assert.deepEqual(lookups, ['20']);
    assert.equal(f.response.content, 'https://fixupx.com/jack/status/20');
    assert.equal(f.response.embeds[0].toJSON().description, JAPANESE_TWEET.text);
    assert.equal(f.response.embeds[0].toJSON().footer?.text, 'Translated from Japanese');
    assert.deepEqual(f.response.embeds.flatMap(embed => embed.toJSON().image?.url ?? []), photos);
    assert.equal(preview.observations.at(-1)?.result.ok, true);
    const published = f.events.find(event => event.name === 'edit')!.payload;
    assert.deepEqual(published.allowedMentions, { parse: [] });
    assert.equal(published.components[0].toJSON().components[0].url, JAPANESE_TWEET.url);
    assert.equal(published.components[0].toJSON().components.at(-1).custom_id, 'linky:remove-manual');
  }
});

test('manual tweet translation honors operator and server switches and keeps native previews after lookup failures', async () => {
  for (const scenario of ['operator-off', 'server-off', 'platform-off', 'unavailable', 'throws', 'missing-translator']) {
    const f = command(), preview = previewChecks(f);
    let lookups = 0;
    await execute(f.interaction, { ...config, translateTweets: scenario !== 'operator-off' }, {
      ...preview.dependencies,
      serverPreferences: () => ({ translateTweets: scenario !== 'server-off', platforms: { x: scenario !== 'platform-off' } }),
      ...(scenario === 'missing-translator' ? {} : { translateTweet: async () => {
        lookups++;
        if (scenario === 'throws') throw new Error('Translation unavailable');
        return null;
      } }),
    });
    assert.equal(lookups, ['unavailable', 'throws'].includes(scenario) ? 1 : 0, scenario);
    if (scenario === 'platform-off') assert.match(f.events.at(-1)!.payload.content, /No supported post link/);
    else {
      assert.equal(f.response.content, 'https://fixupx.com/jack/status/20', scenario);
      assert.equal(preview.observations.at(-1)?.result.ok, true, scenario);
    }
  }
});

test('manual translation preserves textless outer photos and videos while translating their quoted text', async () => {
  for (const media of ['photo', 'video', 'none']) {
    const f = command(), preview = previewChecks(f);
    const tweet: TweetTranslation = { ...JAPANESE_TWEET, text: '', language: null,
      photos: media === 'photo' ? ['https://media.example/root.jpg'] : [],
      hasMedia: media !== 'none', hasVideo: media === 'video',
      quote: { ...JAPANESE_TWEET, url: 'https://x.com/quoted/status/21' },
    };
    await execute(f.interaction, { ...config, translateTweets: true }, { ...preview.dependencies, translateTweet: async () => tweet });
    assert.equal(preview.observations.at(-1)?.result.ok, true);
    const published = f.events.find(event => event.name === 'edit')!.payload;
    assert.doesNotMatch(JSON.stringify(published), /Translated from null/);
    if (media === 'photo') {
      assert.equal(published.embeds[0].image.url, tweet.photos[0]);
      assert.equal(published.embeds[0].description, undefined);
      assert.equal(published.embeds[0].footer, undefined);
      assert.equal(published.embeds[1].description, JAPANESE_TWEET.text);
      assert.equal(published.embeds[1].footer.text, 'Translated from Japanese');
    } else {
      assert.match(published.content, /Quoted post by An author/);
      assert.match(published.content, /The English translation\./);
      if (media === 'video') assert.equal(preview.checks[0][0].requireVideo, true);
      else assert.deepEqual(preview.checks, []);
    }
  }
});

test('manual translated videos and quoted videos require video metadata and retain captions through recovery', async () => {
  for (const quoted of [false, true]) {
    const f = command(undefined, true), preview = previewChecks(f);
    // A parent without its own media shows its quoted video in its own card, so both cases check the parent.
    const source = JAPANESE_TWEET.url!;
    const video = { ...JAPANESE_TWEET, url: quoted ? 'https://x.com/quoted/status/21' : source,
      text: 'The translated video.', hasMedia: true, hasVideo: true };
    const tweet = quoted ? { ...JAPANESE_TWEET, quote: video } : video;
    f.state.render = body => [{ url: source.replace('https://x.com/', body.includes('vxtwitter.com') ? 'https://vxtwitter.com/' : 'https://g.fixupx.com/'),
      title: 'A video', image: { url: 'https://media.example/thumbnail.jpg' },
      ...(body.includes('vxtwitter.com') ? { video: { url: 'https://media.example/video.mp4' } } : {}),
    }];
    await execute(f.interaction, { ...config, translateTweets: true }, { ...preview.dependencies, translateTweet: async () => tweet });
    assert.deepEqual(preview.checks.map(items => items.map(item => ({ source: item.source, requireVideo: item.requireVideo }))),
      [[{ source, requireVideo: true }], [{ source, requireVideo: true }]]);
    assert.deepEqual(preview.observations.map(item => item.result.ok), [false, true]);
    assert.match(f.response.content, /vxtwitter\.com/);
    assert.match(f.response.content, /The translated video\./);
    assert.match(f.response.content, /Translated from Japanese/);
    if (quoted) {
      assert.match(f.response.content, /Quoted post by An author/);
      assert.match(f.response.content, /The English translation\./);
      assert.doesNotMatch(f.response.content, /quoted\/status\/21/);
    }
    assert(f.events.filter(event => event.name === 'edit').every(event => event.payload.content.includes('The translated video.')));
  }
});

test('manual mixed translations cover selected links only and confirm delivered text without a native X card', async () => {
  const f = command('https://x.com/jack/status/20 https://www.instagram.com/p/ABC/ https://vm.tiktok.com/ABC/ https://x.com/other/status/21 ||https://x.com/hidden/status/22||');
  const preview = previewChecks(f), lookups: string[] = [];
  await execute(f.interaction, { ...config, translateTweets: true }, { ...preview.dependencies,
    translateTweet: async id => { lookups.push(id); return JAPANESE_TWEET; },
  });
  assert.deepEqual(lookups, ['20']);
  assert.match(f.response.content, /<https:\/\/fixupx\.com\/jack\/status\/20>/);
  assert.match(f.response.content, /https:\/\/g\.oginstagram\.com\/p\/ABC\//);
  assert.match(f.response.content, /tnktok\.com\/ABC\//);
  assert.doesNotMatch(f.response.content, /status\/(?:21|22)/);
  assert.deepEqual(preview.checks[0].map(item => item.platform), ['instagram', 'tiktok']);
  assert.equal(preview.observations.at(-1)?.result.ok, true);
});

test('long manual tweet translations attach the full text in servers and DMs without waiting for a suppressed preview', async () => {
  const text = 'A complete English paragraph. '.repeat(400);
  for (const guildId of ['guild', null]) {
    const f = command(), preview = previewChecks(f);
    f.input.guildId = guildId;
    if (!guildId) f.input.appPermissions = new PermissionsBitField(0n);
    await execute(f.interaction, { ...config, translateTweets: true }, { ...preview.dependencies,
      translateTweet: async () => ({ ...JAPANESE_TWEET, text }),
    });
    const published = f.events.find(event => event.name === 'edit')!.payload;
    assert.match(published.content, /Full English translation attached/);
    assert.ok(published.content.length <= 1800);
    const file = (published.files as AttachmentBuilder[])[0];
    assert.equal(file.name, 'translation.txt');
    assert.ok(Buffer.isBuffer(file.attachment) && file.attachment.toString().includes(text));
    assert.deepEqual(preview.checks, []);
    assert.equal(preview.observations.at(-1)?.result.ok, true);
  }
});

test('manual tweet attachment permission and upload limits fall back to the native preview', async () => {
  for (const reason of ['permission', 'upload-limit']) {
    const f = command(), preview = previewChecks(f);
    if (reason === 'permission') f.input.appPermissions = new PermissionsBitField(0n);
    else f.input.attachmentSizeLimit = 1;
    await execute(f.interaction, { ...config, translateTweets: true }, { ...preview.dependencies,
      translateTweet: async () => ({ ...JAPANESE_TWEET, text: 'A complete English paragraph. '.repeat(400) }),
    });
    const published = f.events.find(event => event.name === 'edit')!.payload;
    assert.equal(published.content, 'https://fixupx.com/jack/status/20');
    assert.equal(published.files, undefined);
    assert.equal(preview.observations.at(-1)?.result.ok, true);
  }
});

test('manual translation cancels stale output after source edits, settings changes or cancellation', async () => {
  for (const stage of ['lookup', 'preview']) for (const change of ['source', 'settings', 'cancel']) {
    const f = command(undefined, true), preview = previewChecks(f), controller = new AbortController();
    let preferences: ServerPreferences = {};
    const mutate = () => {
      if (change === 'source') f.input.targetMessage.editedTimestamp = 1;
      else if (change === 'settings') preferences = { translateTweets: false };
      else controller.abort();
    };
    await execute(f.interaction, { ...config, translateTweets: true }, { ...preview.dependencies,
      signal: controller.signal, serverPreferences: () => preferences,
      translateTweet: async () => { if (stage === 'lookup') mutate(); return JAPANESE_TWEET; },
      verifyPreview: async (message, expected) => {
        const result = await preview.dependencies.verifyPreview!(message, expected);
        if (stage === 'preview') mutate();
        return result;
      },
    });
    const last = f.events.at(-1)!.payload;
    assert.doesNotMatch(last.content, /The English translation\./, `${stage}: ${change}`);
    assert.match(last.content, /changed|cancelled|unavailable/);
    if (stage === 'lookup') assert(f.events.every(event => !event.payload?.embeds?.length));
    else assert.deepEqual(last.embeds, []);
    assert.equal(f.input.targetMessage.content, 'https://twitter.com/jack/status/20?s=46');
  }
});

test('manual X fallback verifies the alternate on the same response and preserves source and controls', async () => {
  const f = command(undefined, true);
  const original = f.input.targetMessage.content;
  const primary = 'https://fixupx.com/jack/status/20', alternate = 'https://vxtwitter.com/jack/status/20';
  f.state.render = (content, edit) => edit === 1 ? [] : [{ url: content, title: 'Jack', description: 'The requested post.' }];
  const preview = previewChecks(f);
  await execute(f.interaction, config, preview.dependencies);
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit', 'edit']);
  assert.deepEqual(f.events.filter(event => event.name === 'edit').map(event => event.payload.content), [primary, alternate]);
  assert.deepEqual(preview.checks.map(items => items.map(item => item.providerId)), [['fixupx'], ['fixvx']]);
  assert.deepEqual(preview.observations.map(item => item.result.ok), [false, true]);
  assert.equal(f.response.content, alternate);
  assert.deepEqual(originalControls(f), ['https://x.com/jack/status/20']);
  assert.equal(f.input.targetMessage.content, original);
  for (const event of f.events.filter(event => event.name === 'edit')) assert.deepEqual(event.payload.allowedMentions, { parse: [] });
});

test('manual Instagram delivery confirms OGInstagram for slash and context actions on the first response', async () => {
  const original = 'https://www.instagram.com/p/DdKVPMEhTXe/?igsh=tracking';
  const primary = 'https://g.oginstagram.com/p/DdKVPMEhTXe/';
  for (const context of [false, true]) {
    const f = command(original, context), preview = previewChecks(f);
    f.state.render = content => content === primary
      ? [{ url: primary, image: { url: 'https://media.example/requested-photo.jpg' } }] : [];
    await execute(f.interaction, config, preview.dependencies);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
    assert.deepEqual(f.events.filter(event => event.name === 'edit').map(event => event.payload.content), [primary]);
    assert.deepEqual(preview.checks.map(items => items.map(item => item.providerId)), [['oginstagram']]);
    assert.deepEqual(preview.observations.map(item => item.result.ok), [true]);
    assert.equal(f.response.content, primary);
    assert.deepEqual(originalControls(f), ['https://www.instagram.com/p/DdKVPMEhTXe/']);
    assert.equal(f.input.targetMessage.content, original);
    for (const event of f.events.filter(event => event.name === 'edit')) assert.deepEqual(event.payload.allowedMentions, { parse: [] });
  }
});

test('after an Instagram 403 both manual actions keep the Reel link when the gallery has only a thumbnail', async () => {
  const original = 'https://www.instagram.com/reel/DdFKS1ABmK4/';
  for (const context of [false, true]) {
    const f = command(original, context), preview = previewChecks(f), requests: string[] = [];
    const lookupInstagram = createInstagramLookup(async input => {
      requests.push(String(input));
      return new Response('provider refusal details', { status: 403 });
    });
    f.state.render = content => [{ url: content, thumbnail: { url: 'https://media.example/post.jpg' } }];
    await execute(f.interaction, config, { ...preview.dependencies, lookupInstagram });
    assert.deepEqual(requests, ['https://oginstagram.com/reel/DdFKS1ABmK4/']);
    assert.deepEqual(preview.observations.map(item => item.result.ok), [false]);
    assert.match(f.response.content, /preview could not be confirmed/i);
    assert.deepEqual(originalControls(f), [original]);
    assert.equal(f.input.targetMessage.content, original);
    assert.doesNotMatch(JSON.stringify(f.events), /provider refusal details/);
  }
});

test('manual Instagram delivery reports failure when its only provider returns a matching error card', async () => {
  const original = 'https://www.instagram.com/p/DdKVPMEhTXe/';
  const f = command(original, true), preview = previewChecks(f);
  f.state.render = content => [{ url: content.split('\n')[0], title: 'Error', description: 'Could not retrieve this post.' }];
  await execute(f.interaction, config, preview.dependencies);
  assert.deepEqual(preview.checks.map(items => items.map(item => item.providerId)), [['oginstagram']]);
  assert(preview.observations.every(item => !item.result.ok));
  assert.equal(f.events.filter(event => event.name === 'edit').length, 2, 'initial response and final status only');
  assert.match(f.response.content, /preview could not be confirmed/i);
  assert.deepEqual(originalControls(f), [original]);
  assert.equal(f.input.targetMessage.content, original);
});

test('missing, unrelated and matching error previews exhaust manual X recovery with an honest failure note', async () => {
  const badPreviews: APIEmbed[][] = [[],
    [{ url: 'https://fixupx.com/jack/status/999', title: 'Other post', description: 'Not the requested post.' }],
    [{ url: 'https://evil.test/jack/status/20', video: { url: 'https://media.example/video.mp4' } }],
    [{ url: 'https://x.com/jack/status/20', title: 'Error', description: 'Could not load the post.' }],
  ];
  for (const embeds of badPreviews) {
    const f = command(undefined, true), preview = previewChecks(f);
    f.state.render = () => embeds;
    const original = f.input.targetMessage.content;
    await execute(f.interaction, config, preview.dependencies);
    assert.equal(preview.checks.length, 2, 'each vetted X provider is checked once');
    assert(preview.observations.every(item => !item.result.ok));
    assert.equal(f.events.filter(event => event.name === 'edit').length, 3, 'initial response, alternate and final status only');
    assert.match(f.response.content, /^https:\/\/vxtwitter\.com\/jack\/status\/20\n-# /);
    assert.match(f.response.content, /preview could not be confirmed/i);
    assert.deepEqual(originalControls(f), ['https://x.com/jack/status/20']);
    assert.equal(f.input.targetMessage.content, original);
    assert(f.response.content.length <= 2000);
  }
});

test('manual recovery changes only the failed provider and excludes hidden or capped source links', async () => {
  const instagram = 'https://g.oginstagram.com/p/DdFKS1ABmK4/';
  const f = command('https://x.com/jack/status/20 https://instagram.com/reels/DdFKS1ABmK4/ ' +
    '||https://x.com/jack/status/999|| <https://youtu.be/dQw4w9WgXcQ>', true);
  f.state.render = (_content, edit) => [
    { url: instagram, video: { url: 'https://media.example/reel.mp4' } },
    ...(edit > 1 ? [{ url: 'https://vxtwitter.com/jack/status/20', title: 'Jack', description: 'A public post.' }] : []),
  ];
  const preview = previewChecks(f);
  await execute(f.interaction, config, preview.dependencies);
  assert.equal(preview.checks.length, 2);
  assert.deepEqual(preview.checks.map(items => items.map(item => item.providerId)), [['fixupx', 'oginstagram'], ['fixvx', 'oginstagram']]);
  assert.deepEqual(preview.observations[0].result.missing.map(item => item.providerId), ['fixupx']);
  assert.equal(f.response.content, `https://vxtwitter.com/jack/status/20\n${instagram}`);
  assert.deepEqual(originalControls(f), ['https://x.com/jack/status/20', 'https://www.instagram.com/reels/DdFKS1ABmK4/']);

  const capped = command([20, 21, 22, 23].map(id => `https://x.com/jack/status/${id}`).join(' '), true);
  const cappedPreview = previewChecks(capped);
  await execute(capped.interaction, config, cappedPreview.dependencies);
  assert.equal(cappedPreview.checks[0].length, 3);
  assert(!cappedPreview.checks[0].some(item => item.source.endsWith('/23')));
  assert.equal(originalControls(capped).length, 3);
});

test('manual YouTube uses native video metadata without requiring an API key or publishing statistics', async () => {
  const canonical = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=80';
  const f = command('https://youtu.be/dQw4w9WgXcQ?t=1m20s'), preview = previewChecks(f);
  f.state.render = () => [{ url: canonical, video: { url: 'https://www.youtube.com/embed/dQw4w9WgXcQ' } }];
  await execute(f.interaction, { ...config, rewritePlatforms: [], youtubeApiKey: undefined }, preview.dependencies);
  assert.equal(preview.checks.length, 1);
  assert.equal(preview.checks[0][0].providerId, 'youtube');
  assert.equal(preview.observations[0].result.ok, true);
  assert.equal(f.response.content, canonical);
  assert.deepEqual(originalControls(f), [canonical]);
  assert.equal(f.events.filter(event => event.name === 'edit').length, 1);
  assert(!f.events.some(event => event.payload?.embeds || event.payload?.files));
});

test('confirmed server YouTube fixes use journaled controls and inline replies only in eligible channels', async () => {
  const id = 'abcdefghijk', canonical = 'https://www.youtube.com/watch?v=' + id;
  for (const mode of ['slash', 'context', 'off', 'no-history', 'out-of-scope', 'preview', 'stale', 'no-journal'] as const) {
    const f = command(canonical, mode === 'context' || mode === 'stale');
    const preview = previewChecks(f), actions: string[] = [];
    const eligible = !['no-history', 'out-of-scope', 'preview'].includes(mode);
    Object.assign(f.response, { edit: async (payload: { content: string }) => {
      assert.match(payload.content, /Top YouTube comment/);
      actions.push('comment');
    } });
    f.input.appPermissions = new PermissionsBitField(mode === 'no-history' ? PermissionFlagsBits.ViewChannel :
      [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
    f.state.render = () => [{ url: canonical, video: { url: 'https://www.youtube.com/embed/' + id } }];
    await execute(f.interaction, { ...config, rewritePlatforms: ['youtube'] }, { ...preview.dependencies,
      serverPreferences: () => ({ replies: mode !== 'off', youtubeDisplay: mode === 'preview' ? 'preview' : 'counts-and-comment' }),
      youtubeInScope: () => mode !== 'out-of-scope',
      lookupYouTube: async ids => {
        assert.deepEqual(ids, [id]);
        actions.push('lookup');
        if (mode === 'stale') f.input.targetMessage.editedTimestamp = 1;
        return new Map([[id, { viewCount: '18', topComment: { author: 'Visitor', text: 'A test reply' } }]]);
      },
      publishYouTube: async (message, cards) => {
        assert.equal(message.id, f.response.id);
        assert.equal(cards[0].url, canonical);
        actions.push('journal');
        return mode === 'no-journal' ? null : { remove: async () => { actions.push('remove'); } };
      },
    });
    assert.deepEqual(actions, !eligible ? [] : mode === 'stale' ? ['lookup'] : mode === 'off' || mode === 'no-journal'
      ? ['lookup', 'journal'] : ['lookup', 'journal', 'comment'], mode);
    if (mode === 'stale') assert.match(f.response.content, /source changed/);
    else assert.equal(f.response.content, canonical);
  }
});

test('account-only guild message commands keep native video and score previews without reading inaccessible history', async () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  for (const source of [url, 'https://qbdimes.io/?c=17_1600.1500.2000.600.2000_mc0']) {
    for (const cached of [false, true]) {
      const f = command(source, true);
      let reads = 0;
      Object.assign(f.input.targetMessage, { channel: cached ? f.input.channel : null,
        fetch: async () => { reads++; throw new Error(cached ? 'Missing Access' : 'ChannelNotCached'); } });
      if (!cached) f.input.appPermissions = new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
      await execute(f.interaction, { ...config, rewritePlatforms: ['youtube', 'qbdimes'] }, {
        ...previewChecks(f).dependencies, youtubeInScope: () => false,
        lookupYouTube: async () => assert.fail('Cannot publish server data on an account-only install'),
      });
      assert.equal(reads, 0);
      if (source === url) assert.equal(f.response.content, url);
      else assert.match(JSON.stringify(f.response.components), /Dimes No. 17/);
    }
  }
});

test('both manual commands support QB Dimes in DMs, without copying other text or offering a dead link control', async () => {
  const score = 'Private note\nDimes Keys No. 17\n7/8 right reads · 1.02s\n🟩🟨🟧🟩🟩🟩🟩🟩\nqbdimes.io';
  for (const menu of [true, false]) {
    const f = command(score, menu);
    f.input.guildId = null;
    await execute(f.interaction, { ...config, rewritePlatforms: ['qbdimes'] });
    const components = JSON.stringify(f.response.components);
    assert.match(components, /Dimes Keys No. 17/);
    assert.match(components, /linky:remove-manual/);
    assert.doesNotMatch(components, /Private note|copy-link/);
  }
});

test('an Instagram reel thumbnail or a YouTube counts card cannot count as manual video recovery', async () => {
  for (const [source, embed] of [
    ['https://instagram.com/reel/ABC/', { url: 'https://oginstagram.com/reel/ABC/', thumbnail: { url: 'https://media.example/photo.jpg' } }],
    ['https://youtu.be/dQw4w9WgXcQ', { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'YouTube stats', fields: [{ name: 'Views', value: '42' }] }],
  ] as const) {
    const f = command(source), preview = previewChecks(f);
    f.state.render = () => [embed as APIEmbed];
    await execute(f.interaction, config, preview.dependencies);
    assert(preview.observations.every(item => !item.result.ok));
    assert.match(f.response.content, /preview could not be confirmed/i);
    assert.equal(originalControls(f).length, 1);
  }
});

test('manual removal allows the authenticated requester in a guild or private context', async () => {
  for (const guild of [true, false]) {
    const f = button();
    f.input.inGuild = () => guild;
    assert.equal(await removeManual(f.interaction), true);
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'delete']);
  }
});

test('manual removal rejects everyone except the requester, including moderators and administrators', async () => {
  for (const permissions of [PermissionFlagsBits.ManageMessages, PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, 0n]) {
    const f = button();
    f.input.user.id = OTHER;
    f.input.memberPermissions = new PermissionsBitField(permissions);
    await removeManual(f.interaction);
    assert.deepEqual(f.events.map(event => event.name), ['reply']);
    assert.match(f.events[0].payload.content, /Only the person who requested this preview can remove it/);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    assert.deepEqual(f.events[0].payload.allowedMentions, { parse: [] });
  }
});

test('manual removal rejects forged bot/webhook/ownership metadata and DM moderator claims', async () => {
  const cases = [
    (f: ReturnType<typeof button>) => { f.input.message.author.id = OTHER; },
    (f: ReturnType<typeof button>) => { f.input.message.webhookId = OTHER; },
    (f: ReturnType<typeof button>) => { f.input.message.webhookId = null; },
    (f: ReturnType<typeof button>) => { f.input.message.interactionMetadata = null; },
    (f: ReturnType<typeof button>) => { f.input.user.id = OTHER; },
    (f: ReturnType<typeof button>) => {
      f.input.user.id = OTHER; f.input.inGuild = () => false;
      f.input.memberPermissions = new PermissionsBitField(PermissionFlagsBits.ManageMessages);
    },
  ];
  for (const mutate of cases) {
    const f = button(); mutate(f);
    await removeManual(f.interaction);
    assert.deepEqual(f.events.map(event => event.name), ['reply']);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    assert.deepEqual(f.events[0].payload.allowedMentions, { parse: [] });
  }
});

test('unrelated controls are ignored without examining ownership or deleting a response', async () => {
  assert.equal(await removeManual({ customId: 'some-other-control' } as ButtonInteraction), false);
});

test('moderator permission does not authorize removing a forged non-Linky response', async () => {
  for (const invalid of ['author', 'webhook', 'metadata']) {
    const f = button();
    f.input.user.id = OTHER;
    f.input.memberPermissions = new PermissionsBitField(PermissionFlagsBits.ManageMessages);
    if (invalid === 'author') f.input.message.author.id = OTHER;
    else if (invalid === 'webhook') f.input.message.webhookId = OTHER;
    else f.input.message.interactionMetadata = null;
    await removeManual(f.interaction);
    assert.deepEqual(f.events.map(event => event.name), ['reply']);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
});

test('manual mobile shares acknowledge before network work and verify the resolved post', async () => {
  for (const platform of ['instagram', 'reddit']) for (const context of [false, true]) for (const canSend of [false, true]) {
    const share = platform === 'reddit' ? 'https://www.reddit.com/r/aww/s/Mobile123'
      : 'https://www.instagram.com/share/p/Mobile123?igsh=original';
    const source = platform === 'reddit' ? 'https://www.reddit.com/comments/abc123' : 'https://www.instagram.com/p/ABC/';
    const fixed = platform === 'reddit' ? 'https://vxreddit.com/comments/abc123?legacy' : 'https://g.oginstagram.com/p/ABC/';
    const f = command(share, context), preview = previewChecks(f);
    if (!canSend) f.input.memberPermissions = new PermissionsBitField(0n);
    const normalizeMobileLinks = createMobileShareLinkNormalizer({ resolve4: async () => ['1.1.1.1'], connect: async options => {
      assert.deepEqual(f.events.map(event => event.name), ['defer']);
      assert.deepEqual(f.events[0].payload, canSend ? {} : { flags: MessageFlags.Ephemeral });
      if (options.hostname === 'www.reddit.com') return new Response(null, { status: 403 });
      return new Response(null, { status: 302, headers: { location: source + '?igsh=resolved' } });
    } });
    f.state.render = () => [{ url: fixed, image: { url: 'https://cdn.example/photo.jpg' } }];
    await execute(f.interaction, { ...config, rewritePlatforms: [...config.rewritePlatforms, 'reddit'] },
      { ...preview.dependencies, normalizeMobileLinks });
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
    assert.equal(f.response.content, fixed);
    assert.equal(preview.checks[0][0].source, source);
    assert.deepEqual(originalControls(f), [source]);
    assert.equal(f.input.targetMessage.content, share);
  }
});

test('manual Reddit fixes request legacy previews and retain source controls for canonical image metadata', async () => {
  const source = 'https://www.reddit.com/r/ColumbiaMD/comments/1x3j1s3/to_all_my_luxury_car_driving_neighbors/#lightbox';
  const fixed = 'https://vxreddit.com/r/ColumbiaMD/comments/1x3j1s3/to_all_my_luxury_car_driving_neighbors/?legacy';
  for (const context of [false, true]) {
    const f = command(source, context), preview = previewChecks(f);
    f.state.render = body => body.includes(fixed) ? [{ url: 'https://www.reddit.com/comments/1x3j1s3',
      image: { url: 'https://i.redd.it/example.jpeg' } }] : [];
    await execute(f.interaction, { ...config, rewritePlatforms: [...config.rewritePlatforms, 'reddit'] }, preview.dependencies);
    assert.equal(f.response.content, fixed);
    assert.equal(preview.checks.length, 1);
    assert.equal(preview.observations[0].result.ok, true);
    assert.deepEqual(originalControls(f), [source.replace('#lightbox', '')]);
    assert.equal(f.input.targetMessage.content, source);
  }
});

test('manual TikTok share fixes defer before resolving and verify the exact video without changing the source', async () => {
  const share = 'https://www.tiktok.com/t/ZPLBWgdad/';
  const source = 'https://www.tiktok.com/@auramonster_67_69/video/7695457160653851935';
  for (const context of [false, true]) for (const matches of [true, false]) for (const canSend of [true, false]) {
    const f = command(share, context), preview = previewChecks(f);
    if (!canSend) f.input.memberPermissions = new PermissionsBitField(0n);
    const normalizeMobileLinks = createMobileShareLinkNormalizer({ resolve4: async () => ['1.1.1.1'],
      connect: async () => {
        assert.deepEqual(f.events.map(event => event.name), ['defer']);
        assert.deepEqual(f.events[0].payload, canSend ? {} : { flags: MessageFlags.Ephemeral });
        return new Response(null, { status: 301, headers: { location: source + '?_r=1' } });
      },
    });
    f.state.render = () => [{ url: matches ? source : 'https://www.tiktok.com/@other/video/123',
      video: { url: 'https://cdn.example/video.mp4' } }];
    await execute(f.interaction, config, { ...preview.dependencies, normalizeMobileLinks });
    assert.equal(preview.checks[0][0].source, source);
    assert.equal(f.input.targetMessage.content, share);
    if (matches) {
      assert.equal(f.response.content, source.replace('www.tiktok.com', 'tnktok.com'));
      assert.deepEqual(originalControls(f), [source]);
    } else assert.match(f.response.content, /could not be confirmed/i);
  }
});

test('invalid, hidden, bypassed and disabled mobile shares keep immediate private errors without resolver work', async () => {
  const share = 'https://www.instagram.com/share/p/Mobile123';
  for (const content of ['https://evil.test/share/Mobile123', `<${share}>`, `||${share}||`, `\`${share}\``, `${share} !nolinky`, share]) {
    const f = command(content);
    await execute(f.interaction, config, {
      serverPreferences: () => content === share ? { platforms: { instagram: false } } : {},
      normalizeMobileLinks: async () => assert.fail('An ineligible token cannot start normalization'),
    });
    assert.deepEqual(f.events.map(event => event.name), ['reply'], content);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
});

test('failed manual share normalization preserves the source and completes the acknowledged response', async () => {
  const content = 'https://www.instagram.com/share/Mobile123?igsh=original';
  for (const throws of [false, true]) {
    const f = command(content);
    await execute(f.interaction, config, { normalizeMobileLinks: async () => {
      if (throws) throw new Error('transport unavailable');
      return { content, originals: new Map() };
    } });
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
    assert.match(f.response.content, /No supported post link found/);
    assert.equal(f.input.targetMessage.content, content);
    assert.equal(f.response.components.length, 0);
  }
});

test('manual normalization receives effective platform settings and stops after a setting changes', async () => {
  const share = 'https://www.instagram.com/share/Mobile123';
  const f = command(share);
  let preferences: ServerPreferences = { platforms: { x: false } };
  await execute(f.interaction, config, { serverPreferences: () => preferences,
    normalizeMobileLinks: async (_content, platforms) => {
      assert.deepEqual(platforms, ['instagram', 'tiktok']);
      preferences = { platforms: { instagram: false } };
      return { content: 'https://www.instagram.com/p/ABC/', originals: new Map() };
    },
  });
  assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
  assert.match(f.response.content, /Link settings changed/);
  assert.equal(f.response.components.length, 0);
});

test('manual native YouTube still works without operator providers but honors a server platform disable', async () => {
  const f = command('https://youtu.be/dQw4w9WgXcQ');
  await execute(f.interaction, config, { serverPreferences: () => ({ platforms: { youtube: false } }) });
  assert.deepEqual(f.events.map(event => event.name), ['reply']);
  assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
});

test('manual Instagram reels use the caption-free gallery card and require its video', async () => {
  // A post without provider media addresses has no block; its gallery card shows the media without the caption.
  const post: InstagramPost = { sourceUrl: 'https://www.instagram.com/reel/ABC/', shortcode: 'ABC', username: 'author',
    mediaTypes: ['GraphVideo'] };
  for (const lookupInstagram of [undefined, async () => post]) {
    const f = command(post.sourceUrl), preview = previewChecks(f);
    f.state.render = () => [{ url: 'https://g.oginstagram.com/p/ABC/', video: { url: 'https://cdn.example/video.mp4' } }];
    await execute(f.interaction, config, { ...preview.dependencies, ...(lookupInstagram ? { lookupInstagram } : {}) });
    assert.equal(preview.checks[0][0].captionFree, true);
    assert.equal(preview.checks[0][0].requireVideo, true);
    assert.equal(f.response.content, 'https://g.oginstagram.com/p/ABC/');
    assert.deepEqual(originalControls(f), [post.sourceUrl]);
    assert(preview.observations[0].result.ok);
  }
});

test('manual Instagram images expect a caption-free preview without requiring video', async () => {
  const post: InstagramPost = { sourceUrl: 'https://www.instagram.com/p/ABC/', shortcode: 'ABC', username: 'author',
    mediaTypes: ['GraphImage'] };
  const f = command(post.sourceUrl), preview = previewChecks(f);
  f.state.render = () => [{ url: 'https://g.oginstagram.com/p/ABC/', image: { url: 'https://cdn.example/photo.jpg' } }];
  await execute(f.interaction, config, { ...preview.dependencies, lookupInstagram: async () => post });
  assert.equal(preview.checks[0][0].captionFree, true);
  assert.equal(preview.checks[0][0].requireVideo, undefined);
  assert(preview.observations[0].result.ok);
});

test('manual Instagram failures keep the original link without a caption', async () => {
  const f = command('https://www.instagram.com/reel/ABC/'), preview = previewChecks(f);
  f.state.render = () => [];
  await execute(f.interaction, config, { ...preview.dependencies, lookupInstagram: async () => null });
  assert(preview.checks.flat().every(item => item.captionFree && item.requireVideo));
  assert.match(f.response.content, /A useful preview could not be confirmed/);
  assert(!f.response.content.includes('Translated from'));
  assert(!f.response.content.includes('Instagram preview could not be verified'));
});

const COMMUNITY_URL = 'https://www.youtube.com/post/UgkxCommunityPublicPost123456789';
const communityPost = (url = COMMUNITY_URL, images: string[] = []): YouTubeCommunityPost => ({
  ...parseYouTubeCommunityUrl(url)!, author: { name: 'Creator', url: 'https://www.youtube.com/channel/UC' + 'a'.repeat(22) },
  text: 'Public community text.', images,
});
/** The cards as sent for Discord to confirm, before they become one block. */
const sentCards = (f: ReturnType<typeof command>): APIEmbed[] => f.events.filter(event => event.payload?.embeds?.length).at(-1)?.payload.embeds
  .map((card: any) => 'toJSON' in card ? card.toJSON() : card) ?? [];
/** The words of the finished reply's block. */
const blockTexts = (f: ReturnType<typeof command>): string[] => f.response.components.map(row => row.toJSON())
  .flatMap(part => part.type === ComponentType.Container ? part.components : [part]).flatMap(part => part.content ?? []);
function communityCommand(content = COMMUNITY_URL, context = false) {
  const f = command(content, context), edit = f.input.editReply;
  let cards: APIEmbed[] = [];
  f.state.render = () => [];
  f.input.editReply = async payload => {
    if (payload.embeds) cards = payload.embeds.map((card: any) => 'toJSON' in card ? card.toJSON() : card);
    const result = await edit(payload);
    f.response.embeds.unshift(...cards.map(card => ({ toJSON: () => card })));
    if (payload.flags & MessageFlags.IsComponentsV2) {
      f.response.components = loadedComponents(payload.components);
      f.response.content = blockTexts(f).join('\n');
    }
    return result;
  };
  Object.assign(f.input, { client: { user: { id: BOT }, on() {}, off() {} } });
  Object.assign(f.response, { channelId: 'channel', author: { id: BOT } });
  return f;
}
const communityConfig: Config = { ...config, rewritePlatforms: [...config.rewritePlatforms, 'youtube'] };

test('manual community previews work without a video key, expose full images, and retain original and owner controls', async () => {
  for (const context of [false, true]) {
    const f = communityCommand(COMMUNITY_URL, context), paths: string[] = [], outcomes: DeliveryOutcome[] = [];
    const diagnostics = diagnosticsStub({ id: 'community-manual', outcomes, paths });
    await execute(f.interaction, communityConfig, { diagnostics, serverPreferences: () => ({ youtubeDisplay: 'preview' }),
      lookupYouTubeCommunity: async (link, signal) => { assert(signal); return communityPost(typeof link === 'string' ? link : link.url,
        ['https://yt3.ggpht.com/first=s1080', 'https://yt3.ggpht.com/second=s500']); },
      verifyPreview: async () => assert.fail('community is not a video/native preview') });
    assert.equal(sentCards(f).length, 2);
    assert.equal(sentCards(f)[0].image?.url, 'https://yt3.ggpht.com/first=s1080');
    assert.deepEqual(originalControls(f), [COMMUNITY_URL]);
    assert.match(blockTexts(f)[0], /^\*\*.+\*\* \[Post\]\(<https:\/\/www\.youtube\.com\/post\//);
    assert.equal(paths.at(-1), 'explicit'); assert.deepEqual(outcomes, ['confirmed']);
  }
});

test('manual community galleries require all posts and keep every original control on lookup or budget failure', async () => {
  const sources = Array.from({ length: 5 }, (_, i) => COMMUNITY_URL + i);
  for (const kind of ['lookup', 'budget']) {
    const f = communityCommand(sources.join(' '));
    await execute(f.interaction, communityConfig, { lookupYouTubeCommunity: async link => kind === 'lookup' ? null
      : communityPost(typeof link === 'string' ? link : link.url, Array.from({ length: 3 }, (_, i) => `https://yt3.ggpht.com/image${i}=s1080`)) });
    assert.equal(f.response.embeds.length, 0);
    assert.deepEqual(originalControls(f), sources);
    assert.equal(f.response.components.length, 2);
    assert(f.response.components.every(row => row.toJSON().components.length <= 5));
    assert.match(f.response.content, /original is unchanged/i);
  }
  const six = communityCommand([...sources, COMMUNITY_URL + '5'].join(' '));
  await execute(six.interaction, communityConfig, { lookupYouTubeCommunity: async () => assert.fail('six sources looked up') });
  assert.match(six.events[0].payload.content, /at most five/);
});

test('manual unavailable or changed source cannot publish a verified community card', async () => {
  for (const kind of ['missing', 'edited', 'preferences']) {
    const f = communityCommand(COMMUNITY_URL, true);
    let preferences: ServerPreferences = {};
    f.input.appPermissions.add(PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory);
    Object.assign(f.input.targetMessage, { channel: f.input.channel, fetch: async () => {
      if (kind === 'missing') throw Error('Unknown Message');
      if (kind === 'preferences') preferences = { platforms: { youtube: false } };
      return { ...f.input.targetMessage, ...(kind === 'edited' ? { content: COMMUNITY_URL + ' edited' } : {}) };
    } });
    await execute(f.interaction, communityConfig, { lookupYouTubeCommunity: async () => communityPost(), serverPreferences: () => preferences });
    assert.equal(f.response.embeds.length, 0); assert.deepEqual(originalControls(f), [COMMUNITY_URL]);
    assert.match(f.response.content, /original is unchanged/i);
  }
});

test('manual mixed guidance recognizes mobile and other delivery shapes before any public lookup', async () => {
  for (const other of ['https://youtu.be/dQw4w9WgXcQ', 'https://www.instagram.com/share/ABCDefghi/',
    'https://www.reddit.com/r/example/s/ABCDefghij', 'https://www.erome.com/a/Synthetic01']) {
    const f = communityCommand(`${COMMUNITY_URL} ${other}`);
    await execute(f.interaction, { ...communityConfig, rewritePlatforms: [...communityConfig.rewritePlatforms, 'reddit', 'erome'] }, {
      serverPreferences: () => ({ eromeChannels: 'all' }),
      lookupYouTubeCommunity: async () => assert.fail('mixed lookup'), prepareErome: async () => assert.fail('mixed media'),
      normalizeMobileLinks: async () => assert.fail('mixed normalization') });
    assert.equal(f.events.length, 1); assert.match(f.events[0].payload.content, /separate messages/);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
  }
});

test('five community-only manual posts still render while unrelated and hidden links do not create a conflict', async () => {
  const urls = Array.from({ length: 5 }, (_, i) => COMMUNITY_URL + i);
  const f = communityCommand(urls.join(' ') + ' https://example.test/page <https://x.com/jack/status/20>');
  await execute(f.interaction, communityConfig, { lookupYouTubeCommunity: async link => communityPost(typeof link === 'string' ? link : link.url) });
  assert.equal(sentCards(f).length, 5); assert.deepEqual(originalControls(f), urls);
  assert.equal(f.response.components.length, 7); assert.doesNotMatch(f.response.content, /separate messages/);
  assert.equal(f.response.components.filter(row => row.toJSON().type === ComponentType.Container).length, 5);
});

test('manual mixed community guidance is private and skips every lookup without a retry offer', async () => {
  for (const context of [false, true]) {
    const f = communityCommand(`${COMMUNITY_URL} https://x.com/jack/status/20`, context), outcomes: DeliveryOutcome[] = [];
    const diagnostics = diagnosticsStub({ id: 'mixed-guidance', outcomes });
    await execute(f.interaction, communityConfig, { diagnostics,
      lookupYouTubeCommunity: async () => assert.fail('mixed lookup'),
      verifyPreview: async () => assert.fail('mixed verify'), normalizeMobileLinks: async () => assert.fail('mixed normalize') });
    assert.equal(f.events.length, 1); assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    assert.match(f.events[0].payload.content, /separate messages/);
    assert.doesNotMatch(f.events[0].payload.content, /retry/i);
    assert.deepEqual(outcomes, ['unsupported']); assert.equal(f.response.embeds.length, 0);
  }
});

const ARTICLE_URL = 'https://publisher.example.com/news/public-article';
const articlePost = (source = ARTICLE_URL): ArticlePreview => ({ source, url: source,
  title: 'A public article', publisher: 'Example Publisher', description: 'A short publisher-provided excerpt.',
  image: 'https://publisher.example.com/images/article.jpg', publishedAt: '2026-09-22T12:00:00Z' });
const articleConfig: Config = { ...config, rewritePlatforms: [...config.rewritePlatforms, 'articles'] };

test('manual article parser respects platform settings, hidden links, bypasses and the source URL limit', () => {
  assert.deepEqual(manualLinks(ARTICLE_URL, articleConfig), [{ source: ARTICLE_URL, fixed: `<${ARTICLE_URL}>` }]);
  assert.deepEqual(manualLinks(`${ARTICLE_URL} ${ARTICLE_URL}#read`, articleConfig), [{ source: ARTICLE_URL, fixed: `<${ARTICLE_URL}>` }]);
  for (const content of [`<${ARTICLE_URL}>`, `||${ARTICLE_URL}||`, `\`${ARTICLE_URL}\``, `${ARTICLE_URL} !nolinky`, ARTICLE_URL + 'x'.repeat(500)]) {
    assert.deepEqual(manualLinks(content, articleConfig), [], content);
  }
  assert.deepEqual(manualLinks(ARTICLE_URL, config), []);
  for (const unsafe of ['https://127.0.0.1/article', 'https://intranet.local/article', 'https://erome.com/a/Example',
    'https://youtube.com/account', 'https://instagram.com/someone']) {
    assert.deepEqual(manualLinks(unsafe, { ...articleConfig, rewritePlatforms: ['articles'] }), [], unsafe);
  }
});

test('manual fixes pass the initiating interaction to private diagnostics for exact report matching', async t => {
  for (const context of [false, true]) {
    const f = communityCommand(ARTICLE_URL, context), diagnostics = diagnosticsStub();
    const interactionId = '100000000000000016';
    Object.assign(f.interaction, { id: interactionId });
    const begin = t.mock.method(diagnostics, 'begin');
    await execute(f.interaction, articleConfig, { diagnostics, lookupArticle: async source => articlePost(source) });
    assert.equal(begin.mock.callCount(), 1);
    assert.equal(begin.mock.calls[0].arguments[0].interactionId, interactionId);
  }
});

test('manual article previews use authored cards without native waits and retain requester controls', async () => {
  for (const context of [false, true]) {
    const f = communityCommand(ARTICLE_URL, context), paths: string[] = [], outcomes: DeliveryOutcome[] = [];
    const diagnostics = diagnosticsStub({ id: 'article-manual', outcomes, paths });
    await execute(f.interaction, articleConfig, { diagnostics,
      lookupArticle: async (source, signal) => { assert(signal); assert.equal(source, ARTICLE_URL); return articlePost(source); },
      verifyPreview: async () => assert.fail('Authored articles must not wait for native unfurls') });
    assert.equal(f.events.find(event => event.payload?.embeds?.length)!.payload.content, `<${ARTICLE_URL}>`);
    assert.match(blockTexts(f)[0], new RegExp(`^\\*\\*Example Publisher\\*\\* \\[Article\\]\\(<${ARTICLE_URL}>\\)\\n### A public article\\n`));
    assert(!blockTexts(f).join().includes('metadata'), 'an ordinary article says nothing about its source');
    assert.equal(sentCards(f).length, 1);
    const card = sentCards(f)[0];
    assert.equal(card.title, 'A public article');
    assert.equal(card.author?.name, 'Publisher: Example Publisher');
    assert.match(card.footer?.text ?? '', /Article metadata/);
    assert.deepEqual(originalControls(f), [ARTICLE_URL]);
    assert.equal(paths.at(-1), 'explicit'); assert.deepEqual(outcomes, ['confirmed']);
    assert.equal(f.input.targetMessage.content, ARTICLE_URL);
    assert(f.events.filter(event => event.name === 'edit').every(event => event.payload.allowedMentions.parse.length === 0));
  }
});

test('manual Telegraph fixes show the blocked link card and preserve source and controls in both commands', async () => {
  for (const context of [false, true]) {
    const f = communityCommand(telegraphUrl, context), outcomes: DeliveryOutcome[] = [];
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: async () => telegraphBlocked() });
    await execute(f.interaction, articleConfig, { lookupArticle, diagnostics: diagnosticsStub({ id: 'telegraph', outcomes }) });
    assert.equal(sentCards(f).length, 1);
    const card = sentCards(f)[0];
    assert.equal(card.title, telegraphUrlTitle); assert.equal(card.footer?.text, 'www.telegraph.co.uk · Title from URL');
    assert.equal(card.author?.name, 'Site: The Telegraph');
    assert.equal(blockTexts(f).at(-1), '-# www.telegraph.co.uk · Title from URL', 'a guessed title stays labelled');
    assert.equal(card.image, undefined); assert.deepEqual(outcomes, ['confirmed']);
    assert.equal(f.input.targetMessage.content, telegraphUrl); assert.deepEqual(originalControls(f), [telegraphUrl]);
  }
});

test('manual fixes show Bing News Telegraph headlines and PDF document cards and preserve source and controls in both commands', async () => {
  const cases = [
    { url: telegraphUrl, title: telegraphHeadline, footer: 'www.telegraph.co.uk · Headline via Bing News',
      connect: async (settings: { hostname?: string | null }) => settings.hostname === 'www.bing.com' ? bingNewsFeed() : telegraphBlocked() },
    { url: pdfUrl, title: pdfTitle.replace('-', '\\-'), footer: 'www.kitp.ucsb.edu · Title from first page', connect: async () => pdfResponse(kitpPdf()) },
  ];
  for (const item of cases) for (const context of [false, true]) {
    const f = communityCommand(item.url, context), outcomes: DeliveryOutcome[] = [];
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: item.connect });
    await execute(f.interaction, articleConfig, { lookupArticle, diagnostics: diagnosticsStub({ id: 'indexed-or-pdf', outcomes }) });
    assert.equal(sentCards(f).length, 1);
    const card = sentCards(f)[0];
    assert.equal(card.title, item.title); assert(blockTexts(f).at(-1)!.startsWith(`-# ${item.footer}`)); assert.equal(card.footer?.text, item.footer); assert.deepEqual(outcomes, ['confirmed']);
    assert.equal(f.input.targetMessage.content, item.url); assert.deepEqual(originalControls(f), [item.url]);
  }
});

test('manual MyAnimeList fixes in guilds and DMs publish compact cards and preserve source and requester controls', async () => {
  for (const context of [false, true]) for (const guild of [false, true]) {
    const f = communityCommand(myAnimeListUrl, context);
    f.input.inGuild = () => guild;
    const outcomes: DeliveryOutcome[] = [];
    const diagnostics = diagnosticsStub({ id: 'myanimelist-manual', outcomes });
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'],
      connect: async () => new Response(myAnimeListHtml, { headers: { 'content-type': 'text/html' } }) });
    await execute(f.interaction, articleConfig, { lookupArticle, diagnostics,
      verifyPreview: async () => assert.fail('MyAnimeList cards do not require native player metadata') });
    assert.match(blockTexts(f)[0], /^\*\*MyAnimeList\.net\*\* \[Anime\]\(</);
    assert.equal(sentCards(f).length, 1);
    const card = sentCards(f)[0];
    assert.equal(card.title, myAnimeListTitle); assert.equal(card.image?.url, myAnimeListImage);
    assert(card.description && card.description.length <= 300);
    assert.equal(card.author?.name, 'Source: MyAnimeList.net');
    assert.equal(card.footer?.text, 'myanimelist.net · Anime metadata');
    assert.deepEqual(outcomes, ['confirmed']);
    assert.deepEqual(originalControls(f), [myAnimeListUrl]);
    assert.equal(f.input.targetMessage.content, myAnimeListUrl);
    assert(f.events.filter(event => event.name === 'edit').every(event => event.payload.allowedMentions.parse.length === 0));
  }
});

test('manual article preparation is all-or-nothing and caps requests before lookup', async () => {
  const sources = Array.from({ length: 3 }, (_, index) => ARTICLE_URL + index);
  for (const kind of ['unavailable', 'partial', 'throw', 'missing-lookup'] as const) {
    const f = communityCommand(sources.join(' '), true);
    const lookupArticle = kind === 'missing-lookup' ? undefined : async (source: string) => {
      if (kind === 'throw') throw Error('provider unavailable');
      return kind === 'partial' && source === sources[0] ? articlePost(source) : null;
    };
    await execute(f.interaction, articleConfig, { lookupArticle });
    assert.equal(f.response.embeds.length, 0); assert.match(f.response.content, /original is unchanged/i);
    assert.deepEqual(originalControls(f), sources); assert.equal(f.input.targetMessage.content, sources.join(' '));
  }
  const four = communityCommand([...sources, ARTICLE_URL + '3'].join(' '));
  await execute(four.interaction, articleConfig, { lookupArticle: async () => assert.fail('four articles looked up') });
  assert.deepEqual(four.events.map(event => event.name), ['reply']);
  assert.equal(four.events[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(four.events[0].payload.content, /at most three articles/);
});

test('manual articles with social, disabled platform, insecure or local links are rejected privately before fetches', async () => {
  for (const other of ['https://x.com/jack/status/20', COMMUNITY_URL, 'https://erome.com/a/Example',
    'http://publisher.example.com/old', 'https://127.0.0.1/private']) {
    const f = communityCommand(`${ARTICLE_URL} ${other}`);
    await execute(f.interaction, articleConfig, {
      lookupArticle: async () => assert.fail('mixed article lookup'), lookupYouTubeCommunity: async () => assert.fail('mixed community lookup'),
      normalizeMobileLinks: async () => assert.fail('mixed mobile normalization') });
    assert.deepEqual(f.events.map(event => event.name), ['reply']);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    assert.match(f.events[0].payload.content, /separately/);
  }
  const disabled = communityCommand(ARTICLE_URL);
  await execute(disabled.interaction, articleConfig, { serverPreferences: () => ({ platforms: { articles: false } }),
    lookupArticle: async () => assert.fail('disabled article lookup') });
  assert.deepEqual(disabled.events.map(event => event.name), ['reply']);
});

test('three manual articles allow hidden social links and require an exact echoed card for every article', async () => {
  const sources = Array.from({ length: 3 }, (_, index) => ARTICLE_URL + index);
  const f = communityCommand(sources.join(' ') + ' <https://x.com/jack/status/20> ||https://youtube.com/watch?v=dQw4w9WgXcQ||');
  await execute(f.interaction, articleConfig, { lookupArticle: async source => articlePost(source) });
  assert.equal(sentCards(f).length, 3); assert.deepEqual(originalControls(f), sources);
  assert.equal(blockTexts(f).filter(text => text.startsWith('**Example Publisher** [Article](<')).length, 3);
  assert.doesNotMatch(f.response.content, /could not/);
  const mismatch = communityCommand(ARTICLE_URL), edit = mismatch.input.editReply;
  mismatch.input.editReply = async payload => {
    const result = await edit(payload);
    if (payload.embeds?.length) mismatch.response.embeds = [{ toJSON: () => ({ ...payload.embeds[0], title: 'Wrong article' }) }];
    return result;
  };
  await execute(mismatch.interaction, articleConfig, { lookupArticle: async source => articlePost(source) });
  assert.match(mismatch.response.content, /preview could not be confirmed/);
  assert.equal(mismatch.response.embeds.length, 0, 'An unverified article card must be removed');
  assert.deepEqual(originalControls(mismatch), [ARTICLE_URL]);
});

const LINKEDIN_URL = 'https://lnkd.in/p/eMizdACP';
const linkedInPermalink = 'https://www.linkedin.com/posts/rtx_turn-bold-engineering-ideas-into-real-world-activity-7500720890129756160-lOHY';
const linkedInVideo = 'https://dms.licdn.com/playlist/vid/v2/D4E10AQGwmDk6ncG1cg/mp4-640p-30fp-crf28/B4EaBfptUzG4BI-/0/1788311170094?e=2147483647&v=beta&t=76k7toleEmMEweImIAQh26xjwzdppqZyX8kWMrWX4_w';
const linkedInPost = (source: string): ArticlePreview => ({ source, url: linkedInPermalink, title: 'LinkedIn video', publisher: 'LinkedIn', linkedIn: {
  url: linkedInPermalink, author: { name: 'RTX' }, text: 'Ready to build what’s next?', video: linkedInVideo, imageCount: 0,
  files: [{ name: 'linkedin-7500720890129756160.mp4', url: linkedInVideo, data: new Uint8Array([1, 2, 3]) }] } });

test('manual video cards in slash and Apps commands use the same verified panel and roll back without loose media', async () => {
  for (const context of [false, true]) for (const missing of [false, true]) {
    const f = command(LINKEDIN_URL, context), edit = f.input.editReply;
    const outcomes: DeliveryOutcome[] = [];
    f.input.editReply = async payload => {
      const result = await edit(payload);
      if (payload.components) f.response.components = (missing ? [] : payload.components).map((c: any) => ({ toJSON: () => c.toJSON?.() ?? c }));
      return result;
    };
    await execute(f.interaction, articleConfig, { lookupArticle: async source => linkedInPost(source),
      diagnostics: diagnosticsStub({ id: UUID, outcomes }) });
    const published = f.events.find(event => event.name === 'edit' && event.payload.files?.length)!.payload;
    assert.equal(published.content, null);
    assert.deepEqual(published.embeds, []);
    assert.equal(published.flags, MessageFlags.IsComponentsV2);
    assert.deepEqual(published.files.map((file: AttachmentBuilder) => file.name), ['linkedin-7500720890129756160.mp4']);
    const last = f.events.filter(event => event.name === 'edit').at(-1)!.payload;
    const json = JSON.stringify(last.components);
    if (missing) {
      assert.doesNotMatch(json, /attachment:\/\/linkedin-/);
      assert.match(json, /preview could not be confirmed/);
      assert.equal(last.flags, MessageFlags.IsComponentsV2);
      assert.equal(last.content, null);
      assert.deepEqual(last.attachments, []);
      assert.deepEqual(outcomes, ['metadata-unconfirmed']);
    } else {
      assert.match(json, /attachment:\/\/linkedin-7500720890129756160.mp4/);
      assert.match(json, /linky:remove-manual/);
      assert.deepEqual(outcomes, ['confirmed']);
    }
  }
});

test('private slash and Apps video panels confirm ephemeral Discord uploads without rollback', async () => {
  for (const context of [false, true]) {
    const f = command(LINKEDIN_URL, context), edit = f.input.editReply;
    f.input.memberPermissions = new PermissionsBitField(0n);
    const outcomes: DeliveryOutcome[] = [];
    f.input.editReply = async payload => {
      const result = await edit(payload);
      if (payload.components) {
        const normalized = JSON.parse(JSON.stringify(payload.components).replaceAll(
          'attachment://linkedin-7500720890129756160.mp4',
          'https://cdn.discordapp.com/ephemeral-attachments/123456789012345678/223456789012345678/linkedin-7500720890129756160.mp4?ex=1'));
        f.response.components = normalized.map((c: unknown) => ({ toJSON: () => c }));
      }
      return result;
    };
    await execute(f.interaction, articleConfig, { lookupArticle: async source => linkedInPost(source),
      diagnostics: diagnosticsStub({ outcomes }) });
    assert.equal(f.events.find(event => event.name === 'defer')!.payload.flags, MessageFlags.Ephemeral);
    assert.deepEqual(outcomes, ['confirmed']);
    assert.match(JSON.stringify(f.response.components.map(c => c.toJSON())), /ephemeral-attachments/);
    assert(!f.events.some(event => JSON.stringify(event.payload.components ?? []).includes('could not be confirmed')));
  }
});

test('manual video panels revoke media when source, settings or cancellation change during publish', async () => {
  for (const kind of ['source', 'preferences', 'cancelled']) {
    const f = command(LINKEDIN_URL, true), edit = f.input.editReply, controller = new AbortController();
    let preferences: ServerPreferences = {};
    const change = () => {
      if (kind === 'source') f.input.targetMessage.content += ' edited';
      if (kind === 'preferences') preferences = { platforms: { articles: false } };
      if (kind === 'cancelled') controller.abort();
    };
    f.input.editReply = async payload => {
      const result = await edit(payload);
      if (payload.components) f.response.components = payload.components.map((c: any) => ({ toJSON: () => c.toJSON?.() ?? c }));
      if (payload.files?.length) change();
      return result;
    };
    await execute(f.interaction, articleConfig, { lookupArticle: async source => linkedInPost(source), signal: controller.signal,
      serverPreferences: () => preferences });
    const last = f.events.filter(event => event.name === 'edit').at(-1)!.payload;
    assert.equal(last.flags, MessageFlags.IsComponentsV2, kind);
    assert.deepEqual(last.attachments, [], kind);
    assert.doesNotMatch(JSON.stringify(last.components), /attachment:\/\/linkedin-/, kind);
    assert.equal(last.content, null);
  }
});

const TRUTH_URL = 'https://truthsocial.com/@realDonaldTrump/117497314507062631';
test('manual refusals give current guidance without inviting credentials or an age override', async () => {
  for (const context of [false, true]) {
    const match = command('https://leetify.com/public/match-details/0a1b2c3d-1111-4222-8333-444455556666', context);
    await execute(match.interaction, { ...config, rewritePlatforms: ['articles'] }, { lookupArticle: async () => null });
    assert.match(match.events.at(-1)!.payload.content, /check access with \/leetify.*Never send a key/);
    const album = command('https://www.erome.com/a/Synthetic01', context);
    Object.assign(album.input.channel, { nsfw: false });
    await execute(album.interaction, { ...config, rewritePlatforms: ['erome'] }, {
      serverPreferences: () => ({ eromeChannels: 'all' }), prepareErome: async () => assert.fail('no media request') });
    assert.match(album.events.at(-1)!.payload.content, /age-restricted server channel or a thread in one/);
    assert.doesNotMatch(album.events.at(-1)!.payload.content, /erome_channels/);
  }
});

test('Leetify manual slash and Apps fixes show the match card', async () => {
  const id = '0a1b2c3d-1111-4222-8333-444455556666', url = `https://leetify.com/public/match-details/${id}/overview`;
  for (const context of [false, true]) {
    const f = communityCommand(url, context);
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], leetifyKey: () => 'synthetic-key', connect: async () =>
      new Response(JSON.stringify({ id, finished_at: '2026-12-20T05:32:10.000Z', data_source: 'faceit', map_name: 'de_nuke',
        team_scores: [{ team_number: 2, score: 13 }, { team_number: 3, score: 8 }], stats: [2, 3].map(team => ({ initial_team_number: team,
          name: '@everyone', total_kills: 20, total_deaths: 10, total_assists: 5, dpr: 90, leetify_rating: 0.05 })) }),
      { headers: { 'content-type': 'application/json' } }) });
    await execute(f.interaction, articleConfig, { lookupArticle, serverPreferences: () => ({}) });
    const card = sentCards(f)[0];
    assert.equal(card.title, 'Nuke · 13–8 · FACEIT');
    assert.equal(card.url, url);
    assert(blockTexts(f)[0].startsWith(`**Leetify** [Match](<${url}>)\n### Nuke · 13–8 · FACEIT\n`));
  }
});
test('Mastodon manual slash and Apps cards preserve sources and follow Articles eligibility', async () => {
  const url = 'https://hachyderm.io/@hachyderm/116081447576381423';
  for (const context of [false, true]) for (const scenario of ['public', 'sensitive', 'disabled'] as const) {
    const f = communityCommand(url, context);
    let calls = 0;
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: async () => {
      calls++;
      return new Response(JSON.stringify({ id: '116081447576381423', url, visibility: 'public', sensitive: scenario === 'sensitive',
        spoiler_text: '', reblog: null, account: { acct: 'hachyderm' }, content: '<p>Hello @everyone</p>',
        media_attachments: [{ type: 'image', url: 'https://media.hachyderm.io/media/photo.png' }] }),
      { headers: { 'content-type': 'application/json' } });
    } });
    await execute(f.interaction, articleConfig, { lookupArticle,
      serverPreferences: () => ({ platforms: { articles: scenario !== 'disabled' } }) });
    assert.equal(calls, scenario === 'disabled' ? 0 : 1);
    const published = f.events.find(event => event.name === 'edit' && event.payload.embeds?.length)?.payload;
    assert.equal(Boolean(published), scenario === 'public');
    if (published) {
      assert.deepEqual(published.allowedMentions.parse, []);
      assert.equal(sentCards(f)[0].url, url);
      assert.doesNotMatch(sentCards(f)[0].description!, /@everyone/);
      assert(blockTexts(f)[0].startsWith(`**hachyderm** @\u200bhachyderm@\u200bhachyderm.io [Post](<${url}>)\nHello @\u200beveryone`), blockTexts(f)[0]);
    }
  }
});
const truthImage = 'https://static-assets-1.truthsocial.com/tmtg:prime-ts-assets/media_attachments/files/117/497/original/d2c8ca4d0b00e832.jpg';
const truthPost = (source: string): ArticlePreview => ({ source, url: source, title: 'Truth Social post', publisher: 'Truth Social', truthSocial: {
  url: source, author: { name: 'Donald J. Trump', handle: 'realDonaldTrump' }, text: 'Hello', image: truthImage, video: false, mediaCount: 1,
  files: [{ name: 'truth-117497314507062631.jpg', url: truthImage, data: new Uint8Array([1, 2, 3]) }] } });

test('manual Truth Social videos use the shared panel in slash and Apps commands with poster fallback without Attach Files', async () => {
  const videoUrl = 'https://static-assets-1.truthsocial.com/media/movie.mp4';
  for (const context of [false, true]) for (const canAttach of [false, true]) {
    const f = command(TRUTH_URL, context), edit = f.input.editReply;
    if (!canAttach) f.input.appPermissions = new PermissionsBitField(0n);
    f.input.editReply = async payload => {
      const result = await edit(payload);
      if (payload.components) f.response.components = payload.components.map((c: any) => ({ toJSON: () => c.toJSON?.() ?? c }));
      return result;
    };
    await execute(f.interaction, articleConfig, { lookupArticle: async source => ({ ...truthPost(source), truthSocial: {
      ...truthPost(source).truthSocial!, video: true, videoUrl,
      files: [{ name: 'truth-117497314507062631.mp4', url: videoUrl, data: new Uint8Array([1, 2, 3]) }] } }) });
    const published = f.events.find(event => event.name === 'edit' && (event.payload.files?.length || event.payload.embeds?.length))!.payload;
    if (canAttach) {
      assert.equal(published.flags, MessageFlags.IsComponentsV2);
      assert.match(JSON.stringify(published.components), /attachment:\/\/truth-117497314507062631.mp4/);
      assert.match(JSON.stringify(f.response.components.map(c => c.toJSON())), /truth-117497314507062631.mp4/);
    } else {
      assert.equal(published.flags, undefined);
      assert.equal(published.files?.length ?? 0, 0);
      assert.deepEqual(published.embeds[0].image, { url: truthImage });
      assert.match(published.embeds[0].description, /Play video/);
    }
  }
});

test('manual article videos above the interaction upload limit publish only the poster and Play video card', async () => {
  const truthVideo = 'https://static-assets-1.truthsocial.com/media/movie.mp4';
  for (const provider of ['linkedin', 'truth']) for (const context of [false, true]) {
    const url = provider === 'linkedin' ? LINKEDIN_URL : TRUTH_URL;
    const poster = provider === 'linkedin'
      ? 'https://media.licdn.com/dms/image/v2/D4E10AQGwmDk6ncG1cg/videocover-high/B4EaBfptUzG4Ao-/0/1788311167342?e=2147483647&v=beta&t=synthetic'
      : truthImage;
    const f = communityCommand(url, context);
    f.input.attachmentSizeLimit = 10 * 1024 * 1024;
    const outcomes: DeliveryOutcome[] = [];
    await execute(f.interaction, articleConfig, { diagnostics: diagnosticsStub({ outcomes }), lookupArticle: async source => {
      const data = new Uint8Array(12 * 1024 * 1024);
      return provider === 'linkedin' ? { ...linkedInPost(source), linkedIn: { ...linkedInPost(source).linkedIn!, image: poster,
        files: [{ ...linkedInPost(source).linkedIn!.files![0], data }] } } : { ...truthPost(source), truthSocial: {
        ...truthPost(source).truthSocial!, video: true, videoUrl: truthVideo,
        files: [{ name: 'truth-117497314507062631.mp4', url: truthVideo, data }] } };
    } });
    assert(!f.events.some(event => event.payload.files?.length), `${provider}/${context}: no upload attempt`);
    const published = f.events.find(event => event.payload.embeds?.length)!.payload;
    const card = published.embeds[0].toJSON?.() ?? published.embeds[0];
    assert.deepEqual(card.image, { url: poster });
    assert.match(card.description, /Play video/);
    assert(card.description.includes(provider === 'linkedin' ? linkedInVideo : truthVideo));
    assert.deepEqual(outcomes, ['confirmed']);
    assert.doesNotMatch(f.response.content, /could not be confirmed/);
  }
});

test('private slash and Apps image cards confirm ephemeral Discord uploads', async () => {
  for (const context of [false, true]) {
    const f = communityCommand(TRUTH_URL, context), edit = f.input.editReply;
    f.input.memberPermissions = new PermissionsBitField(0n);
    const outcomes: DeliveryOutcome[] = [];
    f.input.editReply = async payload => {
      const result = await edit(payload);
      const card = f.response.embeds[0]?.toJSON();
      if (card?.image?.url?.startsWith('attachment://')) f.response.embeds = [{ toJSON: () => ({ ...card, image: {
        url: 'https://media.discordapp.net/ephemeral-attachments/123456789012345678/223456789012345678/truth-117497314507062631.jpg?ex=1',
      } }) }];
      return result;
    };
    await execute(f.interaction, articleConfig, { lookupArticle: async source => truthPost(source),
      diagnostics: diagnosticsStub({ outcomes }) });
    assert.equal(f.events.find(event => event.name === 'defer')!.payload.flags, MessageFlags.Ephemeral);
    assert.deepEqual(outcomes, ['confirmed']);
    const block = f.events.at(-1)!.payload;
    assert.equal(block.flags, MessageFlags.IsComponentsV2);
    assert.match(JSON.stringify(block.components), /"url":"attachment:\/\/truth-117497314507062631\.jpg"/);
    assert.deepEqual(block.files.map((file: AttachmentBuilder) => file.name), ['truth-117497314507062631.jpg'], 'the block brings the image it shows');
  }
});

test('manual Truth Social cards upload their image, confirm at the Discord CDN address and drop the upload when unconfirmed', async () => {
  const cdn = 'https://cdn.discordapp.com/attachments/123456789012345678/223456789012345678/truth-117497314507062631.jpg?ex=1';
  for (const scenario of ['confirmed', 'unconfirmed', 'no-attach'] as const) {
    const f = communityCommand(TRUTH_URL), edit = f.input.editReply;
    Object.assign(f.response, { attachments: new Collection() });
    if (scenario === 'no-attach') f.input.appPermissions = new PermissionsBitField(0n);
    f.input.editReply = async payload => {
      const result = await edit(payload);
      const card = f.response.embeds[0]?.toJSON();
      if (card?.image?.url?.startsWith('attachment://')) f.response.embeds = [{ toJSON: () => ({ ...card,
        ...(scenario === 'unconfirmed' ? { title: 'Wrong post' } : {}), image: { url: cdn } }) }];
      return result;
    };
    await execute(f.interaction, articleConfig, { lookupArticle: async source => truthPost(source) });
    const published = f.events.find(event => event.name === 'edit' && event.payload.embeds?.length)!.payload;
    const image = published.embeds[0].toJSON?.().image?.url ?? published.embeds[0].image?.url;
    if (scenario === 'no-attach') {
      assert.equal(image, truthImage);
      assert.equal(published.files?.length ?? 0, 0);
    } else {
      assert.equal(image, 'attachment://truth-117497314507062631.jpg');
      assert.deepEqual(published.files.map((file: AttachmentBuilder) => file.name), ['truth-117497314507062631.jpg']);
    }
    if (scenario === 'unconfirmed') {
      assert.match(f.response.content, /preview could not be confirmed/);
      assert.deepEqual(f.events.at(-1)?.payload.attachments, [], 'the hidden upload is removed with its card');
    } else assert.doesNotMatch(f.response.content, /could not/, scenario);
  }
});

test('manual article source edits, deletions, shutdown and preference changes prevent publication', async () => {
  for (const kind of ['edited', 'deleted', 'cancelled', 'preferences'] as const) {
    const f = communityCommand(ARTICLE_URL, true), controller = new AbortController();
    let preferences: ServerPreferences = {};
    f.input.appPermissions.add(PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory);
    Object.assign(f.input.targetMessage, { channel: f.input.channel, fetch: async () => {
      if (kind === 'deleted') throw Error('Unknown Message');
      return f.input.targetMessage;
    } });
    await execute(f.interaction, articleConfig, { signal: controller.signal, serverPreferences: () => preferences,
      lookupArticle: async source => {
        if (kind === 'edited') f.input.targetMessage.content += ' edited';
        if (kind === 'cancelled') controller.abort();
        if (kind === 'preferences') preferences = { platforms: { articles: false } };
        return articlePost(source);
      } });
    assert.equal(f.response.embeds.length, 0, kind);
    assert.match(f.response.content, /original (?:post )?is unchanged/i, kind);
    assert.deepEqual(originalControls(f), [ARTICLE_URL]);
  }
});

test('manual article source and settings changes during publication or the top comment edit remove stale cards', async () => {
  for (const kind of ['source', 'preferences', 'cancelled'] as const) for (const phase of ['publish', 'comment']) {
    const url = phase === 'publish' ? ARTICLE_URL : LINKEDIN_URL, f = communityCommand(url, true), controller = new AbortController();
    let preferences: ServerPreferences = { replies: true };
    const change = () => {
      if (kind === 'source') f.input.targetMessage.content += ' edited';
      if (kind === 'preferences') preferences = { platforms: { articles: false } };
      if (kind === 'cancelled') controller.abort();
    };
    const edit = f.input.editReply;
    let edited = false;
    f.input.editReply = async payload => {
      const result = await edit(payload);
      const comment = /Top comment/.test(JSON.stringify(payload.components));
      if (!edited && (comment || payload.embeds?.length) && comment === (phase === 'comment')) { edited = true; change(); }
      return result;
    };
    await execute(f.interaction, articleConfig, { signal: controller.signal, serverPreferences: () => preferences,
      lookupArticle: async source => phase === 'publish' ? articlePost(source) : { source, url: linkedInPermalink, title: 'LinkedIn post',
        publisher: 'LinkedIn', linkedIn: { url: linkedInPermalink, author: { name: 'RTX' }, text: 'Ready?', imageCount: 0 },
        topComment: { name: 'Lin', text: 'Well said', likes: 2 } } });
    assert.equal(edited, true, `${kind}/${phase}`);
    assert.equal(f.response.embeds.length, 0, `${kind}/${phase}`);
    assert.match(f.response.content, /(?:settings changed|source changed)/i, `${kind}/${phase}`);
    assert.deepEqual(originalControls(f), [url]);
  }
});


test('manual tracking aliases publish one verified article card while preserving every original control', async () => {
  const sources = [ARTICLE_URL + '?utm_source=first', ARTICLE_URL + '?utm_source=second'];
  for (const context of [false, true]) {
    const f = communityCommand(sources.join(' '), context), observed: PreviewResult[] = [];
    await execute(f.interaction, articleConfig, {
      lookupArticle: async source => ({ ...articlePost(source), url: ARTICLE_URL }),
      observePreview: (expected, result) => { assert.equal(expected.length, 2); observed.push(result); },
    });
    assert.equal(sentCards(f).length, 1);
    assert.equal(sentCards(f)[0].url, ARTICLE_URL);
    assert.deepEqual(originalControls(f), sources);
    assert.deepEqual(observed.map(result => result.ok), [true]);
    assert.doesNotMatch(f.response.content, /could not/);
  }
});

test('manual articles with conflicting canonical metadata publish no cards and retain both source controls', async () => {
  const sources = [ARTICLE_URL + '?utm_source=first', ARTICLE_URL + '?utm_source=second'];
  const f = communityCommand(sources.join(' '), true);
  await execute(f.interaction, articleConfig, {
    lookupArticle: async source => ({ ...articlePost(source), url: ARTICLE_URL,
      ...(source === sources[1] ? { title: 'Conflicting article' } : {}) }),
    observePreview: () => assert.fail('Conflicting cards must never reach verification'),
  });
  assert.equal(f.response.embeds.length, 0);
  assert.match(f.response.content, /page preview could not be verified/);
  assert.deepEqual(originalControls(f), sources);
  assert.equal(f.input.targetMessage.content, sources.join(' '));
});


test('manual slash and Apps fixes ignore automatic role exclusions without looking up members', async () => {
  for (const context of [false, true]) {
    const f = command('https://x.com/public/status/20', context);
    await execute(f.interaction, config, { serverPreferences: () => ({ excludedRoleIds: [REQUESTER] }) });
    assert.match(f.response.content, /fixupx\.com/);
    assert(f.events.some(event => event.name === 'edit'));
    assert.deepEqual(f.events.at(-1)!.payload.allowedMentions, { parse: [] });
  }
});

test('manual slash and context fixes leave source embeds untouched when Reply suppression is enabled', async () => {
  for (const context of [false, true]) {
    const f = command(undefined, context), preview = previewChecks(f);
    let suppressed = 0;
    Object.assign(f.input.targetMessage, { suppressEmbeds: async () => { suppressed++; } });
    await execute(f.interaction, config, { ...preview.dependencies,
      serverPreferences: () => ({ mode: 'reply', replySuppressEmbeds: true }) });
    assert.equal(suppressed, 0);
    assert(preview.checks.length > 0);
    assert.match(f.response.content, /fixupx\.com/);
  }
});


test('Pixiv slash and Apps fixes in guild and user contexts share ordered eligible galleries with no source mutation', async () => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { id, source, photo, metadata, pages } = await import('./fixtures/pixiv');
  for (const context of [false, true]) for (const guild of [false, true]) for (const count of [1, 12]) {
    const f = command(`https://pixiv.net/ja/artworks/${id}?tracking=1`, context);
    f.input.guildId = guild ? 'guild' : null;
    let calls = 0;
    const lookupArticle = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async options => {
      calls++; return new Response(JSON.stringify(options.path?.endsWith('/pages') ? pages(count) : metadata({ pageCount: count })),
        { headers: { 'content-type': 'application/json' } });
    } });
    await execute(f.interaction, { ...config, rewritePlatforms: ['pixiv'] }, { lookupArticle });
    assert.equal(calls, 2);
    const cards = f.response.embeds.map(embed => embed.toJSON());
    assert.deepEqual(cards.map(card => card.image?.url), Array.from({ length: Math.min(count, 4) }, (_, i) => photo(i)));
    assert(cards.every(card => card.url === source));
    assert.equal(cards[0].author?.name, 'Jane_Doe - Artist (she/her)');
    if (count > 4) assert.match(cards[0].footer!.text, /Showing 4\/12 images/);
  }
});

test('Pixiv manual disabled restricted unavailable and unsupported artwork cannot publish any media', async () => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { source, metadata } = await import('./fixtures/pixiv');
  for (const context of [false, true]) for (const scenario of ['disabled', 'restricted', 'unavailable', 'ugoira', 'profile']) {
    const f = command(scenario === 'profile' ? 'https://www.pixiv.net/users/1' : source, context);
    let calls = 0;
    const lookupArticle = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async () => {
      calls++; return scenario === 'unavailable' ? new Response(null, { status: 404 }) : new Response(JSON.stringify(metadata({
        ...(scenario === 'restricted' ? { xRestrict: 1 } : { illustType: 2 }),
      })), { headers: { 'content-type': 'application/json' } });
    } });
    await execute(f.interaction, { ...config, rewritePlatforms: ['articles', 'pixiv'] }, { lookupArticle,
      serverPreferences: () => ({ platforms: { pixiv: scenario !== 'disabled' } }) });
    assert.equal(calls, scenario === 'disabled' || scenario === 'profile' ? 0 : 1);
    assert.deepEqual(f.response.embeds, []);
  }
});
