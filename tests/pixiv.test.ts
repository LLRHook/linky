import assert from 'node:assert/strict';
import test from 'node:test';
import type { RequestOptions } from 'node:https';
import { createPixivLookup, findPixivLinks, formatPixivPost, parsePixivPost, parsePixivUrl, pixivEligibility, pixivImage, type PixivLookupOptions } from '../src/services/Pixiv';
import { createArticleLookup, parseArticleUrl } from '../src/services/ArticlePreview';
import { articleEmbeds, findAuthoredLinks, hasMixedArticleLinks, prepareArticlePosts } from '../src/services/ArticlePosts';
import { expectedPreviews, inspectPreviews } from '../src/services/PreviewRecovery';
import { manualLinks } from '../src/commands/fix';
import { REWRITE_PLATFORMS } from '../src/services/LinkConfiguration';

import { id, source, link, photo, metadata, pages } from './fixtures/pixiv';
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
function fixture(respond?: NonNullable<PixivLookupOptions['connect']>, options: PixivLookupOptions = {}) {
  const calls: RequestOptions[] = [];
  const lookup = createPixivLookup({ resolve4: async () => ['1.1.1.1'], ...options, connect: async (settings, signal) => {
    calls.push(settings); return respond ? respond(settings, signal) : json(settings.path?.endsWith('/pages') ? pages() : metadata());
  } });
  return { lookup, calls };
}

test('Pixiv exact artwork URL canonicalization rejects profiles novels legacy malformed IDs and unsafe origins', () => {
  for (const host of ['www.pixiv.net', 'pixiv.net']) for (const prefix of ['', 'en/', 'ja/']) {
    assert.deepEqual(parsePixivUrl(`https://${host}/${prefix}artworks/${id}/?tracking=1#part`), link);
  }
  for (const raw of ['http://www.pixiv.net/artworks/1', 'https://www.pixiv.net:443/artworks/1', 'https://u@www.pixiv.net/artworks/1',
    'https://www.pixiv.net.evil.com/artworks/1', 'https://i.pximg.net/artworks/1', 'https://novel.pixiv.net/artworks/1', 'https://www.pixiv.net/other/../artworks/1',
    'https://www.pixiv.net/users/1', 'https://www.pixiv.net/novel/show.php?id=1', 'https://www.pixiv.net/tags/art',
    'https://www.pixiv.net/member_illust.php?illust_id=1', 'https://www.pixiv.net/artworks/0', 'https://www.pixiv.net/artworks/01',
    'https://www.pixiv.net/artworks/-1', 'https://www.pixiv.net/artworks/1e3', 'https://www.pixiv.net/artworks/1/extra',
    'https://www.pixiv.net/artworks/%31', 'https://www.pixiv.net/english/artworks/1', 'https://www.pixiv.net/artworks/123456789012345678901']) {
    assert.equal(parsePixivUrl(raw), null, raw);
  }
  assert.deepEqual(findPixivLinks(`Read [art](https://pixiv.net/en/artworks/${id}?x=1). ${source}`), [source]);
  for (const text of [`<${source}>`, `\`${source}\``, `||${source}||`, `${source} !nolinky`, `https://other.test/?url=${source}`]) assert.deepEqual(findPixivLinks(text), []);
});

test('Pixiv article exclusion is unconditional for every URL and both toggle states with zero generic requests', async () => {
  const calls: string[] = [];
  const articles = createArticleLookup({ resolve4: async host => { calls.push(host); return ['1.1.1.1']; } });
  for (const enabled of [false, true]) for (const path of [`artworks/${id}`, `en/artworks/${id}`, 'users/1', 'novel/show.php?id=1', 'member_illust.php?illust_id=1']) {
    const raw = `https://www.pixiv.net/${path}`;
    assert.equal(parseArticleUrl(raw), null);
    assert.equal(await articles(raw), null);
    assert.deepEqual(findAuthoredLinks(raw, enabled ? ['articles', 'pixiv'] : ['articles']), enabled && parsePixivUrl(raw) ? [source] : []);
  }
  assert.equal(parseArticleUrl('https://sub.pixiv.net/artworks/1'), null);
  assert.deepEqual(calls, []);
  assert.deepEqual(manualLinks(source, { rewritePlatforms: ['articles'] }), []);
  assert.deepEqual(manualLinks(source, { rewritePlatforms: ['pixiv'] }), [{ source, fixed: `<${source}>` }]);
  assert(REWRITE_PLATFORMS.includes('pixiv'));
});

