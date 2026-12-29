import assert from 'node:assert/strict';
import test from 'node:test';
import type { RequestOptions } from 'node:https';
import { createArticleLookup, findArticleLinks, formatArticlePreview, type ArticleLookupOptions } from '../src/services/ArticlePreview';
import { articleAttachments, articleVideoComponents, fitArticleFiles, prepareArticlePosts, withoutArticleFiles } from '../src/services/ArticlePosts';
import { expectedPreviews, inspectPreviews } from '../src/services/PreviewRecovery';
import { classifyTruthSocialStatus, formatTruthSocialPost, parseTruthArchiveFeed, parseTruthSocialPage, parseTruthSocialRelay,
  parseTruthSocialStatus, parseTruthSocialUrl } from '../src/services/TruthSocial';
import { deferred } from './support/discord';

const id = '117497314507062631';
const source = `https://truthsocial.com/@realDonaldTrump/${id}`;
const asset = (path: string) => `https://static-assets-1.truthsocial.com/tmtg:prime-ts-assets/${path}`;
const avatar = asset('accounts/avatars/107/780/original/454286ac07a6f6e6.jpeg');
const photo = asset('media_attachments/files/117/497/original/d2c8ca4d0b00e832.jpg');
const account = (acct = 'realDonaldTrump', display_name = 'Donald J. Trump') => ({ acct, display_name, avatar });
const status = (overrides: Record<string, unknown> = {}) => ({
  id, visibility: 'public', sensitive: false, spoiler_text: '', created_at: '2026-10-24T18:32:17.473Z',
  content: '<p>First &amp; <b>bold</b> line<br/>second @here</p><p>See https://example.com/a</p>',
  account: account(), media_attachments: [{ type: 'image', url: photo, preview_url: photo }],
  replies_count: 1825, reblogs_count: 5164, favourites_count: 17684, reblog: null, quote: null, card: null, ...overrides,
});
const link = parseTruthSocialUrl(source)!;
const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
const fixture = (connect: NonNullable<ArticleLookupOptions['connect']>, extra: ArticleLookupOptions = {}) => {
  const calls: RequestOptions[] = [];
  const lookup = createArticleLookup({ resolve4: async () => ['1.1.1.1'], pageRetryMs: 0, ...extra,
    connect: async (settings, signal) => { calls.push(settings); return connect(settings, signal); } });
  return { lookup, calls };
};
const assetHost = (settings: RequestOptions) => /^static-assets(?:-\d{1,2})?\.truthsocial\.com$/.test(settings.hostname ?? '');
const pageCalls = (calls: RequestOptions[]) => calls.filter(call => !assetHost(call));
const picture = (type = 'image/jpeg', bytes = 4) => new Response(new Uint8Array(bytes).fill(7), { headers: { 'content-type': type } });
const mp4 = (size = 64) => { const bytes = new Uint8Array(size); bytes.set(new TextEncoder().encode('ftyp'), 4);
  return new Response(bytes, { headers: { 'content-type': 'video/mp4' } }); };
const blocked = () => new Response('<!DOCTYPE html><title>Attention Required! | Cloudflare</title>', {
  status: 403, headers: { 'content-type': 'text/html; charset=UTF-8' } });
const placeholder = (url = source) => new Response(`<html><head><title>Truth Social</title><meta property="og:title" content="Truth Social">
  <meta property="og:url" content="${url}"><meta property="og:type" content="website"></head><body></body></html>`,
{ headers: { 'content-type': 'text/html' } });
const archiveMediaUrl = (name: string) => `https://truth-archive.us-iad-1.linodeobjects.com/attachments/18700/${name}`;
const archiveItem = (postId: string, body: string, extra = '') => `<item>
  <title><![CDATA[Image post]]></title><description><![CDATA[${body}]]></description><dc:creator>Donald J. Trump</dc:creator>
  <pubDate>Sat, 24 Oct 2026 18:32:17 +0000</pubDate><truth:originalUrl>https://truthsocial.com/@realDonaldTrump/${postId}</truth:originalUrl>
  <truth:originalId>${postId}</truth:originalId><archive:postType>original</archive:postType><archive:removed>false</archive:removed>${extra}</item>`;
const feed = (...items: string[]) => new Response(`<?xml version="1.0"?><rss><channel>${items.join('')}</channel></rss>`,
  { headers: { 'content-type': 'application/xml;charset=UTF-8' } });

test('Truth Social rejects Unicode whitespace content warnings on posts and boosts without exposing warned quotes', () => {
  assert(parseTruthSocialStatus(status(), link));
  for (const spoiler_text of ['\u00a0', '\u2003', '\u3000', ' \u00a0\t', undefined, null, false, 7]) {
    assert.equal(parseTruthSocialStatus(status({ spoiler_text }), link), null, String(JSON.stringify(spoiler_text)));
    assert.equal(parseTruthSocialStatus(status({ reblog: status({ spoiler_text }) }), link), null);
    const post = parseTruthSocialStatus(status({ quote: status({ spoiler_text, content: '<p>Warned quote</p>' }) }), link);
    assert(post);
    assert(!JSON.stringify(post).includes('Warned quote'));
  }
});

