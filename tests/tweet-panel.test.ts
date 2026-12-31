import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Collection, MessageType } from 'discord.js';
import { RepostRegistry } from '../src/services/RepostRegistry';
import { ReplyThreads, REPLY_PAGE_MARKER } from '../src/services/ReplyThreads';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, test, type TestContext } from 'node:test';
import { Client, ComponentType, Events, MessageFlags, PermissionFlagsBits, PermissionsBitField,
  type APIMessageTopLevelComponent, type ChatInputCommandInteraction, type Message, type MessageCreateOptions } from 'discord.js';
import { execute } from '../src/commands/fix';
import { createXReplies } from '../src/services/XReplies';
import type { Config } from '../src/config';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { repostControls } from '../src/services/RepostPresentation';
import { formatTweetStatCounts, formatTweetStats, formatVideoDuration, panelLead, tweetPanelComponents, tweetPanelMedia, tweetPanelFallback, tweetPanelPosterFallback, panelMediaReady, panelMediaFailed, panelMediaServed, MEDIA_PROBE_TIMEOUT } from '../src/services/TweetPanel';
import type { ExpectedPreview, PreviewResult } from '../src/services/PreviewRecovery';
import { translationEmbeds, tweetPostPanel } from '../src/services/TweetPresentation';
import type { TweetLookup, TweetMedia, TweetTranslation } from '../src/services/TweetTranslation';
import { botMessage, commandInteraction, createForbidden, repostSource, sendableChannel, type InteractionEvent } from './support/discord';

const BOT = '1491240385031311470', CHANNEL = '123456789012345678', SHARER = '777777777777777777';
const SOURCE = 'https://x.com/ArcoCunnivoro/status/2124451245704261749';
const VIDEO = 'https://video.twimg.com/amplify_video/2124369/vid/avc1/720x1280/clip.mp4?tag=14';
const PHOTO = 'https://pbs.twimg.com/media/GxPhoto.jpg';
const AVATAR = 'https://pbs.twimg.com/profile_images/1/avatar_normal.jpg';

// The reported shape: an English post without media quoting a Chinese post with a video and a photo.
const QUOTED: TweetTranslation = {
  text: 'The translated quote.', language: 'Chinese', url: 'https://x.com/pokgaii/status/2124369266476790267',
  author: { name: 'Pokgai', url: 'https://x.com/pokgaii', handle: 'pokgaii' }, photos: [PHOTO],
  media: [{ type: 'video', url: VIDEO, width: 720, height: 1280 }, { type: 'photo', url: PHOTO }],
  hasMedia: true, hasVideo: true,
};
const TWEET: TweetTranslation = {
  text: 'The outer post.', language: 'English', url: SOURCE,
  author: { name: 'Arco', url: 'https://x.com/ArcoCunnivoro', icon_url: AVATAR, handle: 'ArcoCunnivoro' },
  photos: [], media: [], hasMedia: false, hasVideo: false, quote: QUOTED,
};

const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());

type Component = { type: number; content?: string; components?: Component[]; items?: { media: Record<string, unknown> }[];
  accessory?: { media: { url: string } }; accent_color?: number };

/** Gallery items as Discord reports them once fetched; `kind` overrides the content type of every item. */
function loaded(components: readonly unknown[], kind?: string): unknown[] {
  const fill = (component: Component): Component => component.type === ComponentType.MediaGallery
    ? { ...component, items: component.items!.map(item => ({ ...item, media: { ...item.media, proxy_url: 'https://media.discordapp.net/x',
      loading_state: 2, content_type: kind ?? (String(item.media.url).startsWith('https://video.') ? 'video/mp4' : 'image/jpeg') } })) }
    : component.type === ComponentType.Container ? { ...component, components: component.components!.map(fill) } : component;
  return (components as Component[]).map(fill);
}

/** Gallery items as Discord reports them before it marks them loaded: a proxy address, loading state 1, no type yet. */
function proxying(components: readonly unknown[], change: (media: Record<string, unknown>) => Record<string, unknown> = media => media): unknown[] {
  const fill = (component: Component): Component => component.type === ComponentType.MediaGallery
    ? { ...component, items: component.items!.map(item => ({ ...item, media: change({ ...item.media, loading_state: 1,
      proxy_url: `https://images-ext-1.discordapp.net/external/k/https/${String(item.media.url).replace(/^https:\/\//, '')}` }) })) }
    : component.type === ComponentType.Container ? { ...component, components: component.components!.map(fill) } : component;
  return (components as Component[]).map(fill);
}

type Probe = { url: string; method?: string; redirect?: string; signal: boolean };
/** A media proxy that serves each item as its kind, recording every request; `answer` overrides the response. */
function mediaProxy(answer?: (url: string) => Response | Promise<Response>) {
  const requests: Probe[] = [];
  const probe = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, method: init?.method, redirect: init?.redirect, signal: init?.signal instanceof AbortSignal });
    return answer ? answer(url) : new Response(null, { status: 200,
      headers: { 'content-type': url.includes('/video.twimg.com/') ? 'video/mp4' : 'image/jpeg' } });
  }) as typeof fetch;
  return { probe, requests };
}

const texts = (components: readonly unknown[]): string[] => (components as Component[]).flatMap(component =>
  component.type === ComponentType.TextDisplay ? [component.content!]
    : component.components ? texts(component.components) : []);

test('a quoted video post becomes one block with its author, translated text and every media item', () => {
  const block = tweetPanelComponents(TWEET, '> **Shared by <@1>**') as unknown as Component[];
  assert(block);
  assert.equal(block.length, 2);
  assert.deepEqual(block[0], { type: ComponentType.TextDisplay, content: '> **Shared by <@1>**' });
  const container = block[1];
  assert.equal(container.type, ComponentType.Container);
  assert.equal(container.accent_color, 0x637dff);
  const [section, quote, gallery] = container.components!;
  assert.equal(section.type, ComponentType.Section);
  assert.equal(section.accessory!.media.url, AVATAR);
  assert.equal(section.components![0].content, '**Arco** @ArcoCunnivoro [Post](<https://x.com/ArcoCunnivoro/status/2124451245704261749>)\nThe outer post.');
  assert.equal(quote.content, '> Quoting **Pokgai** @pokgaii [Post](<https://x.com/pokgaii/status/2124369266476790267>)\n' +
    '> The translated quote.\n> -# Translated from Chinese');
  assert.deepEqual(gallery, { type: ComponentType.MediaGallery, items: [
    { media: { url: VIDEO }, description: 'Video from the post.' }, { media: { url: PHOTO }, description: 'Photo from the post.' }] });
  // The block is the whole post: no rewritten link may unfurl a second card beside it.
  assert.doesNotMatch(JSON.stringify(block), /fixupx|vxtwitter|fxtwitter/);
});

const GIF_MP4 = 'https://video.twimg.com/tweet_video/HamSz-Ywa_Y.mp4', GIF = 'https://gif.fxtwitter.com/tweet_video/HamSz-Ywa_Y.gif';
const GIF_TWEET: TweetTranslation = { ...TWEET, quote: undefined, media: [{ type: 'gif', url: GIF_MP4 }, { type: 'photo', url: PHOTO }], hasMedia: true, hasVideo: true };

test('an X GIF is shown as a real GIF and is ready only when Discord loaded an image', () => {
  const media = tweetPanelMedia(GIF_TWEET)!, block = tweetPanelComponents(GIF_TWEET, '')!;
  assert.deepEqual(media, [{ type: 'gif', url: GIF }, { type: 'photo', url: PHOTO }]);
  assert.match(JSON.stringify(block), /"url":"https:\/\/gif\.fxtwitter\.com\/tweet_video\/HamSz-Ywa_Y\.gif"\},"description":"GIF from the post\."/);
  const typed = (content_type: string) => ({ components: proxying(block, item => ({ ...item, loading_state: 2, content_type: item.url === GIF ? content_type : 'image/jpeg' })) });
  assert.equal(panelMediaReady(typed('image/gif'), media), true); assert.equal(panelMediaReady(typed('video/mp4'), media), false);
  // Anything but X's own GIF address keeps the file it has.
  for (const item of [{ type: 'video', url: GIF_MP4 }, { type: 'gif', url: 'https://video.twimg.com/other/clip.mp4' }, { type: 'gif', url: 'https://video.twimg.com/tweet_video/a/b.mp4' }] as TweetMedia[]) {
    assert.deepEqual(tweetPanelMedia({ ...GIF_TWEET, media: [item] }), [item]);
  }
});

test('the fallback block shows a GIF as X\'s own MP4, and exists only when it would differ', () => {
  const fallback = tweetPanelFallback(GIF_TWEET, '')!;
  assert.deepEqual(fallback.media, GIF_TWEET.media); assert.match(JSON.stringify(fallback.components), /tweet_video\/HamSz-Ywa_Y\.mp4/);
  assert.doesNotMatch(JSON.stringify(fallback.components), /gif\.fxtwitter/);
  assert.equal(tweetPanelFallback(TWEET, ''), null);
  assert.deepEqual(tweetPanelFallback(LONG_TWEET, ''), tweetPanelPosterFallback(LONG_TWEET, ''));
});

for (const mode of ['automatic', 'manual'] as const) test(`${mode}: a GIF Discord cannot load is switched in place to X's MP4`, async () => {
  const answer = (components: APIMessageTopLevelComponent[]) => JSON.stringify(components).includes(GIF)
    ? proxying(components, item => ({ ...item, loading_state: 3 })) : loaded(components);
  let last: string;
  if (mode === 'automatic') {
    const f = automatic({ ready: false, translate: false, lookup: async () => GIF_TWEET });
    const emit = (id: string, components: APIMessageTopLevelComponent[]) => f.client.emit(Events.Raw, { t: 'MESSAGE_UPDATE',
      d: { id, channel_id: CHANNEL, author: { id: BOT }, components: answer(components) } });
    const send = f.source.channel.send, edit = f.replacement.edit;
    f.source.channel.send = async (payload: MessageCreateOptions) => { const sent = await send(payload); emit(sent.id, published(payload) as APIMessageTopLevelComponent[]); return sent; };
    f.replacement.edit = async (payload: { components: APIMessageTopLevelComponent[] }) => { const edited = await edit(payload); emit(edited.id, payload.components); return edited; };
    await f.run();
    assert.equal(f.sends.length, 1, 'no native card'); assert.match(JSON.stringify(published(f.sends[0])), /HamSz-Ywa_Y\.gif/);
    last = JSON.stringify(f.edits.at(-1));
  } else {
    const f = manual({ ready: false }), edit = f.interaction.editReply.bind(f.interaction);
    f.interaction.editReply = (async (payload: Payload) => {
      const edited = await edit(payload as never);
      if (payload.components) f.client.emit(Events.Raw, { t: 'MESSAGE_UPDATE', d: { id: edited.id, channel_id: 'channel', author: { id: BOT }, components: answer(payload.components) } });
      return edited;
    }) as typeof f.interaction.editReply;
    await execute(f.interaction, config, { lookupTweet: async () => GIF_TWEET, verifyPreview: forbidden.forbid('The MP4 block needs no native card') });
    last = JSON.stringify(f.events.filter(event => event.name === 'edit').at(-1));
  }
  assert.match(last, /tweet_video\/HamSz-Ywa_Y\.mp4/); assert.doesNotMatch(last, /gif\.fxtwitter|could not be confirmed/); assert.match(last, /linky:remove/);
});