test('Pixiv strict rating visibility type and artwork identity gate runs before pages or media', async () => {
  const cases: [Record<string, unknown>, string][] = [
    ...[1, 2, undefined, null, '0', false, -1].map(xRestrict => [{ xRestrict }, 'restricted'] as [Record<string, unknown>, string]),
    ...[undefined, null, '0', 1].map(restrict => [{ restrict }, 'restricted'] as [Record<string, unknown>, string]),
    ...[undefined, null, true, 'false'].map(isUnlisted => [{ isUnlisted }, 'restricted'] as [Record<string, unknown>, string]),
    ...[2, 3, undefined, null, '0'].map(illustType => [{ illustType }, 'unsupported'] as [Record<string, unknown>, string]),
    [{ illustId: '1' }, 'unavailable'], [{ illustId: undefined }, 'unavailable'], [{ illustId: {} }, 'unavailable'],
    ...[0, -1, 1.5, '3', undefined, 1001].map(pageCount => [{ pageCount }, 'failed'] as [Record<string, unknown>, string]),
  ];
  for (const [overrides, expected] of cases) {
    assert.equal(pixivEligibility(metadata(overrides), id), expected, JSON.stringify(overrides));
    const f = fixture(async () => json(metadata(overrides)));
    assert.equal(await f.lookup(source), null);
    assert.equal(f.calls.length, 1, 'No pages lookup or media request for ineligible metadata');
    assert.match(f.lookup.describe(source), /Restricted|Unsupported|Unavailable|failed/);
  }
  for (const value of [null, {}, { error: true, body: metadata().body }, { error: 'false', body: metadata().body }, { error: false, body: null }]) {
    assert.equal(parsePixivPost(value, pages(), link), null);
  }
  for (const illustType of [0, 1]) assert.equal(pixivEligibility(metadata({ illustType, illustId: Number(id) }), id), null);
});

test('Pixiv media allowlist prefers regular then small and refuses an incomplete or unapproved gallery', () => {
  for (const invalid of ['http://i.pximg.net/a.jpg', 'https://i.pximg.net.evil.com/a.jpg', 'https://u@i.pximg.net/a.jpg',
    'https://i.pximg.net:443/a.jpg', 'https://other.com/a.jpg', 'https://i.pximg.net/a/../a.jpg',
    'https://i.pximg.net/a.svg', 'https://i.pximg.net/a.gif', 'https://i.pximg.net/a.jpg?q=1', 'https://i.pximg.net/a.jpg#x']) {
    assert.equal(pixivImage(invalid), null, invalid);
    assert.equal(parsePixivPost(metadata({ pageCount: 1 }), { error: false, body: [{ urls: { regular: invalid } }] }, link), null);
    const fallback = parsePixivPost(metadata({ pageCount: 1 }), { error: false, body: [{ urls: { regular: invalid, small: photo(0) } }] }, link);
    assert.deepEqual(fallback?.images, [photo(0)]);
  }
  assert.deepEqual(parsePixivPost(metadata({ pageCount: 1 }), { error: false, body: [{ urls: { regular: photo(0), small: photo(1) } }] }, link)?.images, [photo(0)]);
  for (const response of [null, {}, { error: true, body: pages().body }, { error: false, body: [] }, pages(2), pages(4),
    { error: false, body: [pages(1).body[0], pages(1).body[0], pages(1).body[0]] }]) assert.equal(parsePixivPost(metadata(), response, link), null);
});