test('Truth Social videos upload bounded MP4s from either allowed CDN and prepare a single panel with avatar and fallback', async () => {
  for (const videoUrl of [asset('media_attachments/files/123/original/movie.mp4'), archiveMediaUrl('movie.mp4')]) {
    const f = fixture(async settings => settings.hostname === 'truthsocial.com'
      ? json(status({ media_attachments: [{ type: 'video', url: videoUrl, preview_url: photo }] }))
      : settings.path?.endsWith('.mp4') ? mp4(15 * 1024 * 1024) : picture());
    const posts = (await prepareArticlePosts([source], f.lookup))!;
    assert(posts);
    assert.deepEqual(articleAttachments(posts).map(file => file.name).sort(), [`truth-${id}-avatar.jpg`, `truth-${id}.mp4`].sort());
    assert.equal(posts[0].embeds[0].image, undefined);
    assert.doesNotMatch(posts[0].embeds[0].description ?? '', /Play video|open the post to play/);
    const components = articleVideoComponents(posts, 'Shared by someone');
    assert(components);
    assert.match(JSON.stringify(components), new RegExp(`attachment://truth-${id}\\.mp4`));
    const [fallback] = fitArticleFiles(posts, false);
    assert.equal(fallback.files, undefined);
    assert.deepEqual(fallback.embeds[0].image, { url: photo });
    assert.match(fallback.embeds[0].description!, /Play video/);
    const call = f.calls.find(call => call.path?.endsWith('.mp4'))!;
    assert(call);
    assert.equal((call.headers as Record<string, string>).authorization, undefined);
    assert.equal((call.headers as Record<string, string>).cookie, undefined);
    await f.lookup(source);
    assert.equal(f.calls.filter(call => call.path?.endsWith('.mp4')).length, 1, 'validated bytes are cached');
  }
});

test('Truth Social video download rejects oversized, malformed, redirected and stalled media but retains the poster and link', async () => {
  const videoUrl = asset('media_attachments/files/123/original/movie.mp4');
  const variants = [
    () => { const response = mp4(); response.headers.set('content-length', String(15 * 1024 * 1024 + 1)); return response; },
    () => mp4(15 * 1024 * 1024 + 1),
    () => new Response(new Uint8Array(64), { headers: { 'content-type': 'video/mp4' } }),
    () => { const response = mp4(); response.headers.set('content-type', 'text/html'); return response; },
    () => new Response(mp4().body, { status: 302, headers: { 'content-type': 'video/mp4', location: 'https://evil.com/movie.mp4' } }),
    () => { throw Error('unavailable'); },
  ];
  for (const respond of variants) {
    const f = fixture(async settings => settings.hostname === 'truthsocial.com'
      ? json(status({ media_attachments: [{ type: 'video', url: videoUrl, preview_url: photo }] }))
      : settings.path?.endsWith('.mp4') ? respond() : picture());
    const posts = (await prepareArticlePosts([source], f.lookup))!;
    assert(!articleAttachments(posts).some(file => file.name?.endsWith('.mp4')));
    assert.match(posts[0].embeds[0].description!, /Play video/);
    assert.equal(articleVideoComponents(posts, ''), null);
    assert(!f.calls.some(call => call.hostname === 'evil.com'));
  }
  const stalled = fixture(async (settings, signal) => settings.hostname === 'truthsocial.com'
    ? json(status({ media_attachments: [{ type: 'video', url: videoUrl, preview_url: photo }] }))
    : settings.path?.endsWith('.mp4')
      ? new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      : picture(), { videoTimeoutMs: 350 });
  const posts = (await prepareArticlePosts([source], stalled.lookup))!;
  assert(posts);
  assert(!articleAttachments(posts).some(file => file.name?.endsWith('.mp4')));
  assert.match(posts[0].embeds[0].description!, /Play video/);
});

test('Truth Social video uploads require the exact post filename and source media URL', () => {
  const videoUrl = asset('media_attachments/files/123/original/movie.mp4');
  const post = parseTruthSocialStatus(status({ media_attachments: [{ type: 'video', url: videoUrl, preview_url: photo }] }), link)!;
  const file = { name: `truth-${id}.mp4`, url: videoUrl, data: new Uint8Array([1]) };
  assert.equal(formatTruthSocialPost({ ...post, files: [file] }).length, 1);
  for (const bad of [{ ...file, name: 'unrelated.mp4' }, { ...file, name: 'truth-117497314507062632.mp4' },
    { ...file, url: asset('media_attachments/files/456/original/other.mp4') },
    { ...file, url: photo }, { ...file, data: new Uint8Array() }]) {
    assert.deepEqual(formatTruthSocialPost({ ...post, files: [bad] }), [], bad.name + ' ' + bad.url);
  }
});

test('Truth Social video windows stay capped at fifteen seconds when the operator requests thirty', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error('synthetic timeout')), ms);
    return controller.signal;
  });
  const started = deferred();
  const videoUrl = asset('media_attachments/files/123/original/movie.mp4');
  let downloadSignal: AbortSignal | undefined;
  const f = fixture(async (settings, signal) => {
    if (settings.hostname === 'truthsocial.com') return json(status({
      media_attachments: [{ type: 'video', url: videoUrl, preview_url: photo }],
    }));
    if (!settings.path?.endsWith('.mp4')) return picture();
    downloadSignal = signal;
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(mp4()), 14_900);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
      started.resolve();
    });
  }, { videoTimeoutMs: 30_000 });
  const pending = prepareArticlePosts([source], f.lookup);
  await started.promise;
  // The 250 ms media margin must expire before 15 s; the whole request is still current at 14.9 s.
  t.mock.timers.tick(14_900);
  const posts = await pending;
  assert(posts, 'the post survives the bounded video timeout');
  assert.equal(downloadSignal?.aborted, true);
  assert(!articleAttachments(posts).some(file => file.name?.endsWith('.mp4')));
  assert.deepEqual(posts[0].embeds[0].image, { url: `attachment://truth-${id}.jpg` });
  assert.match(posts[0].embeds[0].description!, /Play video/);
});