test('with a quote, each person\'s media follows their own words', () => {
  const shown = (tweet: TweetTranslation) => (tweetPanelComponents(tweet, '') as unknown as Component[])[0].components!.map(component =>
    component.type === ComponentType.MediaGallery ? component.items!.map(item => item.media.url) : texts([component])[0].split('\n').at(-1));
  const gif: TweetMedia[] = [{ type: 'gif', url: GIF_MP4 }], photo: TweetMedia[] = [{ type: 'photo', url: PHOTO }];
  const post = (own: TweetMedia[], quoted: TweetMedia[]) => ({ ...TWEET, media: own, hasMedia: own.length > 0, quote: { ...QUOTED, language: null, media: quoted, hasMedia: quoted.length > 0 } });
  assert.deepEqual(shown(post(gif, [])), ['The outer post.', [GIF], '> The translated quote.'], 'the poster\'s media comes before the quote');
  assert.deepEqual(shown(post([], gif)), ['The outer post.', '> The translated quote.', [GIF]], 'the quoted media comes after it');
  assert.deepEqual(shown(post(gif, photo)), ['The outer post.', [GIF], '> The translated quote.', [PHOTO]]);
  assert.deepEqual(shown(post(photo, photo)), ['The outer post.', [PHOTO], '> The translated quote.'], 'a repeated photo is shown once');
  const long = tweetPanelPosterFallback(post(photo, [{ type: 'video', url: VIDEO, duration: 300, thumbnailUrl: `${PHOTO}3` }]), '')!;
  const [, , quoteText, note] = (long.components as unknown as Component[])[0].components!;
  assert.match(quoteText.content!, /\n> The translated quote\.$/);
  assert.match(note.content!, /^-# Video \(5:00\) could not play/, 'the note stays with the video it is about');
  assert.deepEqual(long.media.map(item => item.url), [PHOTO, `${PHOTO}3`]);
});

test('the block escapes author Markdown, omits off-host avatars and has no lead without one', () => {
  const tweet = { ...TWEET, author: { name: 'A *bold* [name]', url: 'https://x.com/a_b', handle: 'a_b', icon_url: 'https://evil.example/a.jpg' } };
  const block = tweetPanelComponents(tweet, '') as unknown as Component[];
  assert.equal(block.length, 1);
  const [first] = block[0].components!;
  assert.equal(first.type, ComponentType.TextDisplay, 'an avatar outside pbs.twimg.com is not shown');
  assert.equal(first.content!.split('\n')[0], `**A \\*bold\\* \\[name\\]** @a\\_b [Post](<${SOURCE}>)`);
});

test('the block abstains when its text exceeds the 4000-character component limit', () => {
  const text = 'x'.repeat(3_800);
  assert(tweetPanelComponents({ ...TWEET, text: 'x'.repeat(3_000) }, ''));
  assert.equal(tweetPanelComponents({ ...TWEET, text }, 'y'.repeat(200)), null);
});

test('panel media uses only X media hosts, every media-bearing part and at most one gallery', () => {
  assert.deepEqual(tweetPanelMedia(TWEET)?.map(item => item.url), [VIDEO, PHOTO]);
  const swap = (media: TweetMedia[]) => ({ ...TWEET, quote: { ...QUOTED, media } });
  assert.equal(tweetPanelMedia(swap([{ type: 'video', url: 'https://video.example/clip.mp4' }])), null);
  assert.equal(tweetPanelMedia(swap([{ type: 'photo', url: VIDEO }])), null, 'a photo must come from pbs.twimg.com');
  assert.equal(tweetPanelMedia(swap([{ type: 'video', url: 'http://video.twimg.com/clip.mp4' }])), null);
  assert.equal(tweetPanelMedia(swap([{ type: 'video', url: 'https://video.twimg.com:8443/clip.mp4' }])), null);
  assert.equal(tweetPanelMedia(swap([{ type: 'video', url: 'https://video.twimg.com/amplify_video/1/pl/playlist.m3u8?tag=14' }])), null,
    'an HLS playlist is not a file the gallery can play');
  assert.equal(tweetPanelMedia(swap([{ type: 'gif', url: 'https://video.twimg.com/tweet_video/clip.m3u8' }])), null);
  assert.deepEqual(tweetPanelMedia(swap([{ type: 'gif', url: 'https://video.twimg.com/tweet_video/clip.mp4' }]))?.map(item => item.type), ['gif']);
  assert.equal(tweetPanelMedia({ ...TWEET, quote: { ...QUOTED, media: undefined } }), null, 'hand-built values without media keep the old path');
  assert.equal(tweetPanelMedia(swap(Array.from({ length: 11 }, (_, index) => ({ type: 'photo' as const, url: `https://pbs.twimg.com/media/${index}.jpg` })))), null);
  assert.deepEqual(tweetPanelMedia({ ...TWEET, media: [{ type: 'photo', url: PHOTO }], hasMedia: true })?.map(item => item.url), [PHOTO, VIDEO],
    'a photo repeated in the quote appears once');
});

test('panel readiness requires every item fetched as its kind, in a container or at the top level', () => {
  const block = tweetPanelComponents(TWEET, '')!;
  const media = tweetPanelMedia(TWEET)!;
  assert.equal(panelMediaReady({ components: block }, media), false, 'unfetched items carry no proxy address');
  assert.equal(panelMediaReady({ components: loaded(block) }, media), true);
  assert.equal(panelMediaReady({ components: loaded(block, 'text/html') }, media), false);
  assert.equal(panelMediaReady({ components: loaded(block, 'image/jpeg') }, media), false, 'a video must load as video');
  const loading = JSON.parse(JSON.stringify(loaded(block)).replace('"loading_state":2', '"loading_state":1'));
  assert.equal(panelMediaReady({ components: loading }, media), false);
  const gallery = (loaded(block) as Component[])[0].components!.at(-1)!;
  assert.equal(panelMediaReady({ components: [gallery] }, media), true);
  assert.equal(panelMediaReady({ components: [{ ...gallery, items: gallery.items!.slice(1) }] }, media), false, 'every item is required');
  assert.equal(panelMediaReady({ components: loaded(block) }, []), false);
});

test('a proxy probe confirms items Discord has not marked loaded, only on Discord proxy hosts and as each kind', async () => {
  const block = tweetPanelComponents(TWEET, '')!;
  const media = tweetPanelMedia(TWEET)!;
  const proxy = mediaProxy();
  assert.equal(await panelMediaServed({ components: proxying(block) }, media, proxy.probe), true);
  assert.deepEqual(proxy.requests.map(request => request.url), [
    'https://images-ext-1.discordapp.net/external/k/https/video.twimg.com/amplify_video/2124369/vid/avc1/720x1280/clip.mp4?tag=14',
    'https://images-ext-1.discordapp.net/external/k/https/pbs.twimg.com/media/GxPhoto.jpg']);
  assert(proxy.requests.every(request => request.method === 'HEAD' && request.redirect === 'error' && request.signal));
  assert.equal(MEDIA_PROBE_TIMEOUT, 5_000);

  const loadedOnly = mediaProxy();
  assert.equal(await panelMediaServed({ components: loaded(block) }, media, loadedOnly.probe), true);
  assert.deepEqual(loadedOnly.requests, [], 'items Discord already marked loaded need no request');

  const untouched = async (components: unknown[], why: string) => {
    const check = mediaProxy();
    assert.equal(await panelMediaServed({ components }, media, check.probe), false, why);
    assert.deepEqual(check.requests, [], `${why}: no request`);
  };
  await untouched(block, 'no proxy address yet');
  await untouched(proxying(block, item => ({ ...item, loading_state: 3 })), 'Discord marked an item not found');
  for (const address of ['https://proxy.example/external/k', 'http://images-ext-1.discordapp.net/external/k',
    'https://images-ext-1.discordapp.net:8443/external/k', 'https://user:pass@media.discordapp.net/external/k',
    'https://images-ext-1.discordapp.net.example/external/k', 'https://cdn.discordapp.com/external/k', 'not a URL'])
    await untouched(proxying(block, item => ({ ...item, proxy_url: address })), address);
  const gallery = (proxying(block) as Component[])[0].components!.at(-1)!;
  await untouched([{ ...gallery, items: gallery.items!.slice(1) }], 'a missing item');
  assert.equal(await panelMediaServed({ components: proxying(block) }, [], mediaProxy().probe), false);

  const media2 = mediaProxy(() => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } }));
  assert.equal(await panelMediaServed({ components: proxying(block) }, media, media2.probe), false, 'a video must be served as video');
  for (const [why, answer] of [
    ['not found', (url: string) => new Response(null, { status: 404,
      headers: { 'content-type': url.includes('/video.twimg.com/') ? 'video/mp4' : 'image/jpeg' } })],
    ['a page', () => new Response(null, { status: 200, headers: { 'content-type': 'text/html' } })],
    ['no type', () => new Response(null, { status: 200 })],
    ['a network failure', () => Promise.reject(new TypeError('fetch failed'))],
  ] as const) assert.equal(await panelMediaServed({ components: proxying(block) }, media, mediaProxy(answer).probe), false, why);

  const mixed = mediaProxy();
  const partly = proxying(loaded(block), item => String(item.url).startsWith('https://video.') ? { ...item, content_type: undefined } : { ...item, loading_state: 2 });
  assert.equal(await panelMediaServed({ components: partly }, media, mixed.probe), true);
  assert.equal(mixed.requests.length, 1, 'only the unconfirmed item is requested');
});

test('the lead keeps the sharer words without the post link', () => {
  assert.equal(panelLead(SOURCE), '');
  assert.equal(panelLead(`Look ${SOURCE}`), 'Look');
  assert.equal(panelLead(`Look at ${SOURCE} wow`), 'Look at wow');
  assert.equal(panelLead(`${SOURCE}\n\n\n\nso good`), 'so good');
  assert.equal(panelLead(`See ${SOURCE}.`), 'See');
  assert.equal(panelLead(`Read [this](${SOURCE}) now`), 'Read now');
});


// An English post with one photo of its own: the commonest shape, which used to keep the native fixupx card.
const PHOTO_POST: TweetTranslation = {
  text: 'An English photo post.', language: null, url: SOURCE,
  author: { name: 'Arco', url: 'https://x.com/ArcoCunnivoro', icon_url: AVATAR, handle: 'ArcoCunnivoro' },
  photos: [PHOTO], media: [{ type: 'photo', url: PHOTO }], hasMedia: true, hasVideo: false,
};
const TEXT_POST: TweetTranslation = { ...PHOTO_POST, text: 'An English text post.', photos: [], media: [], hasMedia: false };
const TRANSLATED_PHOTO: TweetTranslation = { ...PHOTO_POST, text: 'The translated photo post.', language: 'Japanese' };