test('Pixiv single multi and partial galleries preserve order attribution canonical identity count and exact confirmation', async () => {
  for (const count of [1, 3, 4, 12]) {
    const f = fixture(async settings => json(settings.path?.endsWith('/pages') ? pages(count) : metadata({ pageCount: count })));
    const posts = await prepareArticlePosts([source], f.lookup);
    assert(posts); assert.equal(posts.length, 1); assert.equal(posts[0].retainSource, true);
    const cards = articleEmbeds(posts);
    assert.equal(cards.length, Math.min(count, 4));
    assert.deepEqual(cards.map(card => card.image?.url), Array.from({ length: Math.min(count, 4) }, (_, i) => photo(i)));
    assert(cards.every(card => card.url === source));
    assert.equal(cards[0].author?.name, 'Jane_Doe - Artist (she/her)');
    assert.equal(cards[0].author?.url, source);
    assert.equal(cards[0].title, '\\*\\*Title\\*\\* & art');
    assert.equal(cards[0].description, 'Hi @\u200beveryone world [evil.com](<https://evil.com/>)', 'no markup or mention, and the link shows where it goes');
    if (count > 4) assert.equal(cards[0].footer!.text, 'Pixiv \u00b7 Showing 4/12 images');
    else assert.equal(cards[0].footer!.text, 'Pixiv');
    const expected = expectedPreviews(`https://pixiv.net/en/artworks/${id}?x=1`, `<${source}>`, [], posts);
    assert.equal(expected[0].platform, 'pixiv');
    assert.equal(inspectPreviews(cards, expected).ok, true);
    for (const wrong of [[...cards].reverse(), cards.slice(1), [{ ...cards[0], image: { url: photo(99) } }, ...cards.slice(1)],
      [{ ...cards[0], author: { name: 'Other artist' } }, ...cards.slice(1)], [{ ...cards[0], footer: { text: 'Wrong count' } }, ...cards.slice(1)]]) {
      if (JSON.stringify(wrong) !== JSON.stringify(cards)) assert.equal(inspectPreviews(wrong, expected).ok, false);
    }
    assert.deepEqual(f.calls.map(call => call.path), [`/ajax/illust/${id}`, `/ajax/illust/${id}/pages`]);
    assert(f.calls.every(call => call.hostname === 'www.pixiv.net'));
    assert.match(f.lookup.describe(source), count > 4 ? /Partial gallery/ : /complete ordered/);
    await f.lookup(source); assert.equal(f.calls.length, 2, 'bounded memory cache avoids repeating metadata');
  }
  const post = parsePixivPost(metadata(), pages(), link)!;
  assert.deepEqual(formatPixivPost({ ...post, images: ['https://evil.com/a.jpg'] }), []);
  assert.deepEqual(formatPixivPost({ ...post, available: 0 }), []);
  assert.deepEqual(formatPixivPost({ ...post, url: 'https://pixiv.net/artworks/1' }), []);
  // Exact U+00B7 middle-dot footer assertions for AI and partial+AI cases (prevents mojibake regression).
  const aiComplete = parsePixivPost(metadata({ aiType: 2 }), pages(3), link)!;
  assert.equal(formatPixivPost(aiComplete)[0].footer!.text, 'Pixiv \u00b7 AI-generated');
  const aiPartial = parsePixivPost(metadata({ aiType: 2, pageCount: 12 }), pages(12), link)!;
  assert.equal(formatPixivPost(aiPartial)[0].footer!.text, 'Pixiv \u00b7 Showing 4/12 images \u00b7 AI-generated');
  // Mixed-link guard treats enabled Pixiv artworks as authored links.
  assert.equal(hasMixedArticleLinks(`${source} https://x.com/user/status/1`, ['pixiv', 'x']), true);
  assert.equal(hasMixedArticleLinks(`${source} https://x.com/user/status/1`, ['pixiv', 'articles', 'x']), true);
  assert.equal(hasMixedArticleLinks(`${source} https://www.pixiv.net/artworks/999`, ['pixiv', 'x']), false);
  assert.equal(hasMixedArticleLinks(`${source} https://x.com/user/status/1`, ['articles', 'x']), false);
});