test('Truth Social video gets its own window after metadata and caller cancellation still stops it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const videoUrl = asset('media_attachments/files/123/original/movie.mp4');
  for (const cancel of [false, true]) {
    const controller = new AbortController();
    const f = fixture(async (settings, signal) => {
      if (settings.hostname === 'truthsocial.com') {
        const ready = new Promise(resolve => setTimeout(resolve, 30));
        t.mock.timers.tick(30);
        await ready;
        return json(status({ media_attachments: [{ type: 'video', url: videoUrl }] }));
      }
      if (!settings.path?.endsWith('.mp4')) return picture();
      if (cancel) controller.abort();
      const downloaded = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 100);
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
      });
      t.mock.timers.tick(100);
      await downloaded;
      return mp4();
    }, { timeoutMs: 80, videoTimeoutMs: 500 });
    const posts = await prepareArticlePosts([source], f.lookup, controller.signal);
    if (cancel) assert.equal(posts, null);
    else { assert(posts); assert(articleAttachments(posts).some(file => file.name === `truth-${id}.mp4`)); }
  }
});

test('Truth Social post permalinks normalize; profiles, API paths and lookalikes do not', () => {
  assert.deepEqual(parseTruthSocialUrl(source), { id, handle: 'realDonaldTrump', url: source });
  assert.deepEqual(parseTruthSocialUrl(`https://www.truthsocial.com/@realDonaldTrump/posts/${id}/?ref=x#top`),
    { id, handle: 'realDonaldTrump', url: source });
  for (const value of ['https://truthsocial.com/@realDonaldTrump', `https://truthsocial.com/api/v1/statuses/${id}`,
    `http://truthsocial.com/@a/${id}`, `https://truthsocial.com:443/@a/${id}`, `https://evil.truthsocial.com/@a/${id}`,
    `https://truthsocial.com.evil.com/@a/${id}`, `https://truthsocial.com/@a/../${id}`, `https://truthsocial.com/@a-b/${id}`,
    `https://truthsocial.com/@a/${id}/embed`, `https://truthsocial.com/users/a/statuses/${id}`]) {
    assert.equal(parseTruthSocialUrl(value), null, value);
  }
  assert.deepEqual(findArticleLinks(`look ${source}`), [source]);
});

test('public statuses become one inert card with author, text, first image, counts and time', () => {
  const post = parseTruthSocialStatus(status(), link)!;
  const [card, ...rest] = formatTruthSocialPost(post);
  assert.equal(rest.length, 0);
  assert.equal(card.url, source);
  assert.equal(card.title, 'Truth Social post');
  assert.deepEqual(card.author, { name: 'Donald J. Trump (@realDonaldTrump)', url: 'https://truthsocial.com/@realDonaldTrump', icon_url: avatar });
  assert.equal(card.description, 'First & bold line\nsecond @​here\n\nSee [example.com/a](<https://example.com/a>)');
  assert.deepEqual(card.image, { url: photo });
  assert.equal(card.footer?.text, 'Truth Social · 1.8K replies · 5.2K ReTruths · 17.7K likes');
  assert.equal(card.timestamp, '2026-10-24T18:32:17.473Z');
});

test('image-only, video, link-card, quote and ReTruth posts keep their context', () => {
  const imageOnly = formatTruthSocialPost(parseTruthSocialStatus(status({ content: '<p></p>' }), link)!)[0];
  assert.equal(imageOnly.description, undefined);
  assert.deepEqual(imageOnly.image, { url: photo });

  const poster = asset('media_attachments/files/1/small/poster.png');
  const video = formatTruthSocialPost(parseTruthSocialStatus(status({ content: '', media_attachments: [
    { type: 'video', url: asset('media_attachments/files/1/original/clip.mp4'), preview_url: poster }] }), link)!)[0];
  assert.deepEqual(video.image, { url: poster });
  assert.equal(video.description, `**[▶ Play video](${asset('media_attachments/files/1/original/clip.mp4')})**`);
  const foreignVideo = formatTruthSocialPost(parseTruthSocialStatus(status({ content: '', media_attachments: [
    { type: 'video', url: 'https://evil.example/clip.mp4', preview_url: poster }] }), link)!)[0];
  assert.match(foreignVideo.description!, /Video: open the post to play it/);

  const cardImage = asset('cache/preview_cards/images/078/original/6daa042738f6a693.jpg');
  const linked = formatTruthSocialPost(parseTruthSocialStatus(status({ media_attachments: [],
    card: { title: 'Exclusive | Story', provider_name: 'nypost.com', image: cardImage } }), link)!)[0];
  assert.deepEqual(linked.image, { url: cardImage });
  assert.match(linked.description!, /\*\*Link:\*\* Exclusive \\\| Story · nypost\.com$/);

  const quoted = formatTruthSocialPost(parseTruthSocialStatus(status({ media_attachments: [],
    content: '<p><span class="quote-inline"><br/>RT: https://truthsocial.com/users/a/statuses/1</span>Endorsed</p>',
    quote: { visibility: 'public', sensitive: false, spoiler_text: '', account: account('second_acct', 'Second'), content: '<p>Original</p>' } }), link)!)[0];
  assert.equal(quoted.description, 'Endorsed\n\n**Quoting Second (@​second\\_acct)**\n> Original');

  const reposted = parseTruthSocialStatus(status({ content: '', media_attachments: [], account: account('reposter', 'Reposter'),
    reblog: status({ id: '1', account: account('origin', 'Origin'), content: '<p>Original text</p>', media_attachments: [] }) }), link)!;
  const repost = formatTruthSocialPost(reposted)[0];
  assert.equal(repost.url, `https://truthsocial.com/@reposter/${id}`);
  assert.equal(repost.title, 'ReTruthed by Reposter');
  assert.equal(repost.author?.name, 'Origin (@origin)');
  assert.equal(repost.description, 'Original text');
});