test('a lone X post with X-hosted media offers a block in any language; other messages keep today\'s path', async () => {
  const calls: { id: string; translate: boolean }[] = [];
  const lookup = (tweet: TweetTranslation | null): TweetLookup => async (id, { translate }) => { calls.push({ id, translate }); return tweet; };
  const fixed = SOURCE.replace('x.com', 'fixupx.com');
  assert.deepEqual(await tweetPostPanel(`Look ${SOURCE}`, ['x'], lookup(TWEET), true),
    { tweet: TWEET, media: tweetPanelMedia(TWEET), source: fixed });
  assert.deepEqual(await tweetPostPanel(SOURCE, ['x'], lookup(PHOTO_POST), false),
    { tweet: PHOTO_POST, media: [{ type: 'photo', url: PHOTO }], source: fixed }, 'a photo post without a video is one block too');
  assert.deepEqual(calls, [{ id: '2124451245704261749', translate: true }, { id: '2124451245704261749', translate: false }],
    'the translation setting is passed through; it never decides whether the post is looked up');
  calls.length = 0;
  assert.deepEqual(await tweetPostPanel(SOURCE, ['x'], lookup(TEXT_POST), true),
    { tweet: TEXT_POST, media: [], source: fixed }, 'a text-only post is one block too');
  for (const native of [{ ...TEXT_POST, nativeOnly: true as const }, { ...TEXT_POST, quote: { ...TEXT_POST, nativeOnly: true as const } }]) {
    assert.equal(await tweetPostPanel(SOURCE, ['x'], lookup(native), true), undefined, 'an article or community note keeps the native card');
  }
  assert.ok(await tweetPostPanel(SOURCE, ['x'], lookup({ ...PHOTO_POST, nativeOnly: true }), true), 'a photo post with a note stays a block');
  assert.equal(await tweetPostPanel(SOURCE, ['x'], lookup(null), true), undefined, 'a refused or failed lookup keeps the native card');
  assert.equal(await tweetPostPanel(SOURCE, ['x'], async () => { throw new Error('offline'); }, true), undefined);
  assert.equal(await tweetPostPanel(SOURCE, ['x'], lookup({ ...TWEET, quote: { ...QUOTED, media: undefined } }), true), undefined);
  calls.length = 0;
  assert.equal(await tweetPostPanel(`${SOURCE} https://x.com/b/status/3`, ['x'], lookup(TWEET), true), undefined);
  assert.equal(await tweetPostPanel(`${SOURCE} https://example.com/page`, ['x'], lookup(TWEET), true), undefined);
  assert.equal(await tweetPostPanel(`<${SOURCE}>`, ['x'], lookup(TWEET), true), undefined, 'a suppressed link stays a link');
  assert.equal(await tweetPostPanel(SOURCE, ['instagram'], lookup(TWEET), true), undefined, 'X disabled for this server');
  assert.deepEqual(calls, [], 'several links, a hidden link or a disabled platform send no lookup');
});

function automatic({ replies = undefined as boolean | undefined, ready = true, translate = true, mode = 'replace' as 'replace' | 'reply', lookup = async () => TWEET as TweetTranslation | null,
  proxied = false, probeMedia = undefined as typeof fetch | undefined,
  wiring = {} as Parameters<typeof createLinkRepostHandler>[3], source: sourceChanges = {} as Record<string, unknown>,
  verifyPreview = forbidden.forbid('A block carries its own media; no native card is checked') as
    (message: Message, expected: readonly ExpectedPreview[]) => Promise<PreviewResult> } = {}) {
  const client = new Client({ intents: [] }); Object.assign(client, { user: { id: BOT } });
  const events: string[] = [], sends: MessageCreateOptions[] = [], edits: { components?: unknown[] }[] = [], logs: unknown[][] = [];
  const lookups: { id: string; translate: boolean }[] = [];
  let components: APIMessageTopLevelComponent[] = [];
  const replacement = botMessage({
    id: '123456789012345680', channelId: CHANNEL, author: { id: BOT },
    get components() { return components.map(component => ({ toJSON: () => component })); },
    // A fresh read carries Discord's proxy addresses when `proxied`; the publish response never does here.
    fetch: async () => {
      if (proxied) { events.push('refetch block'); components = proxying(components) as APIMessageTopLevelComponent[]; }
      return replacement;
    },
    edit: async (payload: { components: APIMessageTopLevelComponent[] }) => {
      events.push('controls'); edits.push(payload); components = payload.components; return replacement;
    },
    delete: async () => { events.push('delete block'); },
  });
  // The native card that replaces an unconfirmed block is a separate message.
  const card = botMessage({
    id: '123456789012345681', channelId: CHANNEL, author: { id: BOT },
    fetch: async () => card,
    edit: async (payload: { components?: unknown[] }) => { events.push('card edit'); edits.push(payload); return card; },
    delete: async () => { events.push('delete card'); },
  });
  const source = repostSource({
    id: '123456789012345679', channelId: CHANNEL, guildId: '987654321098765432', client,
    content: `Look ${SOURCE}`, author: { id: SHARER, bot: false, username: 'sharer' },
    guild: { members: { me: { id: BOT } }, premiumTier: 0 },
    fetchReference: forbidden.forbid('A source without a reply reference must not look one up'), ...sourceChanges,
    channel: sendableChannel({
      send: async (payload: MessageCreateOptions) => {
        sends.push(payload);
        if (!(Number(payload.flags ?? 0) & MessageFlags.IsComponentsV2)) { events.push('send card'); return card; }
        events.push('send block');
        components = (payload.components ?? []).map(component => 'toJSON' in component ? component.toJSON() : component) as APIMessageTopLevelComponent[];
        if (ready) client.emit(Events.Raw, { t: 'MESSAGE_UPDATE', d: { id: replacement.id, channel_id: CHANNEL, author: { id: BOT }, components: loaded(components) } });
        else events.push('unconfirmed');
        return replacement;
      },
    }),
    delete: async () => { events.push('delete original'); },
  });
  const run = async () => {
    const handler = createLinkRepostHandler([CHANNEL], { info: (...args: unknown[]) => logs.push(args),
      warn: (...args: unknown[]) => logs.push(args), error: (...args: unknown[]) => logs.push(args) }, undefined, {
      platforms: ['x'], ...(translate ? { translateTweet: async () => TWEET } : {}),
      lookupTweet: async (id, options) => { lookups.push({ id, ...options }); return lookup(); },
      rememberRepost: async () => { events.push('ownership'); return true; }, verifyPreview,
      serverPreferences: () => ({ mode, ...(replies !== undefined ? { replies } : {}) }),
      ...(probeMedia ? { probeMedia } : {}), ...wiring,
    });
    try { await handler(source as unknown as Message); } finally { await client.destroy(); }
  };
  return { client, events, sends, edits, logs, lookups, replacement, source, run };
}

/** Let an unconfirmed block's 10 s media wait expire under mocked timers. */
async function expireBlockWait(t: TestContext, events: readonly string[], pending: Promise<unknown>) {
  for (let turn = 0; turn < 50 && !events.includes('unconfirmed'); turn++) await new Promise(resolve => setImmediate(resolve));
  for (let turn = 0; turn < 40; turn++) { t.mock.timers.tick(10_000); await new Promise(resolve => setImmediate(resolve)); }
  await pending;
}

const published = (payload: MessageCreateOptions) =>
  (payload.components ?? []).map(component => 'toJSON' in component ? component.toJSON() : component) as unknown[];