test('Pixiv transport pins public DNS and sends no cookie Referer or CDN request; blocks redirects headers oversize and bad JSON', async () => {
  const f = fixture(); await f.lookup(source);
  for (const request of f.calls) {
    assert.equal(request.protocol, 'https:'); assert.equal(request.servername, 'www.pixiv.net');
    assert.equal(request.rejectUnauthorized, true); assert.equal(request.agent, false); assert.equal(request.maxHeaderSize, 8192);
    assert.deepEqual(Object.keys(request.headers!), ['accept', 'accept-encoding', 'user-agent']);
    let address: unknown;
    (request.lookup as Function)('www.pixiv.net', {}, (_err: unknown, ip: unknown) => { address = ip; });
    assert.equal(address, '1.1.1.1');
  }
  for (const addresses of [[], ['127.0.0.1'], ['1.1.1.1', '10.0.0.1'], ['::1']]) {
    const blocked = fixture(undefined, { resolve4: async () => addresses });
    assert.equal(await blocked.lookup(source), null); assert.equal(blocked.calls.length, 0);
  }
  for (const respond of [
    () => new Response(null, { status: 302, headers: { location: 'https://evil.com/a' } }),
    () => new Response(null, { status: 404 }),
    () => new Response('not json', { headers: { 'content-type': 'application/json' } }),
    () => new Response(JSON.stringify(metadata()), { headers: { 'content-type': 'text/html' } }),
    () => new Response(JSON.stringify(metadata()), { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } }),
    () => new Response('x', { headers: { 'content-type': 'application/json', 'content-length': '524289' } }),
    () => new Response('x'.repeat(524289), { headers: { 'content-type': 'application/json' } }),
  ]) {
    const blocked = fixture(async () => respond());
    assert.equal(await blocked.lookup(source), null); assert.equal(blocked.calls.length, 1);
  }
  // A set-cookie response is discarded; it never becomes a request header for the pages call.
  const cookie = fixture(async settings => new Response(JSON.stringify(settings.path?.endsWith('/pages') ? pages() : metadata()),
    { headers: { 'content-type': 'application/json', 'set-cookie': 'PHPSESSID=synthetic' } }));
  assert(await cookie.lookup(source)); assert.equal(cookie.calls.length, 2);
  assert(cookie.calls.every(call => !('cookie' in call.headers!)));
});

test('Pixiv bounded time admission cancellation expiry and diagnostic reads never request media', async () => {
  let tick = 0;
  const f = fixture(undefined, { now: () => tick });
  assert.match(f.lookup.describe(source), /has not been fetched/); assert.deepEqual(f.calls, []);
  assert.match(f.lookup.describe('https://www.pixiv.net/users/1'), /Unsupported/);
  await f.lookup(source); tick = 300001; assert.match(f.lookup.describe(source), /has not been fetched/);
  await f.lookup(source); assert.equal(f.calls.length, 4);
  const controller = new AbortController(); controller.abort();
  assert.equal(await f.lookup(source, controller.signal), null); assert.equal(f.calls.length, 4);
  const pending = fixture(async () => new Promise(() => {}), { timeoutMs: 5 });
  // Keep the event loop alive while AbortSignal.timeout (unref'ed) expires.
  const alive = setTimeout(() => {}, 100);
  try { assert.equal(await pending.lookup(source), null); } finally { clearTimeout(alive); }
  const saturated = fixture(async () => new Promise(() => {}));
  const controllers = Array.from({ length: 4 }, () => new AbortController());
  const active = controllers.map((c, i) => saturated.lookup(`https://www.pixiv.net/artworks/${i + 1}`, c.signal));
  assert.equal(await saturated.lookup(source), null);
  controllers.forEach(c => c.abort()); await Promise.all(active);
});