test('the longest markdown-heavy post still fits Discord embed limits', () => {
  const heavy = '*_-#'.repeat(5000);
  const [card] = formatTruthSocialPost(parseTruthSocialStatus(status({ content: `<p>${heavy}</p>`,
    media_attachments: [{ type: 'video', preview_url: photo }], card: { title: heavy, provider_name: heavy },
    quote: { visibility: 'public', sensitive: false, spoiler_text: '', account: account('q', heavy), content: heavy } }), link)!);
  assert.ok(card.description!.length <= 4096, String(card.description!.length));
  assert.ok(card.author!.name.length <= 256 && card.title!.length <= 256 && card.footer!.text.length <= 2048);
});

test('mismatched, private, sensitive, warned, empty or foreign-media statuses are rejected or stripped', () => {
  for (const overrides of [{ id: '1' }, { visibility: 'private' }, { visibility: 'direct' }, { sensitive: true },
    { spoiler_text: 'CW' }, { content: '', media_attachments: [] }, { account: { acct: 'bad@remote.example' } },
    { media_attachments: 'nope' }, { reblog: status({ visibility: 'private' }) }, { content: 7 }]) {
    assert.equal(parseTruthSocialStatus(status(overrides), link), null, JSON.stringify(overrides));
  }
  const foreign = parseTruthSocialStatus(status({ media_attachments: [{ type: 'image', url: 'https://evil.example/a.jpg' }],
    account: { ...account(), avatar: 'https://static-assets-1.truthsocial.com/a/../b.jpg' } }), link)!;
  assert.equal(foreign.image, undefined);
  assert.equal(foreign.author.avatar, undefined);
  assert.deepEqual(formatTruthSocialPost({ ...foreign, image: 'https://evil.example/a.jpg' }), []);
  assert.deepEqual(formatTruthSocialPost({ ...foreign, url: 'https://example.com/@a/1' }), []);
  const hidden = parseTruthSocialStatus(status({ quote: { visibility: 'private', account: account(), content: 'secret' } }), link)!;
  assert.equal(hidden.quote, undefined);
});

test('the article lookup requests the public status API and prepares a confirmable card with uploaded media', async () => {
  const f = fixture(async settings => assetHost(settings) ? picture(settings.path!.includes('avatars') ? 'image/png' : 'image/jpeg') : json(status()));
  const prepared = await prepareArticlePosts([`https://truthsocial.com/@realDonaldTrump/posts/${id}`], f.lookup);
  assert.equal(f.calls[0].hostname, 'truthsocial.com');
  assert.equal(f.calls[0].path, `/api/v1/statuses/${id}`);
  assert.equal((f.calls[0].headers as Record<string, string>).accept, 'application/json');
  // Discord cannot fetch Truth Social's media hosts, so the bot downloads the image and avatar once each.
  assert.deepEqual(f.calls.slice(1).map(call => call.path).sort(), [new URL(avatar).pathname, new URL(photo).pathname].sort());
  assert.equal(prepared?.length, 1);
  const [card] = prepared![0].embeds;
  assert.equal(card.url, source);
  assert.deepEqual(card.image, { url: `attachment://truth-${id}.jpg` });
  assert.equal(card.author?.icon_url, `attachment://truth-${id}-avatar.png`);
  assert.deepEqual(articleAttachments(prepared!).map(file => file.name), [`truth-${id}.jpg`, `truth-${id}-avatar.png`]);
  const original = `https://truthsocial.com/@realDonaldTrump/posts/${id}`;
  const expected = expectedPreviews(original, `<${original}>`, [], prepared!);
  assert.equal(expected.length, 1);
  // Discord reports each upload at its own CDN address.
  const cdn = (name: string) => `https://cdn.discordapp.com/attachments/123456789012345678/223456789012345678/${name}?ex=1&is=2&hm=3`;
  const delivered = { ...card, image: { url: cdn(`truth-${id}.jpg`) }, author: { ...card.author!, icon_url: cdn(`truth-${id}-avatar.png`) } };
  assert.equal(inspectPreviews([delivered], expected).ok, true);
  assert.equal(inspectPreviews([{ ...card }], expected).ok, true);
  assert.equal(inspectPreviews([{ ...delivered, description: 'changed' }], expected).ok, false);
  for (const url of [cdn(`truth-${id}-avatar.png`), photo, `https://cdn.discordapp.com.evil.com/attachments/123456789012345678/223456789012345678/truth-${id}.jpg`,
    `https://evil.example/attachments/123456789012345678/223456789012345678/truth-${id}.jpg`]) {
    assert.equal(inspectPreviews([{ ...delivered, image: { url } }], expected).ok, false, url);
  }
  // Repeated lookups reuse the cached download.
  await f.lookup(original);
  assert.equal(f.calls.length, 3);
});