test('automatic repost of a translated video post sends one confirmed block and keeps it with Remove', async () => {
  const f = automatic();
  await f.run();
  assert.deepEqual(f.events, ['send block', 'ownership', 'delete original', 'controls']);
  assert.deepEqual(f.lookups, [{ id: '2124451245704261749', translate: true }]);
  const [sent] = f.sends;
  assert.equal(sent.flags, MessageFlags.IsComponentsV2);
  assert.equal(sent.content, undefined);
  assert.equal(sent.embeds, undefined);
  const shown = texts(published(sent));
  assert.equal(shown[0], 'Look');
  assert(shown.some(text => text.includes('The translated quote.')));
  assert.equal((published(sent) as Component[]).filter(component => component.type === ComponentType.Container).length, 1, 'the post appears once');
  assert.doesNotMatch(JSON.stringify(published(sent)), /fixupx|vxtwitter|linky:remove"/);
  assert.match(JSON.stringify(published(sent)), /"url":"https:\/\/x\.com\/ArcoCunnivoro\/status\/2124451245704261749"/, 'Original post button');
  const final = f.edits.at(-1)!.components as Component[];
  assert(final.some(component => component.type === ComponentType.Container), 'the controls edit keeps the block');
  assert.match(JSON.stringify(final), /linky:remove/);
  assert(f.logs.some(entry => entry.includes('Post block media confirmed; client playback not checked')));
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('an English photo post is one block with its own words when tweet translation is off', async () => {
  const f = automatic({ translate: false, lookup: async () => PHOTO_POST });
  await f.run();
  assert.deepEqual(f.lookups, [{ id: '2124451245704261749', translate: false }], 'the X platform alone enables the lookup');
  assert.deepEqual(f.events, ['send block', 'ownership', 'delete original', 'controls']);
  const [sent] = f.sends;
  assert.equal(sent.flags, MessageFlags.IsComponentsV2);
  assert.equal(f.sends.length, 1, 'no native card is sent beside the block');
  const shown = texts(published(sent)).join('\n');
  assert.match(shown, /An English photo post\./);
  assert.doesNotMatch(shown, /Translated from/);
  assert.match(JSON.stringify(published(sent)), /"media":\{"url":"https:\/\/pbs\.twimg\.com\/media\/GxPhoto\.jpg"\},"description":"Photo from the post\."/);
  assert.doesNotMatch(JSON.stringify(f.sends), /fixupx|vxtwitter/);
});

test('with tweet translation on, a non-English photo post shows the translation and its label in the block', async () => {
  const f = automatic({ lookup: async () => TRANSLATED_PHOTO });
  await f.run();
  assert.deepEqual(f.lookups, [{ id: '2124451245704261749', translate: true }]);
  assert.equal(f.sends.length, 1);
  const shown = texts(published(f.sends[0])).join('\n');
  assert.match(shown, /The translated photo post\.\n-# Translated from Japanese/);
  assert.doesNotMatch(JSON.stringify(f.sends), /fixupx|"embeds"/, 'the translated photo card is not sent beside the block');
});

type Row = { type: number; components: { label: string; disabled?: boolean; custom_id?: string }[] };
/** The labels of the row holding Original post. */
const buttonRow = (payload: { components?: readonly unknown[] }) => (JSON.parse(JSON.stringify(payload.components)) as Row[]).find(row => row.type === ComponentType.ActionRow)!.components;

test('the sharer is named on a greyed-out button right of Remove, not above the post', async () => {
  const f = automatic();
  await f.run();
  assert.deepEqual(buttonRow(f.sends[0]).map(button => button.label ?? button.custom_id), ['Original post', 'linky:copy-link', 'Shared by sharer'], 'credited from the first send');
  const last = buttonRow(f.edits.at(-1)!);
  assert.deepEqual(last.map(button => button.label ?? button.custom_id), ['Original post', 'linky:copy-link', 'Remove', 'Shared by sharer']);
  assert.equal(last[3].disabled, true); assert.equal(last[3].custom_id, `linky:shared-by:${SHARER}`);
  assert.doesNotMatch(JSON.stringify([f.sends, f.edits]), /\*\*Shared by/);
  const label = (name: string) => (repostControls(SOURCE, { sharer: { id: SHARER, name } })[0].toJSON() as unknown as Row).components.at(-1)!.label;
  assert.equal(label('A\u202e\n b'), 'Shared by A b'); assert.equal(label('\u202e'), 'Shared'); assert.equal(label('x'.repeat(90)).length, 42);
});

test('a block shared in a reply says who is answered above it and credits the sharer on the button', async () => {
  const parent = '888888888888888888', id = '123456789012345677';
  const f = automatic({ source: { type: MessageType.Reply, reference: { messageId: id },
    fetchReference: async () => ({ id, channelId: CHANNEL, guildId: '987654321098765432', author: { id: parent }, content: 'What about this?' }) } });
  await f.run();
  assert.equal(texts(published(f.sends[0]))[0], `> **Reply to <@${parent}>**\n-# *What about this?*\nLook`);
  assert.match(JSON.stringify(f.edits.at(-1)), /linky:shared-by/);
});

test('a text-only post is one block without a gallery, a raw link or a media wait', async () => {
  const f = automatic({ ready: false, translate: false, lookup: async () => ({ ...TEXT_POST, replyingTo: 'some_one', likes: 5 }) });
  await f.run();
  assert.equal(f.sends.length, 1, 'no native card is sent beside the block');
  assert.equal(f.sends[0].flags, MessageFlags.IsComponentsV2); assert.equal(f.sends[0].content, undefined);
  const shown = texts(published(f.sends[0]));
  assert.equal(shown[0], 'Look');
  assert.match(shown[1], /\)\n-# Replying to @some\\_one\nAn English text post\.$/);
  assert.equal(shown[2], '-# 5 likes');
  assert.doesNotMatch(JSON.stringify(published(f.sends[0])), /"type":12|fixupx/, 'no gallery and no fixer link');
  assert(!f.events.includes('delete block') && !f.events.includes('refetch block'), 'nothing waits for media');
  assert(f.events.includes('delete original')); assert.match(JSON.stringify(f.edits.at(-1)), /linky:remove/);
  assert(f.logs.some(entry => entry.includes('Text post block delivered')));
});

test('/fix shows a text-only post as a confirmed block at once', async () => {
  const f = manual({ ready: false });
  await execute(f.interaction, config, { lookupTweet: async () => TEXT_POST, verifyPreview: forbidden.forbid('A block needs no native card check') });
  assert.doesNotMatch(JSON.stringify(f.events), /follow-up|could not be confirmed|fixupx/);
  const last = f.events.filter(event => event.name === 'edit').at(-1)!.payload!;
  assert.match(texts(last.components!).join('\n'), /An English text post\./); assert.doesNotMatch(JSON.stringify(last), /"type":12/);
});

test('articles, community notes and failed lookups keep the native card, without a comment', async () => {
  for (const lookup of [async () => ({ ...TEXT_POST, replies: 47, nativeOnly: true as const }), async () => null]) {
    const f = automatic({ replies: true, wiring: { lookupXReply: async () => REPLY }, translate: false, lookup, verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: false, attributed: [...expected] }) });
    await f.run();
    assert.deepEqual(f.events.slice(0, 1), ['send card']);
    assert.equal(f.sends[0].flags, undefined);
    assert.match(String(f.sends[0].content), /https:\/\/fixupx\.com\/ArcoCunnivoro\/status\/2124451245704261749/);
    assert.doesNotMatch(JSON.stringify(f.edits), /Top reply/, 'Discord would draw it above the preview');
  }
});

test('a source with suppressed embeds is neither looked up nor shown as a block', async () => {
  const f = automatic({ translate: false, lookup: async () => PHOTO_POST });
  f.source.flags.add(MessageFlags.SuppressEmbeds);
  await f.run();
  assert.deepEqual(f.lookups, [], 'no FxTwitter request for a suppressed source');
  assert.deepEqual(f.sends, [], 'the sharer\'s suppression stands');
});

test('an unconfirmed automatic block is replaced by the native card, which is checked and kept', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const checked: string[] = [];
  const f = automatic({ ready: false, translate: false, lookup: async () => PHOTO_POST,
    verifyPreview: async (message, expected) => { checked.push(message.id); return { ok: true, missing: [], videoMetadata: false, attributed: [...expected] }; } });
  await expireBlockWait(t, f.events, f.run());
  assert.match(JSON.stringify(f.edits.at(-1)), /"label":"Remove"[^}]*\},\{[^}]*"label":"Shared by sharer"/, 'credited like a block');
  assert.deepEqual(f.events, ['send block', 'unconfirmed', 'delete block', 'send card', 'ownership', 'delete original', 'card edit'],
    'the block is deleted before the card is sent; the two never coexist');
  const [block, card] = f.sends;
  assert.equal(card.flags, undefined, 'the card is an ordinary message, not Components V2');
  assert.equal(card.content, `Look https://fixupx.com/ArcoCunnivoro/status/2124451245704261749`,
    'the native card: the sharer\'s words and the fixer link');
  assert.notEqual(card.nonce, block.nonce, 'a fresh nonce: Discord would otherwise return the deleted block');
  assert.equal(card.enforceNonce, true);
  assert.deepEqual(card.allowedMentions?.users, []);
  assert.doesNotMatch(JSON.stringify(published(card)), /"type":17/);
  assert.deepEqual(checked, ['123456789012345681'], 'the card itself is verified');
  assert.doesNotMatch(JSON.stringify(f.edits.at(-1)), /"type":17/, 'the final controls are the card controls');
  assert.match(JSON.stringify(f.edits.at(-1)), /linky:remove/);
  assert(f.logs.some(entry => entry.includes('Post block media unconfirmed; published the native card instead')));
  assert(f.logs.some(entry => entry.includes('Useful Discord preview observed')));
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('a block whose media Discord has not marked loaded is confirmed by its proxy and kept without waiting', async () => {
  const proxy = mediaProxy();
  const f = automatic({ ready: false, proxied: true, translate: false, lookup: async () => PHOTO_POST, probeMedia: proxy.probe });
  const started = performance.now();
  await f.run();
  assert(performance.now() - started < 2_000, 'no Gateway wait');
  assert.deepEqual(f.events, ['send block', 'unconfirmed', 'refetch block', 'ownership', 'delete original', 'controls']);
  assert.deepEqual(proxy.requests.map(request => request.url), ['https://images-ext-1.discordapp.net/external/k/https/pbs.twimg.com/media/GxPhoto.jpg']);
  assert.equal(f.sends.length, 1, 'no native card');
  assert(f.logs.some(entry => entry.includes('Post block media confirmed; client playback not checked')));
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('a block whose proxy does not serve its media still waits, then gives way to the native card', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const proxy = mediaProxy(() => new Response(null, { status: 404 }));
  const f = automatic({ ready: false, proxied: true, translate: false, lookup: async () => PHOTO_POST, probeMedia: proxy.probe,
    verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: false, attributed: [...expected] }) });
  await expireBlockWait(t, f.events, f.run());
  assert.equal(proxy.requests.length, 1);
  assert.deepEqual(f.events.slice(0, 5), ['send block', 'unconfirmed', 'refetch block', 'refetch block', 'delete block'],
    'one fresh read before the wait, one after it');
  assert(f.events.includes('send card'));
  assert(f.logs.some(entry => entry.includes('Post block media unconfirmed; published the native card instead')));
});

test('in Reply mode an unconfirmed block is replaced by a native reply card and the original stays', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = automatic({ ready: false, translate: false, mode: 'reply', lookup: async () => PHOTO_POST,
    verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: false, attributed: [...expected] }) });
  await expireBlockWait(t, f.events, f.run());
  assert.deepEqual(f.events.slice(0, 4), ['send block', 'unconfirmed', 'delete block', 'send card']);
  assert(!f.events.includes('delete original'), 'Reply mode never deletes the source');
  const [block, card] = f.sends;
  assert.equal(block.reply?.messageReference, '123456789012345679', 'the block replies to the source');
  assert.equal(card.reply?.messageReference, '123456789012345679', 'the card replies to the source too');
  assert.equal(card.reply?.failIfNotExists, true);
  assert.equal(card.flags, undefined);
  assert.match(String(card.content), /https:\/\/fixupx\.com\/ArcoCunnivoro\/status\/2124451245704261749/);
  assert.equal(f.sends.length, 2, 'one block, then one card; nothing else is published');
});

test('when neither the block nor the native card is confirmed, the original stays with the Retry notice', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = automatic({ ready: false, translate: false, lookup: async () => PHOTO_POST,
    verifyPreview: async (_message, expected) => ({ ok: false, missing: [...expected], videoMetadata: false }) });
  await expireBlockWait(t, f.events, f.run());
  assert(f.events.includes('delete block'));
  assert(f.events.includes('delete card'));
  assert(!f.events.includes('delete original'), 'the source stays when no preview is confirmed');
  assert(f.logs.some(entry => entry.includes('Keeping original: no useful preview appeared')));
  assert.match(String(f.sends.at(-1)?.content), /could not confirm a preview/);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['x'],
  translateTweets: true, settingsPath: 'unused' };
type Payload = { flags?: number; content?: string | null; components?: APIMessageTopLevelComponent[]; embeds?: unknown[]; message?: string };
const FOLLOW_UP = '444444444444444444';

function manual({ ready = true, send = true, proxied = false } = {}) {
  const events: InteractionEvent<Payload>[] = [];
  const client = Object.assign(new EventEmitter(), { user: { id: BOT } });
  const response = { id: '333333333333333333', channelId: 'channel', author: { id: BOT },
    components: [] as { toJSON(): unknown }[], embeds: [] as unknown[], fetch: async () => response as unknown as Message };
  const followUp = { ...response, id: FOLLOW_UP, fetch: async () => followUp as unknown as Message };
  const input = commandInteraction(events, {
    isChatInputCommand: () => true, guildId: 'guild', channelId: 'channel', user: { id: SHARER }, client,
    channel: { isThread: () => false, messages: { fetch: forbidden.forbid('Explicit fixing must not fetch chat history') } },
    appPermissions: new PermissionsBitField(PermissionFlagsBits.AttachFiles),
    memberPermissions: new PermissionsBitField(send ? PermissionFlagsBits.SendMessages : 0n), attachmentSizeLimit: 10 * 1024 * 1024,
    options: { getString: () => SOURCE },
    editReply: async (payload: Payload) => {
      events.push({ name: 'edit', payload });
      if (payload.message === FOLLOW_UP) return followUp as unknown as Message;
      if (payload.components) {
        const shown = proxied && payload.flags === MessageFlags.IsComponentsV2 ? proxying(payload.components) : payload.components;
        response.components = shown.map(component => ({ toJSON: () => component }));
        if (ready && payload.flags === MessageFlags.IsComponentsV2) client.emit(Events.Raw, { t: 'MESSAGE_UPDATE',
          d: { id: response.id, channel_id: 'channel', author: { id: BOT }, components: loaded(payload.components) } });
      }
      return response as unknown as Message;
    },
    fetchReply: async (id?: string) => { events.push({ name: 'fetch-reply', payload: { message: id } }); return (id === FOLLOW_UP ? followUp : response) as unknown as Message; },
    followUp: async (payload: Payload) => { events.push({ name: 'follow-up', payload }); return followUp as unknown as Message; },
    deleteReply: async (id?: string) => { events.push({ name: 'delete', payload: { message: id } }); },
  });
  return { events, client, interaction: input as unknown as ChatInputCommandInteraction };
}