test('media that cannot be downloaded or attached keeps its original address', async () => {
  for (const respond of [() => blocked(), () => picture('text/html'), () => picture('image/svg+xml'), () => picture('image/jpeg', 0),
    () => picture('image/jpeg', 9 * 1024 * 1024), () => { throw new Error('reset'); }]) {
    const f = fixture(async settings => assetHost(settings) ? respond() : json(status()));
    const [card] = (await prepareArticlePosts([source], f.lookup))![0].embeds;
    assert.deepEqual(card.image, { url: photo });
    assert.equal(card.author?.icon_url, avatar);
  }
  // A download still running near the lookup deadline is abandoned; the card keeps its original addresses.
  const slow = fixture((settings, signal) => assetHost(settings) ? new Promise<Response>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })) : Promise.resolve(json(status())), { timeoutMs: 400 });
  const [late] = (await prepareArticlePosts([source], slow.lookup))![0].embeds;
  assert.deepEqual(late.image, { url: photo });
  // An oversized avatar is dropped on its own; the post image is still uploaded.
  const big = fixture(async settings => assetHost(settings)
    ? picture('image/jpeg', settings.path!.includes('avatars') ? 2 * 1024 * 1024 : 4) : json(status()));
  const prepared = (await prepareArticlePosts([source], big.lookup))!;
  assert.deepEqual(prepared[0].embeds[0].image, { url: `attachment://truth-${id}.jpg` });
  assert.equal(prepared[0].embeds[0].author?.icon_url, avatar);
  // Without Attach Files, or past the per-message budget, the card links the originals and uploads nothing.
  for (const fitted of [fitArticleFiles(prepared, false), withoutArticleFiles(prepared)]) {
    assert.deepEqual(fitted[0].embeds[0].image, { url: photo });
    assert.equal(fitted[0].files, undefined);
    assert.equal(articleAttachments(fitted).length, 0);
  }
  assert.deepEqual(fitArticleFiles(prepared, true), prepared);
  const crowded = Array.from({ length: 7 }, (_, index) => ({ ...prepared[0], files: [{ ...prepared[0].files![0], name: `truth-${index}.jpg` }] }));
  assert.equal(articleAttachments(fitArticleFiles(crowded, true)).length, 0);
  // The formatter refuses files that do not belong to the post.
  const post = parseTruthSocialStatus(status(), link)!;
  for (const files of [[{ name: 'evil.jpg', url: photo, data: new Uint8Array(1) }], [{ name: `truth-${id}.jpg`, url: 'https://evil.example/a.jpg', data: new Uint8Array(1) }],
    [{ name: `truth-${id}.jpg`, url: photo, data: new Uint8Array(0) }]]) {
    assert.deepEqual(formatTruthSocialPost({ ...post, files }), []);
  }
});

test('placeholder pages, redirects, non-JSON and oversized bodies from every source leave the original', async () => {
  for (const respond of [
    () => placeholder(),
    () => new Response(null, { status: 302, headers: { location: 'https://truthsocial.com/login' } }),
    () => json(status(), { 'content-encoding': 'gzip' }),
    () => new Response('{', { headers: { 'content-type': 'application/json' } }),
    () => json({ ...status(), padding: 'x'.repeat(600 * 1024) }),
    blocked,
  ]) {
    const f = fixture(async () => respond());
    assert.equal(await f.lookup(source), null);
    assert.equal(f.calls[0].path, `/api/v1/statuses/${id}`);
    // Status API, archive feed, oEmbed author and two page visits; nothing else is requested.
    assert.deepEqual(new Set(f.calls.map(call => `${call.hostname}${call.path!.replace(/\?.*/, '')}`)), new Set([
      `truthsocial.com/api/v1/statuses/${id}`, 'www.trumpstruth.org/feed', 'truthsocial.com/api/oembed', `truthsocial.com/@realDonaldTrump/${id}`]));
    assert.ok(f.calls.length <= 5);
  }
  // A Truth Social preview never falls back to the generic placeholder metadata path.
  assert.deepEqual(formatArticlePreview({ source, url: source, title: 'Truth Social', publisher: 'Truth Social' }), []);
});

test('when the status API is blocked, @realDonaldTrump posts come from the archive feed with playable video', async () => {
  const videoId = '117504332756417928', poster = archiveMediaUrl('poster/1bb08d8ba8020647-1f16488fe142.jpg');
  const archived = feed(
    archiveItem(id, `<p></p><p><a href="${archiveMediaUrl('d2c8ca4d0b00e832-c85da474c153.jpg')}">View image</a></p>`,
      `<media:content url="${archiveMediaUrl('d2c8ca4d0b00e832-c85da474c153.jpg')}" medium="image"><media:thumbnail url="${photo}" /></media:content>`),
    archiveItem(videoId, '<p>Watch &amp; share</p>',
      `<media:content url="${archiveMediaUrl('02ca0a8f8b012c1f-40c7a9f5027b.mp4')}" medium="video"><media:thumbnail url="${poster}" /></media:content>`));
  const f = fixture(async settings => settings.hostname === 'www.trumpstruth.org' ? archived.clone() : blocked());
  const [image] = (await prepareArticlePosts([source], f.lookup))![0].embeds;
  assert.deepEqual(image.image, { url: archiveMediaUrl('d2c8ca4d0b00e832-c85da474c153.jpg') });
  assert.equal(image.author?.name, 'Donald J. Trump (@realDonaldTrump)');
  assert.equal(image.footer?.text, 'Truth Social · via Trump’s Truth archive');
  assert.equal(image.timestamp, '2026-10-24T18:32:17.000Z');
  assert.equal(image.description, undefined);
  const [video] = (await prepareArticlePosts([`https://truthsocial.com/@realDonaldTrump/${videoId}`], f.lookup))![0].embeds;
  assert.deepEqual(video.image, { url: poster });
  assert.equal(video.description, `Watch & share\n\n**[▶ Play video](${archiveMediaUrl('02ca0a8f8b012c1f-40c7a9f5027b.mp4')})**`);
  assert.equal(f.calls.filter(call => call.hostname === 'www.trumpstruth.org').length, 1, 'the feed is cached across lookups');
});

test('archive entries must match, remain published and use the archive or Truth Social media hosts', () => {
  const xml = (item: string) => `<rss>${item}</rss>`;
  const parse = (item: string, target = link) => parseTruthArchiveFeed(xml(item), target);
  assert.equal(parse(archiveItem('1', '<p>Other</p>')), null);
  assert.equal(parse(archiveItem(id, '<p>Gone</p>').replace('<archive:removed>false', '<archive:removed>true')), null);
  assert.equal(parse(archiveItem(id, '<p>Hi</p>').replace(`@realDonaldTrump/${id}</truth:originalUrl>`, '@realDonaldTrump/2</truth:originalUrl>')), null);
  assert.equal(parse(archiveItem(id, '<p>Hi</p>'), parseTruthSocialUrl(`https://truthsocial.com/@someoneElse/${id}`)!), null);
  const foreign = parse(archiveItem(id, '<p>Hi</p>', '<media:content url="https://evil.example/a.mp4" medium="video"><media:thumbnail url="https://evil.example/a.jpg" /></media:content>'))!;
  assert.equal(foreign.videoUrl, undefined);
  assert.equal(foreign.image, undefined);
  assert.equal(foreign.video, true);
  assert.deepEqual(formatTruthSocialPost({ ...foreign, videoUrl: 'https://evil.example/a.mp4' }), []);
});

test('other accounts fall back to Truth Social page metadata after the warming visit', async () => {
  const other = 'https://truthsocial.com/@TeamTrump/113902121017724220';
  const teamAvatar = asset('accounts/avatars/1/original/team.png');
  let visits = 0;
  const f = fixture(async settings => {
    if (settings.path!.startsWith('/api/oembed')) return json({ author_name: 'Team Trump', author_url: 'https://truthsocial.com/@TeamTrump' });
    if (settings.path === '/@TeamTrump/113902121017724220') {
      return ++visits === 1 ? placeholder(other) : new Response(`<html><head><title>Official portrait</title>
        <meta property="og:title" content="Official portrait of First Lady"><meta property="og:description" content="Official portrait of First Lady &amp; more">
        <meta property="og:image" content="${teamAvatar}"><meta property="og:url" content="${other}"></head><body></body></html>`,
      { headers: { 'content-type': 'text/html' } });
    }
    return blocked();
  });
  const [card] = (await prepareArticlePosts([other], f.lookup))![0].embeds;
  assert.equal(visits, 2);
  assert.ok(!f.calls.some(call => call.hostname === 'www.trumpstruth.org'));
  assert.deepEqual(card.author, { name: 'Team Trump (@TeamTrump)', url: 'https://truthsocial.com/@TeamTrump', icon_url: teamAvatar });
  assert.equal(card.description, 'Official portrait of First Lady & more');
  assert.equal(card.footer?.text, 'Truth Social');
  assert.equal(card.image, undefined);
  assert.equal(parseTruthSocialPage({ url: other, title: 'Truth Social', description: 'x' }, parseTruthSocialUrl(other)!), null);
  assert.equal(parseTruthSocialPage({ url: source, title: 't', description: 'x' }, parseTruthSocialUrl(other)!), null);
});

const relay = { hostname: 'relay.example.workers.dev', token: 'r'.repeat(40) };

test("when the status API blocks this host, a configured relay serves any account's status, video included", async () => {
  const videoId = '117507817818004689', other = `https://truthsocial.com/@WhiteHouse/${videoId}`;
  const clip = asset('media_attachments/files/117/507/original/bea9456685d25a9d.mp4');
  const poster = asset('media_attachments/thumbnails/117/507/original/b07222c171ec6af7.jpg');
  const f = fixture(async settings => settings.hostname === relay.hostname ? json(status({ id: videoId,
    account: account('WhiteHouse', 'The White House'), content: '<p>Watch</p>',
    media_attachments: [{ type: 'video', url: clip, preview_url: poster }] })) : blocked(), { truthSocialRelay: relay });
  const [card] = (await prepareArticlePosts([other], f.lookup))![0].embeds;
  assert.deepEqual(pageCalls(f.calls).map(call => `${call.hostname}${call.path}`), [`truthsocial.com/api/v1/statuses/${videoId}`,
    `${relay.hostname}/status/${videoId}`]);
  assert.equal((f.calls[0].headers as Record<string, string>).authorization, undefined);
  assert.equal((f.calls[1].headers as Record<string, string>).authorization, `Bearer ${relay.token}`);
  assert.equal(card.author?.name, 'The White House (@WhiteHouse)');
  assert.deepEqual(card.image, { url: poster });
  assert.equal(card.description, `Watch\n\n**[▶ Play video](${clip})**`);
  assert.equal(card.footer?.text, 'Truth Social · 1.8K replies · 5.2K ReTruths · 17.7K likes');
});