test('/fix of a translated video post publishes one confirmed block with Original post and Remove', async () => {
  const f = manual(), outcomes: unknown[] = [];
  await execute(f.interaction, config, { translateTweet: async () => TWEET, lookupTweet: async () => TWEET,
    verifyPreview: forbidden.forbid('A block carries its own media; no native card is checked'),
    observePreview: (_expected, result) => outcomes.push(result.ok) });
  const edits = f.events.filter(event => event.name === 'edit').map(event => event.payload!);
  const block = edits.find(edit => edit.flags === MessageFlags.IsComponentsV2)!;
  assert.equal(block.content, null);
  assert.deepEqual(block.embeds, []);
  assert.equal(block.components!.filter(component => component.type === ComponentType.Container).length, 1);
  assert(texts(block.components!).some(text => text.includes('The translated quote.')));
  assert.doesNotMatch(JSON.stringify(edits), /fixupx|vxtwitter/);
  const last = JSON.stringify(edits.at(-1));
  assert.match(last, /linky:remove-manual/);
  assert.match(last, /"type":17/, 'the final controls edit keeps the block');
  assert(!f.events.some(event => event.name === 'follow-up' || event.name === 'delete'));
  assert.deepEqual(outcomes, [true]);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('/fix shows an English photo post as one block when tweet translation is off', async () => {
  const f = manual(), lookups: unknown[] = [];
  await execute(f.interaction, { ...config, translateTweets: false }, {
    lookupTweet: async (id, options) => { lookups.push({ id, ...options }); return PHOTO_POST; },
    verifyPreview: forbidden.forbid('A block carries its own media; no native card is checked') });
  assert.deepEqual(lookups, [{ id: '2124451245704261749', translate: false }]);
  const edits = f.events.filter(event => event.name === 'edit').map(event => event.payload!);
  const block = edits.find(edit => edit.flags === MessageFlags.IsComponentsV2)!;
  assert.match(texts(block.components!).join('\n'), /An English photo post\./);
  assert.doesNotMatch(JSON.stringify(edits), /fixupx|Translated from/);
});

for (const send of [true, false]) {
  test(`/fix replaces an unconfirmed block with the native card as a ${send ? 'public' : 'private'} follow-up`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = manual({ ready: false, send }), outcomes: unknown[] = [];
    let checks = 0;
    const pending = execute(f.interaction, config, { lookupTweet: async () => PHOTO_POST,
      verifyPreview: async (_message, expected) => ++checks === 1
        ? { ok: false, missing: [...expected], videoMetadata: false } : { ok: true, missing: [], videoMetadata: false, attributed: [...expected] },
      observePreview: (_expected, result) => outcomes.push(result.ok) });
    for (let turn = 0; turn < 40; turn++) { t.mock.timers.tick(1_000); await new Promise(resolve => setImmediate(resolve)); }
    await pending;
    const names = f.events.map(event => event.name);
    const followUp = names.indexOf('follow-up'), deleted = names.indexOf('delete');
    assert(followUp > 0 && deleted === followUp + 1, 'the card is sent first, then the block is deleted');
    assert.equal(f.events[deleted].payload?.message, undefined, 'the deleted reply is the original block');
    const card = f.events[followUp].payload!;
    assert.equal(card.flags, send ? undefined : MessageFlags.Ephemeral, 'a private request keeps a private card');
    assert.match(String(card.content), /^https:\/\/fixupx\.com\/ArcoCunnivoro\/status\/2124451245704261749/);
    assert.doesNotMatch(JSON.stringify(card), /"type":17/);
    assert.match(JSON.stringify(card), /linky:remove-manual/);
    assert.match(JSON.stringify(card), /"url":"https:\/\/x\.com\/ArcoCunnivoro\/status\/2124451245704261749"/);
    const later = f.events.slice(deleted + 1).filter(event => event.name === 'edit');
    assert(later.length > 0, 'the provider recovery edit runs');
    assert(later.every(event => event.payload?.message === FOLLOW_UP), 'every later edit targets the card, not the deleted block');
    assert.match(String(later[0].payload?.content), /vxtwitter\.com/);
    assert(f.events.slice(deleted + 1).filter(event => event.name === 'fetch-reply').every(event => event.payload?.message === FOLLOW_UP));
    assert.deepEqual(outcomes, [false, true]);
    assert.equal(f.client.listenerCount(Events.Raw), 0);
  });
}

test('/fix keeps a block its proxy serves without waiting for Discord to mark it loaded', async () => {
  const f = manual({ ready: false, proxied: true }), proxy = mediaProxy();
  await execute(f.interaction, config, { lookupTweet: async () => PHOTO_POST, probeMedia: proxy.probe,
    verifyPreview: forbidden.forbid('A confirmed block needs no native card') });
  assert.equal(proxy.requests.length, 1, 'the controls edit is checked again without another request');
  assert(!f.events.some(event => event.name === 'follow-up' || event.name === 'delete'), 'no card replaces the block');
  assert.match(JSON.stringify(f.events.filter(event => event.name === 'edit').at(-1)), /"type":17/);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('/fix keeps the block notice when the block is unconfirmed and settings change before the card', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = manual({ ready: false });
  let platforms: Record<string, boolean> = {};
  const pending = execute(f.interaction, config, { lookupTweet: async () => PHOTO_POST,
    serverPreferences: () => ({ platforms }),
    verifyPreview: forbidden.forbid('No card is checked after the settings changed') });
  const blockShown = () => f.events.some(event => event.name === 'edit' && event.payload?.flags === MessageFlags.IsComponentsV2);
  for (let turn = 0; turn < 50 && !blockShown(); turn++) await new Promise(resolve => setImmediate(resolve));
  assert(blockShown());
  platforms = { x: false };
  for (let turn = 0; turn < 40; turn++) { t.mock.timers.tick(1_000); await new Promise(resolve => setImmediate(resolve)); }
  await pending;
  assert(!f.events.some(event => event.name === 'follow-up'), 'no card is published once X is turned off');
  const last = f.events.filter(event => event.name === 'edit').at(-1)!.payload!;
  assert.match(String(last.components?.[0] && 'content' in last.components[0] ? last.components[0].content : ''), /could not be confirmed/);
});


const REPLY = { name: 'Ada', handle: 'ada', text: 'Lovely @everyone', likes: 7 };
const SHOWN_REPLY = '-# 💬 Top reply · **Ada** @\u200bada · 7 likes\n> Lovely @\u200beveryone';

for (const post of [PHOTO_POST, TEXT_POST]) test(`an automatic block of ${post.text} shows the top reply last, in its final edit only`, async () => {
  const asked: string[] = [];
  const f = automatic({ replies: true, translate: false, lookup: async () => ({ ...post, replies: 47 }),
    wiring: { lookupXReply: async id => { asked.push(id); return REPLY; } } });
  await f.run();
  assert.deepEqual(asked, ['2124451245704261749']); assert.doesNotMatch(JSON.stringify(f.sends), /Top reply/);
  const last = f.edits.at(-1) as { content?: string; components: unknown[]; allowedMentions: { parse: unknown[] } };
  assert.equal(last.content, undefined); assert.equal(texts(last.components).at(-1), SHOWN_REPLY);
  assert.deepEqual(last.allowedMentions.parse, []); assert.match(JSON.stringify(last), /linky:remove/); assert.doesNotMatch(JSON.stringify(last), /linky:replies/);
  assert(f.events.indexOf('ownership') < f.events.lastIndexOf('controls')); assert(f.events.includes('delete original'));
});

for (const mode of ['automatic', 'manual'] as const) for (const [type, url, description] of [['photo', 'https://pbs.twimg.com/media/Reply.jpg?name=orig', 'Photo from the top reply.'],
  ['gif', 'https://gif.fxtwitter.com/tweet_video/Reply.gif', 'GIF from the top reply.']] as const) test(`${mode}: a top reply of only a ${type} shows it last, under its writer`, async () => {
  const lookup = async () => ({ ...PHOTO_POST, replies: 47 }), lookupXReply = async () => ({ ...REPLY, text: '', media: [{ type, url }] });
  let last: { components?: unknown[] };
  if (mode === 'automatic') {
    const f = automatic({ replies: true, translate: false, lookup, wiring: { lookupXReply } });
    await f.run(); last = f.edits.at(-1) as typeof last;
  } else {
    const f = manual();
    await execute(f.interaction, config, { serverPreferences: () => ({ replies: true }), lookupTweet: lookup, lookupXReply });
    last = f.events.filter(event => event.name === 'edit').at(-1)!.payload as typeof last;
  }
  const container = (last.components as { type: number; components: unknown[] }[]).find(component => component.type === ComponentType.Container)!;
  assert.deepEqual(container.components.slice(-2), [{ type: ComponentType.TextDisplay, content: SHOWN_REPLY.split('\n')[0] },
    { type: ComponentType.MediaGallery, items: [{ media: { url }, description }] }]);
});

for (const replies of [false, undefined]) test(`replies ${replies}: an automatic post sends no reply lookup and stays as it was`, async () => {
  const f = automatic({ replies, lookup: async () => ({ ...PHOTO_POST, replies: 47 }), wiring: { lookupXReply: forbidden.forbid('The setting is off') } });
  const plain = automatic({ lookup: async () => ({ ...PHOTO_POST, replies: 47 }) });
  await f.run(); await plain.run();
  assert.equal(JSON.stringify([f.sends, f.edits]), JSON.stringify([plain.sends, plain.edits]));
});

for (const failure of ['slow', 'rejected', 'empty'] as const) test(`a ${failure} reply lookup leaves the automatic post complete`, async () => {
  const f = automatic({ replies: true, lookup: async () => ({ ...PHOTO_POST, replies: 47 }), wiring: { lookupXReply: async () => {
    if (failure === 'slow') return new Promise(() => {}); if (failure === 'rejected') throw new Error('offline'); return null; } } });
  const plain = automatic({ lookup: async () => ({ ...PHOTO_POST, replies: 47 }) });
  await f.run(); await plain.run();
  assert.equal(JSON.stringify([f.sends, f.edits]), JSON.stringify([plain.sends, plain.edits])); assert.deepEqual(f.events, plain.events);
});

for (const post of [PHOTO_POST, TEXT_POST]) for (const replies of [true, false]) test(`/fix block of ${post.text} with replies ${replies}`, async () => {
  const f = manual(); let asked = 0;
  await execute(f.interaction, config, { serverPreferences: () => ({ replies }), lookupTweet: async () => ({ ...post, replies: 47 }),
    lookupXReply: async () => { asked++; return REPLY; } });
  const edits = f.events.filter(event => event.name === 'edit').map(event => event.payload!), last = edits.at(-1)!;
  assert.equal(asked, replies ? 1 : 0); assert.equal(JSON.stringify(edits).includes('Top reply'), replies);
  assert.match(JSON.stringify(edits), /linky:remove-manual/); assert.doesNotMatch(JSON.stringify(edits), /linky:replies/);
  if (!replies) return;
  assert.doesNotMatch(JSON.stringify(edits.slice(0, -1)), /Top reply/); assert.match(JSON.stringify(last), /linky:remove-manual/);
  assert.equal(texts(last.components!).at(-1), SHOWN_REPLY);
});

test('DM /fix adds the outer top reply to a translated photo quoting another post, without enabling server replies', async () => {
  const outer = { ...PHOTO_POST, text: 'A translated caption', language: 'Spanish', replies: 14,
    quote: { ...TEXT_POST, text: 'The quoted post', url: QUOTED.url, author: QUOTED.author, replies: 100 } };
  const cases = [
    { guildId: null, saved: undefined, once: undefined, show: true },
    { guildId: null, saved: undefined, once: false, show: false },
    { guildId: null, saved: false, once: undefined, show: false },
    { guildId: null, saved: false, once: true, show: true },
    { guildId: 'guild', saved: undefined, once: true, show: false },
    { guildId: 'guild', saved: true, once: false, show: false },
    { guildId: 'guild', saved: true, once: undefined, show: true },
  ];
  for (const { guildId, saved, once, show } of cases) {
    const f = manual(), requests: string[] = [];
    Object.assign(f.interaction, { guildId, inGuild: () => !!guildId });
    Object.assign(f.interaction.options, { getBoolean: (name: string) => name === 'replies' ? once : null });
    const lookupXReply = createXReplies(async url => {
      requests.push(String(url));
      const id = '2124451245704261749';
      return Response.json({ status: { id, author: { screen_name: 'poster' } },
        replies: [{ id: '1234', replying_to: { status: id }, author: { name: 'Ada', screen_name: 'ada' },
          likes: 7, text: 'Lovely @everyone', created_timestamp: 100 }] });
    });
    await execute(f.interaction, config, {
      serverPreferences: () => { assert(guildId); return { replies: saved }; },
      directPreferences: userId => { assert.equal(guildId, null); assert.equal(userId, SHARER); return { replies: saved }; },
      translateTweet: async () => outer, lookupTweet: async () => outer, lookupXReply,
    });
    const edits = f.events.filter(e => e.name === 'edit').map(e => e.payload!);
    const rendered = texts(edits.at(-1)!.components!);
    assert.match(rendered.join(' '), /Translated from Spanish/);
    assert.match(rendered.join(' '), /The quoted post/);
    assert.deepEqual(requests, show ? ['https://api.fxtwitter.com/2/conversation/2124451245704261749'] : []);
    assert.equal(rendered.at(-1) === SHOWN_REPLY, show);
    assert.match(JSON.stringify(edits.at(-1)), /linky:remove-manual/);
  }
});

test('automatic, server /fix and DM /fix translate non-English X top replies only when translation is enabled', async () => {
  const id = '2124451245704261749', replyId = '1234', photo = { type: 'photo' as const, url: 'https://pbs.twimg.com/media/Reply.jpg' };
  const makeReplyLookup = (requests: string[]) => createXReplies(async url => {
    requests.push(String(url));
    if (String(url).includes('/2/conversation/')) {
      return Response.json({ status: { id, author: { screen_name: 'poster' } },
        replies: [{ id: replyId, replying_to: { status: id }, author: { name: 'Ada', screen_name: 'ada' },
          lang: 'ja', likes: 7, text: '@poster すごい @everyone', media: { all: [photo] }, created_timestamp: 100 }] });
    }
    return Response.json({ code: 200, status: { id: replyId, type: 'status', lang: 'ja', text: '@poster すごい @everyone',
      translation: { text: '@poster Amazing @everyone', source_lang: 'ja', target_lang: 'en' } } });
  });
  const translatedLine = '-# 💬 Top reply · **Ada** @\u200bada · 7 likes · Translated from Japanese\n> Amazing @\u200beveryone';
  const originalLine = '-# 💬 Top reply · **Ada** @\u200bada · 7 likes\n> すごい @\u200beveryone';

  // Automatic repost: respects translate toggle even when the outer post itself is English.
  for (const translate of [true, false]) {
    const requests: string[] = [];
    const f = automatic({ replies: true, translate, lookup: async () => ({ ...PHOTO_POST, replies: 14 }),
      wiring: { lookupXReply: makeReplyLookup(requests) } });
    await f.run();
    const last = f.edits.at(-1) as { components: unknown[] };
    assert.equal(texts(last.components).at(-1), translate ? translatedLine : originalLine);
    assert.equal(requests.some(url => url.includes(`/2/status/${replyId}?lang=en`)), translate);
    assert.match(JSON.stringify(last.components), /Reply\.jpg/);
  }

  // Manual DM /fix and server /fix (plus operator switch): honor direct/server translateTweets preference.
  for (const { guildId, operatorTranslate, prefTranslate, expectTranslated } of [
    { guildId: null, operatorTranslate: true, prefTranslate: undefined, expectTranslated: true },
    { guildId: null, operatorTranslate: true, prefTranslate: false, expectTranslated: false },
    { guildId: null, operatorTranslate: false, prefTranslate: true, expectTranslated: false },
    { guildId: 'guild', operatorTranslate: true, prefTranslate: undefined, expectTranslated: true },
    { guildId: 'guild', operatorTranslate: true, prefTranslate: false, expectTranslated: false },
  ]) {
    const f = manual(), requests: string[] = [];
    Object.assign(f.interaction, { guildId, inGuild: () => !!guildId });
    await execute(f.interaction, { ...config, translateTweets: operatorTranslate }, {
      serverPreferences: () => ({ replies: true, ...(prefTranslate === undefined ? {} : { translateTweets: prefTranslate }) }),
      directPreferences: () => (prefTranslate === undefined ? {} : { translateTweets: prefTranslate }),
      lookupTweet: async () => ({ ...TEXT_POST, replies: 14 }),
      lookupXReply: makeReplyLookup(requests),
    });
    const last = f.events.filter(event => event.name === 'edit').at(-1)!.payload!;
    assert.equal(texts(last.components!).at(-1), expectTranslated ? translatedLine : originalLine);
    assert.equal(requests.some(url => url.includes(`/2/status/${replyId}?lang=en`)), expectTranslated);
  }
});

test('a cold X reply translation taking over 1.5 seconds still appears on automatic and manual blocks when enabled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const translate of [true, false]) {
    // Manual DM /fix path
    const f = manual();
    Object.assign(f.interaction, { guildId: null, inGuild: () => false });
    const manualRun = execute(f.interaction, { ...config, translateTweets: translate }, {
      directPreferences: () => ({}),
      lookupTweet: async () => ({ ...TEXT_POST, replies: 14 }),
      lookupXReply: () => new Promise(resolve => setTimeout(() => resolve({ ...REPLY, text: 'Translated after 2s', language: 'Japanese' }), 2_000)),
    });
    for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1_500);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(500);
    await manualRun;
    const manualLast = f.events.filter(event => event.name === 'edit').at(-1)!.payload!;
    if (translate) {
      assert.equal(texts(manualLast.components!).at(-1), '-# 💬 Top reply · **Ada** @\u200bada · 7 likes · Translated from Japanese\n> Translated after 2s');
    } else {
      assert.doesNotMatch(JSON.stringify(manualLast.components), /Top reply/);
    }

    // Automatic repost path
    const auto = automatic({ replies: true, translate, lookup: async () => ({ ...TEXT_POST, replies: 14 }),
      wiring: { lookupXReply: () => new Promise(resolve => setTimeout(() => resolve({ ...REPLY, text: 'Translated after 2s', language: 'Japanese' }), 2_000)) } });
    const autoRun = auto.run();
    for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1_500);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(500);
    await autoRun;
    const autoLast = auto.edits.at(-1) as { components: unknown[] };
    if (translate) {
      assert.equal(texts(autoLast.components).at(-1), '-# 💬 Top reply · **Ada** @\u200bada · 7 likes · Translated from Japanese\n> Translated after 2s');
    } else {
      assert.doesNotMatch(JSON.stringify(autoLast.components), /Top reply/);
    }
  }
});

test('a slow X reply translation exceeding the outer wait falls back to the original reply on automatic and manual blocks', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = '2124451245704261749', replyId = '1234';
  const originalLine = '-# 💬 Top reply · **Ada** @\u200bada · 7 likes\n> すごい';
  const stalledTranslationLookup = () => createXReplies(async url => {
    if (String(url).includes('/2/conversation/')) {
      await new Promise(resolve => setTimeout(resolve, 1_000));
      return Response.json({ status: { id, author: { screen_name: 'poster' } },
        replies: [{ id: replyId, replying_to: { status: id }, author: { name: 'Ada', screen_name: 'ada' },
          lang: 'ja', likes: 7, text: '@poster すごい', created_timestamp: 100 }] });
    }
    // Translation stalls beyond the 4 s outer wait (1 s conversation + stalled status > 4 s).
    return new Promise<Response>(() => {});
  });

  // Manual DM /fix path
  const f = manual();
  Object.assign(f.interaction, { guildId: null, inGuild: () => false });
  const manualRun = execute(f.interaction, config, {
    directPreferences: () => ({}),
    lookupTweet: async () => ({ ...TEXT_POST, replies: 14 }),
    lookupXReply: stalledTranslationLookup(),
  });
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1_000);
  for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(3_000);
  await manualRun;
  const manualLast = f.events.filter(event => event.name === 'edit').at(-1)!.payload!;
  assert.equal(texts(manualLast.components!).at(-1), originalLine, 'manual /fix keeps the original reply when translation stalls');

  // Automatic repost path
  const auto = automatic({ replies: true, translate: true, lookup: async () => ({ ...TEXT_POST, replies: 14 }),
    wiring: { lookupXReply: stalledTranslationLookup() } });
  const autoRun = auto.run();
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1_000);
  for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(3_000);
  await autoRun;
  const autoLast = auto.edits.at(-1) as { components: unknown[] };
  assert.equal(texts(autoLast.components).at(-1), originalLine, 'automatic repost keeps the original reply when translation stalls');
});