test('a reachable status API skips the relay; a failing relay falls through; a relay never answers for a different post', async () => {
  const direct = fixture(async () => json(status()), { truthSocialRelay: relay });
  assert.equal((await direct.lookup(source))?.truthSocial?.via, 'api');
  assert.deepEqual(pageCalls(direct.calls).map(call => call.hostname), ['truthsocial.com']);
  const down = fixture(async settings => settings.hostname === relay.hostname
    ? new Response('upstream 403', { status: 502, headers: { 'content-type': 'text/plain' } }) : blocked(), { truthSocialRelay: relay });
  assert.equal(await down.lookup(source), null);
  assert.deepEqual(down.calls.slice(0, 2).map(call => call.hostname), ['truthsocial.com', relay.hostname]);
  assert.ok(down.calls.some(call => call.hostname === 'www.trumpstruth.org'), 'the archive and page fallbacks still run');
  const wrong = fixture(async settings => settings.hostname === relay.hostname ? json(status({ id: '1' })) : blocked(),
    { truthSocialRelay: relay });
  assert.equal(await wrong.lookup(source), null);
  // The relay token goes only to the relay.
  assert.ok(wrong.calls.filter(call => call.hostname !== relay.hostname)
    .every(call => !('authorization' in (call.headers as Record<string, string>))));
});

test("image-only posts by any account use the page's original first image when every API route is blocked", async () => {
  const other = 'https://truthsocial.com/@WhiteHouse/117496479654563409';
  const files = asset('media_attachments/files/117/496/479/500/000/001');
  let visits = 0;
  const f = fixture(async settings => {
    if (settings.path === '/@WhiteHouse/117496479654563409') {
      return ++visits === 1 ? placeholder(other) : new Response(`<html><head>
        <meta property="og:image" content="${files}/small/a1b2c3.jpg"><meta property="og:url" content="${other}"></head></html>`,
      { headers: { 'content-type': 'text/html' } });
    }
    return blocked();
  });
  const [card] = (await prepareArticlePosts([other], f.lookup))![0].embeds;
  assert.deepEqual(card.image, { url: `${files}/original/a1b2c3.jpg` });
  assert.equal(card.description, undefined);
  assert.deepEqual(card.author, { name: 'WhiteHouse (@WhiteHouse)', url: 'https://truthsocial.com/@WhiteHouse' });
  // An avatar is not post media, and a page with neither text nor media is not a post.
  assert.equal(parseTruthSocialPage({ url: other, image: avatar }, parseTruthSocialUrl(other)!), null);
  assert.equal(parseTruthSocialPage({ url: other, image: `${files}/small/../a.jpg` }, parseTruthSocialUrl(other)!), null);
});

test('relay settings need both an https origin and a long token', () => {
  assert.equal(parseTruthSocialRelay(undefined, ' '), undefined);
  assert.deepEqual(parseTruthSocialRelay('https://Relay.Example.workers.dev/', relay.token), relay);
  for (const [url, token] of [['https://relay.example.workers.dev', undefined], [undefined, relay.token],
    ['https://relay.example.workers.dev', 'short'], ['http://relay.example.workers.dev', relay.token],
    ['https://relay.example.workers.dev/status', relay.token], ['https://user@relay.example.workers.dev', relay.token],
    ['https://relay.example.workers.dev:8443', relay.token], ['https://1.2.3.4', relay.token], ['https://localhost', relay.token]]) {
    assert.throws(() => parseTruthSocialRelay(url, token), /TRUTH_SOCIAL_RELAY/, `${url} ${token}`);
  }
});

test('classifyTruthSocialStatus separates explicit matching-ID restrictions from transient or mismatched payloads', () => {
  assert.equal(classifyTruthSocialStatus(status(), link).kind, 'post');
  assert.equal(classifyTruthSocialStatus(status({ visibility: 'unlisted' }), link).kind, 'post');
  for (const restricted of [
    status({ sensitive: true }),
    status({ spoiler_text: 'CW' }),
    status({ spoiler_text: '\u00a0' }),
    status({ visibility: 'private' }),
    status({ visibility: 'direct' }),
    status({ visibility: 'group' }),
    status({ reblog: status({ sensitive: true }) }),
    status({ reblog: status({ spoiler_text: 'NSFW' }) }),
    status({ reblog: status({ visibility: 'private' }) }),
    { id, sensitive: true },
  ]) {
    assert.equal(classifyTruthSocialStatus(restricted, link).kind, 'restricted', JSON.stringify(restricted));
  }
  for (const unavailable of [
    status({ id: '1', sensitive: true }),
    status({ id: '1', visibility: 'private' }),
    { error: 'Not found' },
    { id, visibility: 'public', sensitive: false, spoiler_text: '', content: '', media_attachments: [] },
    null,
    'not json',
  ]) {
    assert.equal(classifyTruthSocialStatus(unavailable, link).kind, 'unavailable', JSON.stringify(unavailable));
  }
});

test('matching-ID explicit restrictions from the Truth Social API stop relay, archive and page fallbacks', async () => {
  const archived = feed(archiveItem(id, '<p>Archived copy that must not leak</p>'));
  const pageHtml = `<html><head><title>Leaked page</title><meta property="og:title" content="Leaked page">
    <meta property="og:description" content="Public page metadata that must not leak">
    <meta property="og:url" content="${source}"></head><body></body></html>`;
  for (const payload of [
    status({ sensitive: true }),
    status({ spoiler_text: 'Content warning' }),
    status({ spoiler_text: '\u00a0' }),
    status({ visibility: 'private' }),
    status({ visibility: 'direct' }),
    status({ reblog: status({ sensitive: true }) }),
    status({ reblog: status({ visibility: 'private' }) }),
    { id, sensitive: true },
  ]) {
    const f = fixture(async settings => {
      if (settings.hostname === 'truthsocial.com' && settings.path === `/api/v1/statuses/${id}`) return json(payload);
      if (settings.hostname === relay.hostname) return json(status());
      if (settings.hostname === 'www.trumpstruth.org') return archived.clone();
      if (settings.path?.startsWith('/api/oembed')) return json({ author_name: 'Donald J. Trump', author_url: 'https://truthsocial.com/@realDonaldTrump' });
      return new Response(pageHtml, { headers: { 'content-type': 'text/html' } });
    }, { truthSocialRelay: relay });
    assert.equal(await f.lookup(source), null, JSON.stringify(payload));
    assert.deepEqual(f.calls.map(call => `${call.hostname}${call.path}`), [`truthsocial.com/api/v1/statuses/${id}`],
      'no relay, archive, oEmbed or page request may follow an explicit restriction');
  }
});

test('matching-ID explicit restrictions from the relay stop archive and page fallbacks', async () => {
  const archived = feed(archiveItem(id, '<p>Archived copy that must not leak</p>'));
  const pageHtml = `<html><head><title>Leaked page</title><meta property="og:title" content="Leaked page">
    <meta property="og:description" content="Public page metadata that must not leak">
    <meta property="og:url" content="${source}"></head><body></body></html>`;
  for (const payload of [
    status({ sensitive: true }),
    status({ spoiler_text: 'NSFW' }),
    status({ visibility: 'private' }),
    status({ visibility: 'direct' }),
    status({ reblog: status({ spoiler_text: 'CW' }) }),
  ]) {
    const f = fixture(async settings => {
      if (settings.hostname === relay.hostname) return json(payload);
      if (settings.hostname === 'www.trumpstruth.org') return archived.clone();
      if (settings.path?.startsWith('/api/oembed')) return json({ author_name: 'Donald J. Trump', author_url: 'https://truthsocial.com/@realDonaldTrump' });
      if (settings.path === `/@realDonaldTrump/${id}`) return new Response(pageHtml, { headers: { 'content-type': 'text/html' } });
      return blocked();
    }, { truthSocialRelay: relay });
    assert.equal(await f.lookup(source), null, JSON.stringify(payload));
    assert.deepEqual(f.calls.map(call => `${call.hostname}${call.path}`),
      [`truthsocial.com/api/v1/statuses/${id}`, `${relay.hostname}/status/${id}`],
      'no archive, oEmbed or page request may follow a relay restriction');
  }
});

test('transient API and relay failures or mismatched IDs still fall back to relay, archive or public page metadata', async () => {
  const archived = feed(archiveItem(id, '<p>Recovered from archive</p>'));
  for (const relayFailure of [
    () => new Response('upstream 503', { status: 503, headers: { 'content-type': 'text/plain' } }),
    () => { throw new Error('network reset'); },
    () => new Response('{invalid', { headers: { 'content-type': 'application/json' } }),
    () => json(status({ id: '1', sensitive: true })),
  ]) {
    const f = fixture(async settings => {
      if (settings.hostname === 'truthsocial.com' && settings.path === `/api/v1/statuses/${id}`) return blocked();
      if (settings.hostname === relay.hostname) return relayFailure();
      if (settings.hostname === 'www.trumpstruth.org') return archived.clone();
      return blocked();
    }, { truthSocialRelay: relay });
    const result = await f.lookup(source);
    assert.equal(result?.truthSocial?.via, 'archive');
    assert.equal(result?.truthSocial?.text, 'Recovered from archive');
  }
  const transientDirect = fixture(async settings => {
    if (settings.hostname === 'truthsocial.com' && settings.path === `/api/v1/statuses/${id}`) throw new Error('socket hang up');
    if (settings.hostname === relay.hostname) return json(status({ media_attachments: [], account: account('realDonaldTrump', 'Donald J. Trump') }));
    return blocked();
  }, { truthSocialRelay: relay });
  assert.equal((await transientDirect.lookup(source))?.truthSocial?.via, 'api');

  const other = 'https://truthsocial.com/@TeamTrump/113902121017724220';
  let pageVisits = 0;
  const adultPage = fixture(async settings => {
    if (settings.path === '/@TeamTrump/113902121017724220') {
      pageVisits++;
      return new Response(`<html><head><title>Rated post</title><meta name="RATING" content="RTA-5042-1996-1400-1577-RTA">
        <meta property="og:title" content="Rated post"><meta property="og:description" content="Adult post">
        <meta property="og:url" content="${other}"></head><body></body></html>`, { headers: { 'content-type': 'text/html' } });
    }
    return blocked();
  });
  assert.equal(await adultPage.lookup(other), null);
  assert.equal(pageVisits, 1, 'an adult-rated Truth Social page stops immediately without retrying');
});