test('an automatic native-card fallback does not wait for a hung reply lookup it cannot display', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = automatic({ ready: false, replies: true, translate: true, lookup: async () => ({ ...PHOTO_POST, replies: 14 }),
    wiring: { lookupXReply: () => new Promise(() => {}) },
    verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: false, attributed: [...expected] }) });
  const run = f.run();
  for (let turn = 0; turn < 50 && !f.events.includes('unconfirmed'); turn++) await new Promise(resolve => setImmediate(resolve));
  // Advance only the 10 s media watch timeout; no additional 4 s reply wait is needed once it falls back to a native card.
  t.mock.timers.tick(10_000);
  await run;
  assert(f.events.includes('card edit'));
  assert.doesNotMatch(JSON.stringify(f.edits.at(-1)), /Top reply/);
});

test('DM /fix withdraws a reply if the requester opts out while Discord accepts the final edit', async t => {
  const f = manual();
  Object.assign(f.interaction, { guildId: null, inGuild: () => false });
  let enabled = true;
  const edit = f.interaction.editReply.bind(f.interaction);
  t.mock.method(f.interaction, 'editReply', async (...args: Parameters<typeof edit>) => {
    if (JSON.stringify(args).includes('Top reply')) enabled = false;
    return edit(...args);
  });
  await execute(f.interaction, config, { directPreferences: () => ({ replies: enabled }),
    lookupTweet: async () => ({ ...PHOTO_POST, replies: 14 }), lookupXReply: async () => REPLY });
  const edits = f.events.filter(e => e.name === 'edit');
  assert.match(JSON.stringify(edits.at(-2)), /Top reply/);
  assert.match(JSON.stringify(edits.at(-1)), /settings changed/);
  assert.doesNotMatch(JSON.stringify(edits.at(-1)), /Top reply|GxPhoto/);
});

test('/fix keeps its confirmed block when Discord refuses the comment, and withdraws it when settings changed meanwhile', async t => {
  for (const change of [false, true]) {
    const f = manual(); let enabled = true;
    const edit = f.interaction.editReply.bind(f.interaction);
    t.mock.method(f.interaction, 'editReply', async (...args: Parameters<typeof edit>) => {
      if (JSON.stringify(args).includes('Top reply')) throw new Error('refused'); return edit(...args);
    });
    await execute(f.interaction, config, { serverPreferences: () => ({ replies: enabled }), lookupTweet: async () => ({ ...PHOTO_POST, replies: 47 }),
      lookupXReply: () => new Promise(resolve => setTimeout(() => { if (change) enabled = false; resolve(REPLY); }, 100)) });
    const last = JSON.stringify(f.events.filter(event => event.name === 'edit').at(-1));
    if (change) assert.match(last, /settings changed/); else { assert.doesNotMatch(last, /could not be confirmed/); assert.match(last, /GxPhoto/); }
  }
});

for (const scenario of ['block fallback', 'timeout'] as const) test(`ME owned ${scenario} reaches real registry queueRemoval and thread cleanup`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const directory = mkdtempSync(join(tmpdir(), 'F2-E75-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const wiring: NonNullable<Parameters<typeof createLinkRepostHandler>[3]> = { signal: controller.signal };
  const f = automatic({ ready: false, translate: false, lookup: async () => PHOTO_POST, wiring,
    verifyPreview: async () => ({ ok: true, missing: [], videoMetadata: false }) });
  const guildId = f.source.guildId!; Object.assign(f.replacement, { guildId });
  const pages = new Collection([['page', { id: 'page', type: MessageType.Default, author: { id: BOT }, createdTimestamp: Date.now(),
    components: [{ type: ComponentType.Container, id: REPLY_PAGE_MARKER }], delete: async () => { pages.delete('page'); } }]]);
  const thread = { guildId, parentId: CHANNEL, ownerId: BOT, name: 'Replies', archived: false, locked: false,
    messages: { fetch: async () => new Collection(pages) }, permissionsFor: () => ({ has: () => false }),
    setName: async (name: string) => { thread.name = name; }, setArchived: async (archived: boolean) => { thread.archived = archived; } };
  let cleanups = 0, queued = 0;
  const replies = new ReplyThreads({ botUserId: () => BOT, history: new Set(),
    fetchThread: async () => { cleanups++; return thread as never; } });
  const registry = new RepostRegistry({ path: join(directory, 'reposts.json'), botUserId: BOT, canRetry: async () => true,
    now: () => Number(BigInt(f.replacement.id) >> 22n) + 1420070400000,
    fetchMessage: async (_channel, id) => id === f.replacement.id ? f.replacement as never : null,
    afterReplacementRemoved: record => replies.cleanup({ guildId, channelId: CHANNEL, threadId: record.replacementId }) });
  assert.equal(await registry.remember({ guildId, channelId: CHANNEL, sourceId: f.source.id, replacementId: f.replacement.id, authorId: SHARER, mode: 'replace' }), true);
  wiring.findRepost = id => registry.findByReplacement(id);
  wiring.removeRepost = async record => { queued++; return registry.queueRemoval(record); };
  const pending = f.run();
  for (let turn = 0; turn < 100 && !f.events.includes('unconfirmed'); turn++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(f.events.includes('unconfirmed'));
  if (scenario === 'timeout') controller.abort();
  await expireBlockWait(t, f.events, pending);
  assert.equal(queued, 1); assert.equal(cleanups, 1); assert.equal(pages.size, 0);
  assert.equal(thread.name, 'Replies removed'); assert.equal(thread.archived, true);
  assert.equal(registry.findByReplacement(f.replacement.id), undefined);
});

const LONG_VIDEO = 'https://video.twimg.com/amplify_video/99/vid/avc1/480x270/long.mp4';
const LONG_THUMB = 'https://pbs.twimg.com/amplify_video_thumb/99/img/poster.jpg';
const LONG_TWEET: TweetTranslation = {
  text: 'Full 44-minute interview.', language: null, url: SOURCE,
  author: { name: 'Arco', url: 'https://x.com/ArcoCunnivoro', icon_url: AVATAR, handle: 'ArcoCunnivoro' },
  photos: [], media: [{ type: 'video', url: LONG_VIDEO, duration: 2640, thumbnailUrl: LONG_THUMB }],
  hasMedia: true, hasVideo: true,
};
const HLS_TWEET: TweetTranslation = {
  ...LONG_TWEET,
  text: 'HLS-only recording.',
  media: [{ type: 'video', url: 'https://video.twimg.com/amplify_video/99/pl/master.m3u8', thumbnailUrl: LONG_THUMB }],
};

test('formatVideoDuration, panelMediaFailed and tweetPanelPosterFallback handle long and HLS-only X videos honestly', () => {
  assert.equal(formatVideoDuration(180), '3:00');
  assert.equal(formatVideoDuration(2640), '44:00');
  assert.equal(formatVideoDuration(2645), '44:05');
  assert.equal(formatVideoDuration(7638.831), '2:07:19');

  const block = tweetPanelComponents(LONG_TWEET, '')!;
  const media = tweetPanelMedia(LONG_TWEET)!;
  assert.equal(panelMediaFailed({ components: block }, media), false);
  assert.equal(panelMediaFailed({ components: proxying(block) }, media), false);
  assert.equal(panelMediaFailed({ components: loaded(block) }, media), false);
  assert.equal(panelMediaFailed({ components: proxying(block, item => ({ ...item, loading_state: 3 })) }, media), true);
  assert.equal(panelMediaFailed({ components: proxying(block, item => ({ ...item, loading_state: 3 })) }, []), false);

  const poster = tweetPanelPosterFallback(LONG_TWEET, '> **Shared by <@1>**');
  assert(poster);
  assert.deepEqual(poster.media, [{ type: 'photo', url: LONG_THUMB }]);
  const shown = texts(poster.components).join('\n');
  assert.match(shown, /Full 44-minute interview\./);
  assert.match(shown, /Video \(44:00\) could not play inline in Discord\. Showing thumbnail; use Original post to watch\./);
  assert.match(JSON.stringify(poster.components), /"description":"Video thumbnail from the post\."/);

  const hlsPoster = tweetPanelPosterFallback(HLS_TWEET, '');
  assert(hlsPoster);
  assert.match(texts(hlsPoster.components).join('\n'), /Video could not play inline in Discord\. Showing thumbnail; use Original post to watch\./);

  // Multiple videos note reports longest duration.
  const multiPoster = tweetPanelPosterFallback({
    ...LONG_TWEET,
    media: [
      { type: 'video', url: LONG_VIDEO, duration: 2640, thumbnailUrl: LONG_THUMB },
      { type: 'video', url: VIDEO, duration: 60, thumbnailUrl: PHOTO },
    ],
  }, '');
  assert(multiPoster);
  assert.match(texts(multiPoster.components).join('\n'), /Videos \(up to 44:00\) could not play inline in Discord\. Showing thumbnails; use Original post to watch\./);

  // Short playable videos, sensitive posts, missing/off-host thumbnails, off-host videos and over-budget text return null.
  assert.equal(tweetPanelPosterFallback({ ...LONG_TWEET, media: [{ type: 'video', url: VIDEO, duration: 60, thumbnailUrl: LONG_THUMB }] }, ''), null);
  assert.equal(tweetPanelPosterFallback({ ...LONG_TWEET, sensitivity: 'sensitive' }, ''), null);
  assert.equal(tweetPanelPosterFallback({ ...LONG_TWEET, media: [{ type: 'video', url: LONG_VIDEO, duration: 2640 }] }, ''), null);
  assert.equal(tweetPanelPosterFallback({ ...LONG_TWEET, media: [{ type: 'video', url: LONG_VIDEO, duration: 2640, thumbnailUrl: 'https://evil.example/p.jpg' }] }, ''), null);
  assert.equal(tweetPanelPosterFallback({ ...LONG_TWEET, media: [{ type: 'video', url: 'https://evil.example/v.mp4', duration: 2640, thumbnailUrl: LONG_THUMB }] }, ''), null);
  assert.equal(tweetPanelPosterFallback({ ...LONG_TWEET, text: 'x'.repeat(3_950) }, ''), null);
});

test('automatic delivery fast-fails on loading_state 3 and switches a 44-minute X video in place to its poster block', async () => {
  const observed: PreviewResult[] = [];
  const f = automatic({ ready: false, translate: false, lookup: async () => LONG_TWEET,
    wiring: { observePreview: (_expected, result) => observed.push(result) } });
  const origSend = f.source.channel.send;
  f.source.channel.send = async (payload: MessageCreateOptions) => {
    const msg = await origSend(payload);
    // Discord immediately marks the oversized video as loading_state 3 (failed to load).
    const comps = published(payload);
    f.client.emit(Events.Raw, {
      t: 'MESSAGE_UPDATE',
      d: { id: msg.id, channel_id: CHANNEL, author: { id: BOT }, components: proxying(comps, item => ({ ...item, loading_state: 3 })) },
    });
    return msg;
  };
  const origEdit = f.replacement.edit;
  f.replacement.edit = async (payload: { components: APIMessageTopLevelComponent[] }) => {
    const msg = await origEdit(payload);
    if (JSON.stringify(payload.components).includes(LONG_THUMB)) {
      f.client.emit(Events.Raw, {
        t: 'MESSAGE_UPDATE',
        d: { id: msg.id, channel_id: CHANNEL, author: { id: BOT }, components: loaded(payload.components) },
      });
    }
    return msg;
  };
  const started = performance.now();
  await f.run();
  assert(performance.now() - started < 2_000, 'loading_state 3 aborts immediately without sleeping 10 s');
  assert.equal(f.sends.length, 1, 'edited the V2 block in place without sending a native card');
  assert(!f.events.includes('delete block'), 'the block was updated in place');
  assert(f.events.includes('delete original'));
  const final = JSON.stringify(f.edits.at(-1));
  assert.match(final, /amplify_video_thumb\/99\/img\/poster\.jpg/);
  assert.match(final, /Video \(44:00\) could not play inline in Discord/);
  assert.match(final, /linky:remove/);
  assert.deepEqual(observed, [{ ok: true, missing: [], videoMetadata: false }]);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('/fix fast-fails on loading_state 3 and switches a 44-minute X video in place to its poster block', async () => {
  const f = manual({ ready: false });
  const observed: PreviewResult[] = [];
  const origEdit = f.interaction.editReply.bind(f.interaction);
  f.interaction.editReply = (async (payload: Payload) => {
    const msg = await origEdit(payload as never);
    if (payload.components) {
      const json = JSON.stringify(payload.components);
      if (json.includes(LONG_VIDEO)) {
        f.client.emit(Events.Raw, {
          t: 'MESSAGE_UPDATE',
          d: { id: msg.id, channel_id: 'channel', author: { id: BOT },
            components: proxying(payload.components, item => ({ ...item, loading_state: 3 })) },
        });
      } else if (json.includes(LONG_THUMB)) {
        f.client.emit(Events.Raw, {
          t: 'MESSAGE_UPDATE',
          d: { id: msg.id, channel_id: 'channel', author: { id: BOT }, components: loaded(payload.components) },
        });
      }
    }
    return msg;
  }) as typeof f.interaction.editReply;
  const started = performance.now();
  await execute(f.interaction, config, {
    lookupTweet: async () => LONG_TWEET,
    verifyPreview: forbidden.forbid('Poster fallback block avoids native card verification'),
    observePreview: (_expected, result) => observed.push(result),
  });
  assert(performance.now() - started < 2_000, 'loading_state 3 aborts immediately without sleeping 10 s');
  assert(!f.events.some(event => event.name === 'follow-up' || event.name === 'delete'), 'in-place V2 edit avoids follow-up/delete');
  const last = JSON.stringify(f.events.filter(event => event.name === 'edit').at(-1));
  assert.match(last, /amplify_video_thumb\/99\/img\/poster\.jpg/);
  assert.match(last, /Video \(44:00\) could not play inline in Discord/);
  assert.match(last, /linky:remove-manual/);
  assert.deepEqual(observed, [{ ok: true, missing: [], videoMetadata: false }]);
  assert.equal(f.client.listenerCount(Events.Raw), 0);
});

test('HLS-only X video with a pbs.twimg.com thumbnail publishes the honest poster block in automatic and /fix', async () => {
  const autoObserved: PreviewResult[] = [];
  const auto = automatic({ ready: true, translate: false, lookup: async () => HLS_TWEET,
    wiring: { observePreview: (_expected, result) => autoObserved.push(result) } });
  await auto.run();
  assert.equal(auto.sends.length, 1);
  assert.match(JSON.stringify(published(auto.sends[0])), /amplify_video_thumb\/99\/img\/poster\.jpg/);
  assert.match(JSON.stringify(published(auto.sends[0])), /Video could not play inline in Discord/);
  assert.deepEqual(autoObserved, [{ ok: true, missing: [], videoMetadata: false }]);

  const man = manual({ ready: true });
  const manObserved: PreviewResult[] = [];
  await execute(man.interaction, config, {
    lookupTweet: async () => HLS_TWEET,
    verifyPreview: forbidden.forbid('HLS poster block needs no native card check'),
    observePreview: (_expected, result) => manObserved.push(result),
  });
  const last = JSON.stringify(man.events.filter(event => event.name === 'edit').at(-1));
  assert.match(last, /amplify_video_thumb\/99\/img\/poster\.jpg/);
  assert.match(last, /Video could not play inline in Discord/);
  assert.deepEqual(manObserved, [{ ok: true, missing: [], videoMetadata: false }]);
});

test('short X video hitting loading_state 3 fast-fails straight to the native card without a poster block', async () => {
  const shortVideoTweet: TweetTranslation = {
    ...LONG_TWEET,
    media: [{ type: 'video', url: VIDEO, duration: 30, thumbnailUrl: LONG_THUMB }],
  };
  const f = automatic({ ready: false, translate: false, lookup: async () => shortVideoTweet,
    verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: true, attributed: [...expected] }) });
  const origSend = f.source.channel.send;
  f.source.channel.send = async (payload: MessageCreateOptions) => {
    const msg = await origSend(payload);
    if (Number(payload.flags ?? 0) & MessageFlags.IsComponentsV2) {
      f.client.emit(Events.Raw, {
        t: 'MESSAGE_UPDATE',
        d: { id: msg.id, channel_id: CHANNEL, author: { id: BOT },
          components: proxying(published(payload), item => ({ ...item, loading_state: 3 })) },
      });
    }
    return msg;
  };
  const started = performance.now();
  await f.run();
  assert(performance.now() - started < 2_000, 'loading_state 3 aborts immediately without sleeping 10 s');
  assert(f.events.includes('delete block'));
  assert(f.events.includes('send card'));
  assert.doesNotMatch(JSON.stringify(f.edits), /could not play inline/);
});

test('refetch returning loading_state 3 aborts media probe verification immediately without sleeping 10 s', async () => {
  const proxy = mediaProxy();
  const f = automatic({ ready: false, translate: false, lookup: async () => LONG_TWEET, probeMedia: proxy.probe });
  let firstFetch = true;
  f.replacement.fetch = async () => {
    if (firstFetch) {
      firstFetch = false;
      const comps = published(f.sends[0]);
      // Simulate Discord returning loading_state 3 on the fresh read right after publish.
      Object.defineProperty(f.replacement, 'components', {
        configurable: true,
        get: () => proxying(comps, item => ({ ...item, loading_state: 3 })).map(component => ({ toJSON: () => component })),
      });
    }
    return f.replacement;
  };
  const origEdit = f.replacement.edit;
  f.replacement.edit = async (payload: { components: APIMessageTopLevelComponent[] }) => {
    const msg = await origEdit(payload);
    if (JSON.stringify(payload.components).includes(LONG_THUMB)) {
      Object.defineProperty(f.replacement, 'components', {
        configurable: true,
        get: () => loaded(payload.components).map(component => ({ toJSON: () => component })),
      });
    }
    return msg;
  };
  const started = performance.now();
  await f.run();
  assert(performance.now() - started < 2_000, 'refetch loading_state 3 aborts immediately without sleeping 10 s');
  assert.deepEqual(proxy.requests, [], 'no HEAD probe is sent once refetch reports loading_state 3');
  assert.match(JSON.stringify(f.edits.at(-1)), /Video \(44:00\) could not play inline in Discord/);
});

test('tweet blocks, poster fallbacks and translated embeds display compact engagement stats while respecting text limits', async () => {
  const withStats: TweetTranslation = {
    ...PHOTO_POST,
    likes: 166_404, reposts: 9_015, replies: 315, views: 3_206_720, createdAt: 1_795_343_622,
  };
  assert.equal(formatTweetStatCounts(withStats), '166.4K likes · 9K reposts · 315 replies · 3.2M views');
  assert.equal(formatTweetStats(withStats), '-# 166.4K likes · 9K reposts · 315 replies · 3.2M views · <t:1795343622:d>');
  assert.equal(formatTweetStats({ ...PHOTO_POST, likes: 1, reposts: 1, replies: 1, views: 1 }),
    '-# 1 like · 1 repost · 1 reply · 1 view');
  assert.equal(formatTweetStats({ ...PHOTO_POST, likes: 0, reposts: 0, replies: 0 }),
    '-# 0 likes · 0 reposts · 0 replies');
  assert.equal(formatTweetStats(PHOTO_POST), null);

  // Normal V2 block includes the stats footer after the gallery.
  const block = tweetPanelComponents(withStats, '') as unknown as Component[];
  assert(block);
  assert.deepEqual(block[0].components!.at(-1), {
    type: ComponentType.TextDisplay,
    content: '-# 166.4K likes · 9K reposts · 315 replies · 3.2M views · <t:1795343622:d>',
  });

  // Poster fallback block includes the stats footer too.
  const longWithStats: TweetTranslation = {
    ...LONG_TWEET, likes: 4_200, reposts: 120, replies: 18, createdAt: 1_795_343_622,
  };
  const poster = tweetPanelPosterFallback(longWithStats, '');
  assert(poster);
  assert.deepEqual((poster.components[0] as unknown as Component).components!.at(-1), {
    type: ComponentType.TextDisplay,
    content: '-# 4.2K likes · 120 reposts · 18 replies · <t:1795343622:d>',
  });

  // Near the 4,000-character Components V2 ceiling, optional stats are dropped instead of rejecting the block.
  const tightText = 'a'.repeat(3_900);
  const tightBlock = tweetPanelComponents({ ...withStats, text: tightText }, '');
  assert(tightBlock);
  assert.doesNotMatch(JSON.stringify(tightBlock), /166\.4K likes/);

  // Translated text-only embed puts engagement counts in footer and createdAt in timestamp.
  const translatedWithStats: TweetTranslation = {
    ...TRANSLATED_PHOTO, photos: [], media: [], hasMedia: false,
    likes: 166_404, reposts: 9_015, replies: 315, views: 3_206_720, createdAt: 1_795_343_622,
  };
  const embeds = translationEmbeds(translatedWithStats, SOURCE);
  assert(embeds && embeds.length === 1);
  assert.equal(embeds[0].footer?.text, 'Translated from Japanese · 166.4K likes · 9K reposts · 315 replies · 3.2M views');
  assert.equal(embeds[0].timestamp, new Date(1_795_343_622 * 1000).toISOString());

  // Near the 6,000-character embed ceiling, optional stats drop cleanly while keeping the translation label.
  const nearEmbedLimit = translationEmbeds({ ...translatedWithStats, text: 'b'.repeat(5_965) }, SOURCE);
  assert(nearEmbedLimit);
  assert.equal(nearEmbedLimit.at(-1)?.footer?.text, 'Translated from Japanese');

  // End-to-end automatic delivery retains the stats footer through the final controls edit.
  const f = automatic({ translate: false, lookup: async () => withStats });
  await f.run();
  assert.match(JSON.stringify(f.edits.at(-1)), /166\.4K likes · 9K reposts · 315 replies · 3\.2M views · <t:1795343622:d>/);
});
