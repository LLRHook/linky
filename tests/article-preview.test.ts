import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { RequestOptions } from 'node:https';
import { createArticleLookup, findArticleLinks, formatArticlePreview, parseArticleUrl,
  type ArticleLookupOptions } from '../src/services/ArticlePreview';
import { myAnimeListHtml, myAnimeListImage, myAnimeListTitle, myAnimeListUrl } from './fixtures/myanimelist';
import { kitpPdf, pdfResponse, pdfTitle, pdfUrl } from './fixtures/pdf';
import { bingItem, bingNewsFeed, telegraphBlocked, telegraphExcerpt, telegraphHeadline, telegraphThumbnail, telegraphUrl,
  telegraphUrlTitle } from './fixtures/telegraph';

const source = 'https://publisher.com/news/story';
const html = (head = '<meta property="og:type" content="article"><meta property="og:title" content="A story">') =>
  `<!doctype html><html><head>${head}</head><body>Do not extract this article body.</body></html>`;
const response = (body = html(), headers: Record<string, string> = {}) => new Response(body, {
  headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
});
const fixture = (connect: NonNullable<ArticleLookupOptions['connect']> = async () => response(), options: ArticleLookupOptions = {}) => {
  const calls: RequestOptions[] = [];
  const lookup = createArticleLookup({ resolve4: async () => ['1.1.1.1'], ...options,
    connect: async (settings, signal) => { calls.push(settings); return connect(settings, signal); } });
  return { lookup, calls };
};

test('article candidates normalize only HTTPS host syntax and discard fragments', () => {
  assert.equal(parseArticleUrl('https://Publisher.COM/news/story?ref=one#section'), 'https://publisher.com/news/story?ref=one');
  assert.equal(parseArticleUrl('https://publisher.com'), 'https://publisher.com/');
  for (const value of [
    'http://publisher.com/a', 'https://user:pass@publisher.com/a', 'https://publisher.com:443/a', 'https://publisher.com:80/a',
    'https://127.0.0.1/a', 'https://2130706433/a', 'https://0x7f000001/a', 'https://[::1]/a', 'https://publisher.com./a',
    'https://localhost/a', 'https://metadata.google.internal/a', 'https://printer.local/a', 'https://server.lan/a',
    'https://publisher.com/a/../b', 'https://publisher.com/%2e%2e/a', 'https://publisher.com\\@evil.com/a',
    'https://publísher.com/a', 'https://publisher.com/a\n', 'https://publisher.com/' + 'a'.repeat(500),
    'https://publisher.com/api/article', 'https://publisher.com/wp-admin/edit', 'https://publisher.com/login',
  ]) assert.equal(parseArticleUrl(value), null, value);
});

test('social platforms, Discord domains, native media players and all provider aliases including arbitrary subdomains are excluded', () => {
  for (const host of ['x.com', 'twitter.com', 't.co', 'instagram.com', 'tiktok.com', 'bsky.app', 'reddit.com', 'redd.it',
    'youtube.com', 'youtu.be', 'twitch.tv', 'erome.com', 'discord.com', 'discord.gg', 'fixupx.com', 'vxtwitter.com', 'fixvx.com',
    'instagram7.com', 'fkinstagram.com', 'g.fkinstagram.com', 'oginstagram.com', 'discordapp.net', 'discord.gift', 'discord.new', 'dis.gd',
    'tenor.com', 'giphy.com', 'imgur.com', 'streamable.com', 'vimeo.com', 'spotify.com', 'soundcloud.com', 'klipy.com', 'tnktok.com', 'bskx.app', 'fxbsky.app', 'vxreddit.com', 'fxtwitch.seria.moe']) {
    assert.equal(parseArticleUrl(`https://${host}/article/news`), null, host);
    assert.equal(parseArticleUrl(`https://anything.${host}/article/news`), null, host);
  }
  assert.equal(parseArticleUrl('https://notyoutube.com/article/story'), 'https://notyoutube.com/article/story');
});

test('Threads domains and www aliases never fetch DNS or article metadata', async () => {
  let resolutions = 0;
  const f = fixture(undefined, { resolve4: async () => { resolutions++; return ['1.1.1.1']; } });
  for (const host of ['threads.com', 'threads.net', 'www.threads.com', 'www.threads.net']) {
    const url = `https://${host}/@public/post/Example123`;
    assert.equal(await f.lookup(url), null, host);
    assert.equal(parseArticleUrl(url), null, host);
    assert.deepEqual(findArticleLinks(url), [], host);
  }
  assert.equal(resolutions, 0, 'excluded hosts never reach DNS');
  assert.equal(f.calls.length, 0, 'excluded hosts never make a network request');
});

test('visible article links deduplicate with a bounded over-limit sentinel and honor opt-out', () => {
  assert.deepEqual(findArticleLinks(`**${source}#one** ${source}#two <https://hidden.com/a> ||https://spoiler.com/a|| \`https://code.com/a\``), [source]);
  assert.deepEqual(findArticleLinks(`${source} !nolinky`), []);
  const links = Array.from({ length: 7 }, (_, i) => `https://publisher.com/a${i}`);
  assert.deepEqual(findArticleLinks(links.join(' ')), links.slice(0, 3));
  assert.deepEqual(findArticleLinks(links.join(' '), 4), links.slice(0, 4));
  assert.deepEqual(findArticleLinks(links.join(' '), 99), links.slice(0, 4));
});

test('publisher metadata produces a compact attributed card without extracting body prose', async () => {
  const f = fixture(async () => response(html(`
    <meta property='og:type' content='article'>
    <meta content='Research &amp; evidence &#x1f4da;' property='og:title'>
    <meta name=description content='A public summary &hellip;'>
    <meta property='og:site_name' content='Publisher Institute'>
    <meta property='og:image' content='https://images.publisher.com/story.jpg'>
    <meta property='article:published_time' content='2025-10-23T11:00:53+00:00'>
    <link href='/news/canonical' rel='canonical'>`)));
  const article = await f.lookup(source + '#section');
  assert.deepEqual(article, { source, url: 'https://publisher.com/news/canonical', title: 'Research & evidence 📚',
    publisher: 'Publisher Institute', description: 'A public summary …', image: 'https://images.publisher.com/story.jpg',
    publishedAt: '2025-10-23T11:00:53.000Z' });
  assert.deepEqual(formatArticlePreview(article!), [{ title: 'Research & evidence 📚', url: article!.url,
    author: { name: 'Publisher: Publisher Institute', url: 'https://publisher.com' },
    footer: { text: 'publisher.com · Article metadata' }, description: 'A public summary …',
    image: { url: 'https://images.publisher.com/story.jpg' }, timestamp: '2025-10-23T11:00:53.000Z' }]);
  assert.ok(!JSON.stringify(article).includes('Do not extract'));
});

test('an actual Manhattan Institute head shape supports article identity, description, and external image', async () => {
  const mi = 'https://manhattan.institute/article/the-fiscal-impact-of-immigration-2025-update';
  const f = fixture(async () => response(html(`<meta property="og:type" content="article">
    <meta property="og:title" content="The Fiscal Impact of Immigration (2025 Update)">
    <meta property="og:site_name" content="Manhattan Institute">
    <meta property="og:description" content="Publisher-provided report description [&hellip;]">
    <meta property="og:url" content="${mi}"><link rel="canonical" href="${mi}">
    <meta property="og:image" content="https://media4.manhattan-institute.org/wp-content/uploads/the-fiscal-impact-of-immigration-2025-update.jpg">`)));
  const result = await f.lookup(mi);
  assert.equal(result?.url, mi); assert.equal(result?.source, mi);
  assert.equal(result?.publisher, 'Manhattan Institute'); assert.ok(result?.image?.endsWith('.jpg'));
});

test('without a Bing News entry the reported Telegraph HTTP 402 produces a labelled URL-title card without invented publisher metadata', async () => {
  const f = fixture(async () => telegraphBlocked());
  const result = await f.lookup(telegraphUrl);
  assert(result);
  assert.equal(result.source, telegraphUrl); assert.equal(result.url, telegraphUrl);
  assert.equal(result.title, telegraphUrlTitle); assert.equal(result.publisher, 'The Telegraph');
  const [card] = formatArticlePreview(result);
  assert.equal(card.title, telegraphUrlTitle); assert.equal(card.url, telegraphUrl);
  assert.equal(card.author?.name, 'Site: The Telegraph');
  assert.equal(card.footer?.text, 'www.telegraph.co.uk · Title from URL');
  assert.equal(card.description, undefined); assert.equal(card.image, undefined); assert.equal(card.timestamp, undefined);
  assert.deepEqual(f.calls.map(call => call.hostname), ['www.telegraph.co.uk', 'www.bing.com'],
    'A blocked publisher triggers only the news-index lookup, never a bypass request');
});

test('Telegraph public metadata takes precedence and blocked link cards expire after fifteen seconds', async () => {
  let now = 0, blocked = true;
  const f = fixture(async () => blocked ? telegraphBlocked() : response(html()), { now: () => now });
  assert.equal((await f.lookup(telegraphUrl))?.title, telegraphUrlTitle);
  blocked = false;
  await f.lookup(telegraphUrl); assert.equal(f.calls.length, 2);
  now = 15001;
  const result = await f.lookup(telegraphUrl);
  assert.equal(result?.title, 'A story'); assert.equal(f.calls.length, 3);
  assert.equal(formatArticlePreview(result!)[0].footer?.text, 'www.telegraph.co.uk · Article metadata');
});

test('a blocked Telegraph card requires the exact publisher host and a real dated article path', async () => {
  for (const url of [telegraphUrl.replace('www.telegraph.co.uk', 'telegraph.co.uk.evil.com'),
    telegraphUrl.replace('www.telegraph.co.uk', 'other.telegraph.co.uk'), telegraphUrl.replace('www.telegraph.co.uk', 'publisher.com'),
    telegraphUrl.replace('/2026/10/28/', '/2026/02/30/'), telegraphUrl.replace('/2026/10/28/', '/2026/13/28/'),
    'https://www.telegraph.co.uk/football/', 'https://www.telegraph.co.uk/account/2026/10/28/a-fake-story/',
    'https://www.telegraph.co.uk/football/2026/10/28/%40everyone-click-here/',
    'https://www.telegraph.co.uk/football/2026/10/28/123-456-789/']) {
    assert.equal(await fixture(async () => telegraphBlocked()).lookup(url), null, url);
  }
  const tracked = telegraphUrl.replace('www.telegraph.co.uk', 'telegraph.co.uk') + '?ref=discord#section';
  const result = await fixture(async () => telegraphBlocked()).lookup(tracked);
  assert.equal(result?.url, tracked.replace('#section', '')); assert.equal(result?.title, telegraphUrlTitle);
});

test('Telegraph missing pages, login errors and unavailable responses never become URL-title cards', async () => {
  for (const status of [401, 403, 404, 410, 429, 500, 503]) {
    assert.equal(await fixture(async () => new Response('', { status, headers: { 'content-type': 'text/html' } }))
      .lookup(telegraphUrl), null, String(status));
  }
  assert.equal(await fixture(async () => response(html('<title>Not an article</title>'))).lookup(telegraphUrl), null);
  assert.equal(await fixture(async () => new Response('', { status: 402, headers: { 'content-type': 'application/json' } }))
    .lookup(telegraphUrl), null);
  assert.equal(await fixture(async () => new Response('<title>Subscribe to read</title>', { status: 402,
    headers: { 'content-type': 'text/html' } })).lookup(telegraphUrl), null);
});

test('Telegraph refusal bodies keep their small byte limit, public DNS and cancellation checks', async () => {
  assert.equal(await fixture(async () => new Response('valid TollBit Token ' + 'x'.repeat(4096), {
    status: 402, headers: { 'content-type': 'text/html' },
  })).lookup(telegraphUrl), null);
  const privateHost = fixture(async () => telegraphBlocked(), { resolve4: async () => ['127.0.0.1'] });
  assert.equal(await privateHost.lookup(telegraphUrl), null); assert.equal(privateHost.calls.length, 0);
  let cancelled = false;
  const stalled = fixture(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
    status: 402, headers: { 'content-type': 'text/html' },
  }), { timeoutMs: 15 });
  assert.equal(await stalled.lookup(telegraphUrl), null); assert.equal(cancelled, true);
});

test('a Telegraph redirect cannot substitute another article or import a foreign source into a blocked card', async () => {
  for (const [requested, destination] of [[telegraphUrl, telegraphUrl.replace('mao-joke', 'other-story')], [source, telegraphUrl]]) {
    const f = fixture(async () => f.calls.length === 1 ? new Response(null, { status: 302, headers: { location: destination } }) : telegraphBlocked());
    assert.equal(await f.lookup(requested), null);
  }
  const f = fixture(async () => f.calls.length === 1 ? new Response(null, { status: 301,
    headers: { location: telegraphUrl } }) : telegraphBlocked());
  assert.equal((await f.lookup(telegraphUrl.replace('www.', '')))?.title, telegraphUrlTitle);
});

const bing = (feed: () => Response | Promise<Response>): NonNullable<ArticleLookupOptions['connect']> =>
  async settings => settings.hostname === 'www.bing.com' ? feed() : telegraphBlocked();

test('the reported Telegraph HTTP 402 uses the Bing News entry for the exact article URL', async () => {
  let now = 0;
  const f = fixture(bing(() => bingNewsFeed()), { now: () => now });
  const result = await f.lookup(telegraphUrl);
  assert.deepEqual(result, { source: telegraphUrl, url: telegraphUrl, title: telegraphHeadline, publisher: 'The Telegraph',
    indexedBy: 'Bing News', description: telegraphExcerpt, image: telegraphThumbnail });
  const [search] = f.calls.slice(1);
  assert.equal(search.hostname, 'www.bing.com'); assert.equal(search.servername, 'www.bing.com');
  assert.equal(search.path, '/news/search?q=china%20reject%20mbappe%20real%20madrid%20apologies%20mao%20joke%20site%3Atelegraph.co.uk&format=rss');
  const headers = new Headers(search.headers as Record<string, string>);
  assert.equal(headers.get('accept-encoding'), 'identity'); assert.equal(headers.has('cookie'), false);
  assert.deepEqual(formatArticlePreview(result!), [{ title: telegraphHeadline, url: telegraphUrl,
    author: { name: 'Publisher: The Telegraph', url: 'https://www.telegraph.co.uk' },
    footer: { text: 'www.telegraph.co.uk · Headline via Bing News' }, description: telegraphExcerpt,
    image: { url: telegraphThumbnail } }]);
  // A real headline is cached like publisher metadata, not like the 15-second URL-title card.
  now = 15001; await f.lookup(telegraphUrl); assert.equal(f.calls.length, 2);
  now = 300001; await f.lookup(telegraphUrl); assert.equal(f.calls.length, 4);
});

test('Bing News entries for other articles, lookalike hosts or foreign images are never used', async () => {
  const other = telegraphUrl.replace('mao-joke', 'other-story');
  for (const items of [[bingItem(other, 'Another headline')], [bingItem(telegraphUrl.replace('www.telegraph.co.uk', 'telegraph.co.uk.evil.com'), 'Fake')],
    [bingItem(telegraphUrl.replace('/football/', '/news/'), 'Wrong section')], [bingItem(telegraphUrl, '')], []]) {
    const result = await fixture(bing(() => bingNewsFeed(items))).lookup(telegraphUrl);
    assert.equal(result?.title, telegraphUrlTitle); assert.equal(result?.titleFromUrl, true); assert.equal(result?.indexedBy, undefined);
  }
  for (const image of ['https://evil.com/th?id=ONUT.x&amp;pid=News', 'http://www.bing.com/th?id=../../x&amp;pid=News', 'javascript:alert(1)']) {
    const result = await fixture(bing(() => bingNewsFeed([bingItem(telegraphUrl, telegraphHeadline, image)]))).lookup(telegraphUrl);
    assert.equal(result?.title, telegraphHeadline); assert.equal(result?.image, undefined);
    assert.equal(formatArticlePreview({ ...result!, image })[0].image, undefined);
  }
  assert.equal(formatArticlePreview({ source, url: source, title: 'A', publisher: 'B', image: telegraphThumbnail })[0].image, undefined,
    'Bing thumbnails are accepted only on news-index cards');
});

test('Bing News failures and slow responses fall back to the URL-title card within the lookup deadline', async () => {
  const stalled = (): Promise<Response> => new Promise(() => undefined);
  for (const feed of [() => new Response('', { status: 500 }), () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    () => { throw new Error('connection reset'); }, () => new Response('<rss>' + 'x'.repeat(600 * 1024), { headers: { 'content-type': 'application/xml' } }),
    stalled]) {
    const started = Date.now();
    const result = await fixture(bing(feed), { timeoutMs: 600 }).lookup(telegraphUrl);
    assert.equal(result?.title, telegraphUrlTitle); assert.ok(Date.now() - started < 600);
  }
});

test('only the TollBit refusal of a dated Telegraph article triggers a Bing News lookup', async () => {
  for (const blocked of [() => new Response('<title>Subscribe</title>', { status: 402, headers: { 'content-type': 'text/html' } }),
    () => new Response('', { status: 403, headers: { 'content-type': 'text/html' } })]) {
    const f = fixture(async settings => settings.hostname === 'www.bing.com' ? bingNewsFeed() : blocked());
    assert.equal(await f.lookup(telegraphUrl), null); assert.equal(f.calls.length, 1);
  }
  const f = fixture(bing(() => bingNewsFeed()));
  assert.equal(await f.lookup(source.replace('publisher.com', 'telegraph.co.uk.evil.com')), null);
  assert.ok(f.calls.every(call => call.hostname !== 'www.bing.com'));
});

test('the reported KITP PDF produces a labelled document card from its first-page heading', async () => {
  const bytes = kitpPdf();
  const f = fixture(async () => pdfResponse(bytes, 'application/pdf', { 'content-length': String(bytes.length) }));
  const result = await f.lookup(pdfUrl);
  assert(result?.pdf);
  assert.equal(result.title, pdfTitle); assert.equal(result.url, pdfUrl); assert.equal(result.publisher, 'www.kitp.ucsb.edu');
  assert.match(new Headers(f.calls[0].headers as Record<string, string>).get('accept') ?? '', /application\/pdf/);
  assert.deepEqual(formatArticlePreview(result), [{ title: pdfTitle.replace('-', '\\-'), url: pdfUrl,
    author: { name: 'PDF document: www.kitp.ucsb.edu', url: 'https://www.kitp.ucsb.edu' },
    footer: { text: 'www.kitp.ucsb.edu · Title from first page' }, description: `2 pages · ${Math.round(bytes.length / 1024)} KB`,
    timestamp: '2026-10-27T20:25:56.000Z' }]);
});

test('PDF cards require a PDF body and response type, and never accept compressed or failed responses', async () => {
  const bytes = kitpPdf(), octet = 'application/octet-stream';
  assert.equal((await fixture(async () => pdfResponse(bytes, octet)).lookup(pdfUrl))?.title, pdfTitle);
  assert.equal((await fixture(async () => pdfResponse(bytes, 'application/pdf; charset=binary')).lookup(source))?.title, pdfTitle);
  const rejected: [string, () => Promise<Response>][] = [
    [source, async () => pdfResponse(bytes, octet)],
    [pdfUrl, async () => pdfResponse(Buffer.from('<!doctype html><title>Login</title>'))],
    [pdfUrl, async () => new Response(bytes, { status: 404, headers: { 'content-type': 'application/pdf' } })],
    [pdfUrl, async () => new Response(bytes, { status: 402, headers: { 'content-type': 'application/pdf' } })],
    [pdfUrl, async () => pdfResponse(bytes, 'application/pdf', { 'content-encoding': 'gzip' })],
    [pdfUrl, async () => pdfResponse(bytes, 'image/png')],
  ];
  for (const [url, connect] of rejected) assert.equal(await fixture(connect).lookup(url), null, url);
});

test('large PDFs are read only to a 4 MiB prefix and keep their declared size', async () => {
  let pulled = 0, cancelled = false;
  const head = kitpPdf();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(pulled++ ? new Uint8Array(1024 * 1024) : head); },
    cancel() { cancelled = true; },
  });
  const result = await fixture(async () => pdfResponse(body, 'application/pdf', { 'content-length': String(50 * 1024 * 1024) })).lookup(pdfUrl);
  assert.equal(result?.title, pdfTitle); assert.equal(result?.pdf?.bytes, 50 * 1024 * 1024);
  assert.ok(pulled <= 6, `read ${pulled} chunks`); assert.equal(cancelled, true);
  assert.equal(formatArticlePreview(result!)[0].description, '2 pages · 50 MB');
});

test('PDF card text is literal and labels where its title came from', () => {
  const [card] = formatArticlePreview({ source: pdfUrl, url: pdfUrl, title: '**Notice** @everyone https://evil.com', publisher: 'www.kitp.ucsb.edu',
    pdf: { title: 'ignored', titleSource: 'metadata', author: '@here [x](https://evil.com)', pages: 1, bytes: 900 } });
  assert.equal(card.title, '\\*\\*Notice\\*\\* @\u200beveryone evil.com');
  assert.equal(card.description, 'By @\u200bhere \\[x\\]\\(evil.com\\)\n1 page · 900 bytes');
  assert.equal(card.footer?.text, 'www.kitp.ucsb.edu · Title from document metadata'); assert.equal(card.timestamp, undefined);
  assert.equal(formatArticlePreview({ source: pdfUrl, url: pdfUrl, title: 'Report.pdf', publisher: 'www.kitp.ucsb.edu',
    pdf: { title: 'Report.pdf', titleSource: 'file name' } })[0].footer?.text, 'www.kitp.ucsb.edu · Title from file name');
});

test('the reported MyAnimeList anime uses its synopsis and full-size cover without requiring Article metadata', async () => {
  const f = fixture(async () => response(myAnimeListHtml));
  const result = await f.lookup(myAnimeListUrl);
  assert(result);
  assert.equal(result.source, myAnimeListUrl); assert.equal(result.url, myAnimeListUrl);
  assert.equal(result.title, myAnimeListTitle); assert.equal(result.image, myAnimeListImage);
  const [card] = formatArticlePreview(result);
  assert.equal(card.author?.name, 'Source: MyAnimeList.net');
  assert.equal(card.footer?.text, 'myanimelist.net · Anime metadata');
  assert.equal(card.image?.url, myAnimeListImage); assert.equal(card.thumbnail, undefined);
  assert(card.description && card.description.length <= 300 && card.description.endsWith('…'));
  assert(!JSON.stringify(result).includes('Body prose'));
});

test('MyAnimeList catalogue identities ignore slugs and tracking on exact approved hosts', async () => {
  for (const requested of ['https://myanimelist.net/anime/61578', myAnimeListUrl + '?utm_source=discord#synopsis',
    'https://www.myanimelist.net/anime/61578/Old_title/']) {
    const canonical = requested.includes('www.') ? myAnimeListUrl.replace('://', '://www.') : myAnimeListUrl;
    const page = myAnimeListHtml.replaceAll(myAnimeListUrl, canonical);
    const result = await fixture(async () => response(page)).lookup(requested);
    assert.equal(result?.url, canonical, requested);
    assert.equal(result?.title, myAnimeListTitle, requested);
  }
});

test('MyAnimeList manga entries use books.book metadata and a Manga label', async () => {
  const manga = 'https://myanimelist.net/manga/148467/Super_no_Ura_de_Yani_Suu_Futari';
  const result = await fixture(async () => response(html(`<meta property="og:type" content="books.book">
    <meta property="og:title" content="Super no Ura de Yani Suu Futari">
    <meta property="og:site_name" content="MyAnimeList.net"><meta property="og:url" content="${manga}">
    <meta property="og:description" content="A publisher-provided manga synopsis.">
    <meta property="og:image" content="https://cdn.myanimelist.net/images/manga/3/267255.jpg">`)))
    .lookup('https://myanimelist.net/manga/148467');
  assert(result);
  const [card] = formatArticlePreview(result);
  assert.equal(card.url, manga); assert.equal(card.footer?.text, 'myanimelist.net · Manga metadata');
  assert.equal(card.author?.name, 'Source: MyAnimeList.net');
  assert.equal(card.image?.url, 'https://cdn.myanimelist.net/images/manga/3/267255.jpg');
});

test('MyAnimeList anime films use video.movie metadata without claiming an embedded player', async () => {
  const movie = 'https://myanimelist.net/anime/199/Sen_to_Chihiro_no_Kamikakushi';
  const result = await fixture(async () => response(html(`<meta property="og:type" content="video.movie">
    <meta property="og:title" content="Sen to Chihiro no Kamikakushi"><meta property="og:url" content="${movie}">
    <meta property="og:site_name" content="MyAnimeList.net">`))).lookup(movie);
  assert(result);
  assert.equal(result.title, 'Sen to Chihiro no Kamikakushi');
  const [card] = formatArticlePreview(result);
  assert.equal(card.footer?.text, 'myanimelist.net · Anime metadata'); assert.equal(card.video, undefined);
});

test('MyAnimeList HTTP-downgrade redirects retain the public HTTPS requirement', async () => {
  const f = fixture(async () => new Response(null, { status: 301, headers: {
    location: myAnimeListUrl.replace('https:', 'http:'),
  } }));
  assert.equal(await f.lookup(myAnimeListUrl.replace('://', '://www.')), null);
  assert.equal(f.calls.length, 1);
});

test('the MyAnimeList exception excludes lookalike hosts, subdomains and non-entry paths', async () => {
  for (const requested of ['https://myanimelist.net.evil.com/anime/61578/Title',
    'https://notmyanimelist.net/anime/61578/Title', 'https://api.myanimelist.net/anime/61578/Title',
    'https://myanimelist.net/', 'https://myanimelist.net/anime.php', 'https://myanimelist.net/profile/member',
    myAnimeListUrl + '/video', myAnimeListUrl + '/reviews', 'https://myanimelist.net/anime/0/Title']) {
    const page = myAnimeListHtml.replaceAll(myAnimeListUrl, requested);
    assert.equal(await fixture(async () => response(page)).lookup(requested), null, requested);
  }
  assert.equal(await fixture(async () => response(myAnimeListHtml.replace('video.tv_show', 'books.book'))).lookup(source), null);
});

test('MyAnimeList catalogue metadata must match the requested entry, canonical and exact content type', async () => {
  for (const page of [
    myAnimeListHtml.replace('video.tv_show', 'website'), myAnimeListHtml.replace('video.tv_show', 'video.other'),
    myAnimeListHtml.replace('video.tv_show', 'books.book'),
    myAnimeListHtml.replace(`content="${myAnimeListTitle}"`, 'content=""'),
    myAnimeListHtml.replace(`property="og:url"`, 'property="ignored"'),
    myAnimeListHtml.replace(myAnimeListUrl, myAnimeListUrl.replace('/61578/', '/1/')),
    myAnimeListHtml.replace(myAnimeListUrl, 'https://evil.com/anime/61578/Title'),
    myAnimeListHtml.replace('</head>', '<link rel="canonical" href="/anime/1/Other"></head>'),
    myAnimeListHtml.replace('</head>', '<link rel="canonical" href="/profile/member"></head>'),
  ]) assert.equal(await fixture(async () => response(page)).lookup(myAnimeListUrl), null, page);
  let calls = 0;
  const f = fixture(async () => ++calls === 1
    ? new Response(null, { status: 302, headers: { location: myAnimeListUrl } }) : response(myAnimeListHtml));
  assert.equal(await f.lookup(myAnimeListUrl.replace('/61578/', '/1/')), null);
});

test('actual player metadata still excludes MyAnimeList entries and malformed metadata cannot spoof support', async () => {
  for (const media of ['<meta property="og:video" content="https://media.myanimelist.net/trailer.mp4">',
    '<meta property="og:video:url" content="https://media.myanimelist.net/trailer.mp4">',
    '<meta property="og:video:secure_url" content="https://media.myanimelist.net/trailer.mp4">',
    '<meta name="twitter:player:stream" content="https://media.myanimelist.net/trailer.mp4">']) {
    const page = myAnimeListHtml.replace('</head>', media + '</head>');
    assert.equal(await fixture(async () => response(page)).lookup(myAnimeListUrl), null, media);
  }
  assert.equal(await fixture(async () => response(myAnimeListHtml.replace('content="summary"', 'content="player"')))
    .lookup(myAnimeListUrl), null);
  const tags = myAnimeListHtml.slice(myAnimeListHtml.indexOf('<meta'), myAnimeListHtml.indexOf('</head>'));
  for (const page of [html(`<!-- ${tags} -->`), html(`<template>${tags}</template>`),
    html(`<script>const fake = '${tags}'</script>`), '<html><head></head><body>' + tags + '</body></html>']) {
    assert.equal(await fixture(async () => response(page)).lookup(myAnimeListUrl), null);
  }
});

test('generic websites, body metadata, malformed metadata and script/comment/template spoofing stay untouched', async () => {
  const fake = '<meta property="og:type" content="article"><meta property="og:title" content="Spoof">';
  for (const body of [
    html('<title>A site</title><meta property="og:type" content="website">'),
    `<html><head><title>A site</title></head><body>${fake}</body></html>`,
    html(`<!-- ${fake} --><title>A site</title>`),
    html(`<script>const fake = '${fake}'</script><title>A site</title>`),
    html(`<style>/* ${fake} */</style><title>A site</title>`),
    html(`<template>${fake}</template><title>A site</title>`),
    html(`<noscript>${fake}</noscript><title>A site</title>`),
    html('<meta property="og:type" content="article">'),
    html('<script type="application/ld+json">not json</script>'),
  ]) assert.equal(await fixture(async () => response(body)).lookup(source), null, body);
});

test('bounded JSON-LD article requires Schema.org context, headline and matching page identity', async () => {
  const article = { '@type': 'NewsArticle', headline: 'Structured story', url: source,
    publisher: { name: 'Publisher' }, description: 'Only metadata', image: { url: '/story.png' }, datePublished: '2026-01-02' };
  const render = (value: unknown) => html(`<script type="application/ld+json">${JSON.stringify(value)}</script>`);
  for (const value of [{ '@context': 'https://schema.org', ...article },
    { '@context': 'http://schema.org', '@graph': [article] }, [{ '@context': 'https://schema.org/', ...article }]]) {
    const result = await fixture(async () => response(render(value))).lookup(source);
    assert.equal(result?.title, 'Structured story'); assert.equal(result?.image, 'https://publisher.com/story.png');
    assert.equal(result?.publishedAt, '2026-01-02T00:00:00.000Z');
  }
  for (const value of [article, { '@context': 'https://evil.com', ...article },
    { '@context': 'https://schema.org', ...article, url: 'https://evil.com/news/story' },
    { '@context': 'https://schema.org', ...article, url: 'https://publisher.com/other' },
    { '@context': 'https://schema.org', ...article, '@type': 'WebPage' },
    { '@context': 'https://schema.org', ...article, headline: '' }]) {
    assert.equal(await fixture(async () => response(render(value))).lookup(source), null);
  }
});

test('media pages keep their native Discord player even when they also declare an Article', async () => {
  const ld = `<script type="application/ld+json">${JSON.stringify({ '@context': 'http://schema.org', '@type': 'Article',
    headline: 'Crying GIF', url: source })}</script>`;
  assert.equal((await fixture(async () => response(html(ld))).lookup(source))?.title, 'Crying GIF');
  for (const media of ['<meta property="og:type" content="video.other">', '<meta property="og:type" content="music.song">',
    '<meta property="og:video" content="https://media.publisher.com/a.mp4">',
    '<meta property="og:video:secure_url" content="https://media.publisher.com/a.mp4">',
    '<meta name="twitter:card" content="player">',
    '<meta name="twitter:player:stream" content="https://media.publisher.com/a.mp4">']) {
    assert.equal(await fixture(async () => response(html(media + ld))).lookup(source), null, media);
    assert.equal(await fixture(async () => response(html(media + '<meta property="og:type" content="article"><meta property="og:title" content="A">')))
      .lookup(source), null, media);
  }
});

test('canonical and image metadata cannot substitute foreign, private, credentialed or service URLs', async () => {
  for (const bad of ['https://evil.com/other', 'http://publisher.com/news/story', 'https://publisher.com:443/news/story',
    'https://user@publisher.com/news/story', 'https://127.0.0.1/a']) {
    const result = await fixture(async () => response(html(`<meta property="og:type" content="article">
      <meta property="og:title" content="Story"><link rel="canonical" href="${bad}">`))).lookup(source);
    assert.equal(result?.url, source);
  }
  for (const image of ['http://images.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://user@images.com/a.jpg',
    'https://images.com:443/a.jpg', 'https://images.local/a.jpg', 'https://images.com/api/a.jpg', 'https://images.com/redirect']) {
    const result = await fixture(async () => response(html(`<meta property="og:type" content="article">
      <meta property="og:title" content="Story"><meta property="og:image" content="${image}">`))).lookup(source);
    assert.equal(result?.image, undefined, image);
  }
});

test('an unsafe image DNS answer removes only the image and never fetches image bytes', async () => {
  let dns = 0;
  const f = fixture(async () => response(html('<meta property="og:type" content="article"><meta property="og:title" content="Story"><meta property="og:image" content="https://image.com/a.jpg">')),
    { resolve4: async host => { dns++; return host === 'image.com' ? ['127.0.0.1'] : ['1.1.1.1']; } });
  const result = await f.lookup(source);
  assert.equal(result?.title, 'Story'); assert.equal(result?.image, undefined); assert.equal(dns, 2); assert.equal(f.calls.length, 1);
});

test('every redirect hop pins a fresh public DNS answer with verified TLS and no credentials', async () => {
  let dns = 0;
  const f = fixture(async settings => {
    const address = dns === 1 ? '1.1.1.1' : '8.8.8.8';
    assert.equal(settings.servername, settings.hostname); assert.equal(settings.rejectUnauthorized, true);
    assert.equal(settings.agent, false); assert.equal(settings.family, 4); assert.equal(settings.maxHeaderSize, 8192);
    settings.lookup!(String(settings.hostname), {}, (error, actual, family) => {
      assert.equal(error, null); assert.equal(actual, address); assert.equal(family, 4);
    });
    settings.lookup!(String(settings.hostname), { all: true }, (error, actual) => {
      assert.equal(error, null); assert.deepEqual(actual, [{ address, family: 4 }]);
    });
    const headers = new Headers(settings.headers as Record<string, string>);
    assert.equal(headers.get('accept-encoding'), 'identity');
    for (const name of ['cookie', 'authorization', 'referer']) assert.equal(headers.has(name), false);
    return dns === 1 ? new Response(null, { status: 302, headers: { location: '/news/final', 'set-cookie': 'ignored=1' } }) : response();
  }, { resolve4: async () => [++dns === 1 ? '1.1.1.1' : '8.8.8.8'] });
  const result = await f.lookup(source);
  assert.equal(result?.source, source); assert.equal(result?.url, 'https://publisher.com/news/final');
  assert.equal(dns, 2); assert.equal(f.calls.length, 2);
});

test('empty, mixed, private and excessive DNS answers reject before any connection', async () => {
  for (const addresses of [[], ['1.1.1.1', '10.0.0.1'], ['127.0.0.1'], ['169.254.169.254'], ['192.168.1.1'],
    ['172.16.0.1'], ['100.64.0.1'], ['198.18.0.1'], ['::1'], Array(33).fill('1.1.1.1') as string[]]) {
    const f = fixture(async () => assert.fail('Unsafe DNS cannot connect'), { resolve4: async () => addresses });
    assert.equal(await f.lookup(source), null); assert.equal(f.calls.length, 0);
  }
});

test('same-host redirect DNS rebinding is rejected on its second fresh validation', async () => {
  let dns = 0;
  const f = fixture(async () => new Response(null, { status: 301, headers: { location: '/news/final' } }),
    { resolve4: async () => [++dns === 1 ? '1.1.1.1' : '127.0.0.1'] });
  assert.equal(await f.lookup(source), null); assert.equal(dns, 2); assert.equal(f.calls.length, 1);
});

test('redirects to excluded social domains, private hosts, HTTP, explicit ports and cycles are refused', async () => {
  for (const location of ['https://www.youtube.com/post/Ug1234567890', 'https://www.erome.com/a/abc',
    'https://g.fixupx.com/article/one', 'https://127.0.0.1/a', 'http://publisher.com/a',
    'https://publisher.com:443/a', 'https://user@publisher.com/a', source]) {
    const f = fixture(async () => new Response(null, { status: 302, headers: { location } }));
    assert.equal(await f.lookup(source), null, location); assert.equal(f.calls.length, 1);
  }
  const f = fixture(async () => new Response(null, { status: 302, headers: { location: `/news/${f.calls.length}` } }));
  assert.equal(await f.lookup(source), null); assert.equal(f.calls.length, 4);
});

test('only successful identity-encoded HTML is parsed, never binary, login failure or compressed bytes', async () => {
  for (const reply of [new Response(html(), { status: 403 }), response(html(), { 'content-type': 'application/json' }),
    response(html(), { 'content-encoding': 'gzip' }), response(html(), { 'content-encoding': 'br' })]) {
    assert.equal(await fixture(async () => reply).lookup(source), null);
    assert.equal(reply.body?.locked, false);
  }
});

test('head reads cancel the stream immediately and oversized metadata cannot escape the byte budget', async () => {
  let cancelled = 0, pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { pulls++; controller.enqueue(Buffer.from(pulls === 1 ? html() : 'x'.repeat(10000))); },
    cancel() { cancelled++; },
  });
  const f = fixture(async () => new Response(stream, { headers: { 'content-type': 'text/html', 'content-length': '9000000' } }));
  assert.equal((await f.lookup(source))?.title, 'A story'); assert.equal(cancelled, 1); assert.ok(pulls <= 2);
  const oversized = html('<meta property="og:type" content="article">' + 'x'.repeat(512 * 1024));
  assert.equal(await fixture(async () => response(oversized)).lookup(source), null);
});

test('a head longer than the budget keeps the metadata read so far and reading stops there', async () => {
  const start = '<html><head><meta property="og:type" content="article"><meta property="og:title" content="A long page"><style>';
  let read = 0;
  const stream = new ReadableStream<Uint8Array>({ pull(controller) {
    const part = Buffer.from(read ? 'x'.repeat(64 * 1024) : start); read += part.length; controller.enqueue(part); if (read > 2 * 1024 * 1024) controller.close();
  } });
  const f = fixture(async () => new Response(stream, { headers: { 'content-type': 'text/html' } }));
  assert.equal((await f.lookup(source))?.title, 'A long page');
  assert.ok(read <= (512 + 2 * 64) * 1024, `Read ${read} bytes`);
});

test('malformed UTF-8 and incomplete raw scripts fail closed', async () => {
  const bad = new Response(Uint8Array.from([0xc3, 0x28]), { headers: { 'content-type': 'text/html' } });
  assert.equal(await fixture(async () => bad).lookup(source), null);
  assert.equal(await fixture(async () => response(html('<script><meta property="og:type" content="article"><meta property="og:title" content="Spoof">'))).lookup(source), null);
});

test('adversarial missing assignments and unterminated quoted tags cannot block the event loop', async () => {
  for (const head of ['<meta ' + 'a'.repeat(500_000) + '>', '<meta '.repeat(80_000), '<meta content="' + '<meta a="'.repeat(40_000),
    '<meta ' + 'a'.repeat(16_000) + '>', '<meta content=' + 'a'.repeat(500_000)]) {
    const start = performance.now();
    assert.equal(await fixture(async () => response(`<head>${head}</head>`), { timeoutMs: 1 }).lookup(source), null);
    // The old unanchored attribute regex took >500ms at just 40KiB, and many
    // seconds for these inputs; leave generous room for loaded CI runners.
    assert.ok(performance.now() - start < 1000, 'Malformed metadata exceeded the CPU safety budget');
  }
});

test('shared lookups and defensive cache copies expire at their documented positive and negative TTLs', async () => {
  let now = 0, resolve!: (value: Response) => void;
  const f = fixture(async () => new Promise<Response>(done => { resolve = done; }), { now: () => now });
  const one = f.lookup(source), two = f.lookup(source);
  await delay(0); assert.equal(f.calls.length, 1); resolve(response());
  const [first, second] = await Promise.all([one, two]);
  assert.notEqual(first, second); first!.title = 'Mutated';
  assert.equal((await f.lookup(source))?.title, 'A story'); assert.equal(f.calls.length, 1);
  now = 300001;
  const refresh = f.lookup(source); await delay(0); assert.equal(f.calls.length, 2); resolve(response()); await refresh;
  const negative = fixture(async () => response(html('<title>Not an article</title>')), { now: () => now });
  assert.equal(await negative.lookup(source), null); await negative.lookup(source); assert.equal(negative.calls.length, 1);
  now += 15001; await negative.lookup(source); assert.equal(negative.calls.length, 2);
});

test('one cancelled subscriber does not cancel another; all cancelled subscribers abort underlying transport', async () => {
  let resolve!: (value: Response) => void, transportSignal: AbortSignal | undefined;
  const f = fixture(async (_settings, signal) => { transportSignal = signal; return new Promise<Response>(done => { resolve = done; }); });
  const controller = new AbortController();
  const one = f.lookup(source, controller.signal), two = f.lookup(source);
  await delay(0); controller.abort(); assert.equal(await one, null); assert.equal(transportSignal?.aborted, false);
  resolve(response()); assert.equal((await two)?.title, 'A story');
  const abandoned = new AbortController(), next = f.lookup(source + '2', abandoned.signal);
  await delay(0); abandoned.abort(); assert.equal(await next, null); assert.equal(transportSignal?.aborted, true);
  let cancelled = false;
  resolve(new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'text/html' } }));
  await delay(0); assert.equal(cancelled, true);
});

test('timeouts bound stalled DNS and transport and late replies are cancelled without cache insertion', async () => {
  const dns = fixture(async () => assert.fail('DNS never resolves'), { resolve4: async () => new Promise<string[]>(() => undefined), timeoutMs: 15 });
  assert.equal(await dns.lookup(source), null); assert.equal(dns.calls.length, 0);
  let resolve!: (value: Response) => void;
  const f = fixture(async () => new Promise<Response>(done => { resolve = done; }), { timeoutMs: 15 });
  assert.equal(await f.lookup(source), null);
  let cancelled = false;
  resolve(new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'text/html' } }));
  await delay(0); assert.equal(cancelled, true);
  const retry = f.lookup(source); await delay(0); assert.equal(f.calls.length, 2); resolve(response());
  assert.equal((await retry)?.title, 'A story');
});

test('pre-aborted requests do no work and stalled body reads respect cancellation', async () => {
  const pre = new AbortController(); pre.abort();
  const f = fixture(async () => assert.fail('Pre-aborted request must not connect'));
  assert.equal(await f.lookup(source, pre.signal), null); assert.equal(f.calls.length, 0);
  let cancelled = false;
  const stalled = fixture(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }),
    { headers: { 'content-type': 'text/html' } }), { timeoutMs: 15 });
  assert.equal(await stalled.lookup(source), null); assert.equal(cancelled, true);
});

test('global lookup concurrency and per-minute request count are bounded', async () => {
  const controllers = Array.from({ length: 4 }, () => new AbortController());
  const f = fixture(async () => new Promise<Response>(() => undefined));
  const ongoing = controllers.map((controller, i) => f.lookup(source + i, controller.signal));
  await delay(0); assert.equal(f.calls.length, 4);
  assert.equal(await f.lookup(source + 'excess'), null); assert.equal(f.calls.length, 4);
  controllers.forEach(controller => controller.abort()); await Promise.all(ongoing);
  let now = 0;
  const limited = fixture(undefined, { now: () => now });
  for (let i = 0; i < 30; i++) assert.ok(await limited.lookup(source + i));
  assert.equal(await limited.lookup(source + 'excess'), null); assert.equal(limited.calls.length, 30);
  now = 60000; assert.ok(await limited.lookup(source + 'excess')); assert.equal(limited.calls.length, 31);
});

test('cache eviction bounds retained metadata to 100 source entries', async () => {
  let now = 0;
  const f = fixture(undefined, { now: () => now });
  for (let i = 0; i < 101; i++) {
    if (i && i % 30 === 0) now += 60000;
    assert.ok(await f.lookup(source + i));
  }
  assert.equal(f.calls.length, 101);
  await f.lookup(source + '100'); assert.equal(f.calls.length, 101);
  await f.lookup(source + '0'); assert.equal(f.calls.length, 102);
});

test('formatted metadata is literal, mentions cannot ping, and descriptions stay compact', () => {
  const [embed] = formatArticlePreview({ source, url: source, title: '**hello** @everyone', publisher: 'A [publisher](https://evil.com)',
    description: '<b>Title</b> @here ' + 'A'.repeat(600) });
  assert.equal(embed.title, '\\*\\*hello\\*\\* @\u200beveryone');
  assert.equal(embed.author?.name, 'Publisher: A [publisher](evil.com)');
  assert.ok(embed.description!.length <= 300); assert.ok(embed.description?.endsWith('…'));
  assert.ok(embed.description?.includes('@\u200bhere')); assert.ok(!embed.description?.includes('<b>'));
  assert.deepEqual(formatArticlePreview({ source: 'https://x.com/a', url: source, title: 'Title', publisher: 'Publisher' }), []);
});

test('HTML pages that explicitly self-rate adult, mature or RTA are withheld across article, catalogue and LinkedIn metadata', async () => {
  const base = '<meta property="og:type" content="article"><meta property="og:title" content="A story">';
  for (const tag of [
    '<meta name="rating" content="adult">',
    '<meta name="rating" content="ADULT">',
    '<meta name="rating" content="adults only">',
    '<meta name="rating" content="adult content">',
    '<meta name="rating" content="mature">',
    '<meta name="rating" content="Mature Audiences">',
    '<meta name="rating" content="restricted">',
    '<meta name="rating" content="restricted to adults">',
    '<meta name="RATING" content="RTA-5042-1996-1400-1577-RTA">',
    '<meta name="rating" content="rta-5042-1996-1400-1577-rta">',
    '<meta name="rating" content="RTA">',
    '<meta name="rating" content="18+">',
    '<meta name="rating" content="R-18">',
    '<meta name="rating" content="NSFW">',
    '<meta name="rating" content="explicit">',
    '<meta name="rating" content="NC-17">',
    '<meta name="rating" content="XXX">',
    '<meta name="rating" content="&#82;TA-5042-1996-1400-1577-RTA">',
    '<meta name="rating" content="general, adult">',
    '<meta property="rating" content="adult">',
    '<meta http-equiv="rating" content="RTA-5042-1996-1400-1577-RTA">',
    '<meta name="content-rating" content="mature">',
    '<meta name="age-rating" content="18+">',
    '<meta name="rta" content="RTA-5042-1996-1400-1577-RTA">',
    '<meta property="og:restrictions:age" content="18+">',
    '<meta property="og:restrictions:age" content="21+">',
    '<meta name="adult" content="true">',
    '<meta property="og:adult" content="true">',
    '<meta name="nsfw" content="1">',
    '<meta name="rating" content="general"><meta name="rating" content="RTA-5042-1996-1400-1577-RTA">',
    Array.from({ length: 130 }, (_, i) => `<meta name="extra-${i}" content="v">`).join('') + '<meta name="rating" content="adult">',
  ]) {
    assert.equal(await fixture(async () => response(html(base + tag))).lookup(source), null, tag);
  }
  const malAdult = myAnimeListHtml.replace('</head>', '<meta name="RATING" content="RTA-5042-1996-1400-1577-RTA"></head>');
  assert.equal(await fixture(async () => response(malAdult)).lookup(myAnimeListUrl), null);

  for (const jsonLd of [
    { '@context': 'https://schema.org', '@type': 'Article', headline: 'Rated', url: source, isFamilyFriendly: false },
    { '@context': 'https://schema.org', '@type': 'NewsArticle', headline: 'Rated', url: source, isFamilyFriendly: 'false' },
    { '@context': 'https://schema.org', '@type': 'Article', headline: 'Rated', url: source, contentRating: 'adult' },
    { '@context': 'https://schema.org', '@type': 'Article', headline: 'Rated', url: source, contentRating: 'RTA-5042-1996-1400-1577-RTA' },
    { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage', '@id': `${source}#webpage`, isFamilyFriendly: false }] },
  ]) {
    const page = html(`${base}<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`);
    assert.equal(await fixture(async () => response(page)).lookup(source), null, JSON.stringify(jsonLd));
  }

  const linkedInUrl = 'https://www.linkedin.com/posts/author_slug-activity-7000000000000000001-AbCd';
  const linkedInLd = { '@context': 'https://schema.org', '@type': 'SocialMediaPosting', '@id': linkedInUrl,
    author: { '@type': 'Person', name: 'Author' }, articleBody: 'A post' };
  const linkedInMeta = html(`<meta property="og:url" content="${linkedInUrl}"><meta name="rating" content="adult">
    <script type="application/ld+json">${JSON.stringify(linkedInLd)}</script>`);
  assert.equal(await fixture(async () => response(linkedInMeta)).lookup(linkedInUrl), null);
  const linkedInUnfriendly = html(`<meta property="og:url" content="${linkedInUrl}">
    <script type="application/ld+json">${JSON.stringify({ ...linkedInLd, isFamilyFriendly: false })}</script>`);
  assert.equal(await fixture(async () => response(linkedInUnfriendly)).lookup(linkedInUrl), null);
});

test('general ratings, non-head inert text and reviewed-item ratings keep normal article previews working', async () => {
  const base = '<meta property="og:type" content="article"><meta property="og:title" content="How websites use RTA-5042-1996-1400-1577-RTA">';
  for (const extra of [
    '<meta name="rating" content="general">',
    '<meta name="rating" content="General">',
    '<meta name="rating" content="safe for kids">',
    '<meta name="rating" content="all">',
    '<meta name="rating" content="14 years">',
    '<meta name="rating" content="PG-13">',
    '<meta property="og:restrictions:age" content="13+">',
    '<meta name="adult" content="false">',
    '<meta name="nsfw" content="0">',
    '<!-- <meta name="rating" content="adult"> -->',
    '<script>const x = \'<meta name="rating" content="RTA-5042-1996-1400-1577-RTA">\';</script>',
    '<template><meta name="rating" content="mature"></template>',
    '<noscript><meta name="rating" content="adult"></noscript>',
  ]) {
    const result = await fixture(async () => response(html(base + extra))).lookup(source);
    assert.equal(result?.title, 'How websites use RTA-5042-1996-1400-1577-RTA', extra);
  }
  const bodyTag = `<!doctype html><html><head>${base}</head><body><meta name="rating" content="adult"></body></html>`;
  assert.equal((await fixture(async () => response(bodyTag)).lookup(source))?.title, 'How websites use RTA-5042-1996-1400-1577-RTA');

  for (const jsonLd of [
    { '@context': 'https://schema.org', '@type': 'NewsArticle', headline: 'Game review', url: source, isFamilyFriendly: true,
      itemReviewed: { '@type': 'VideoGame', name: 'Example Game', contentRating: 'Mature' } },
    { '@context': 'https://schema.org', '@graph': [
      { '@type': 'Article', headline: 'Safe story', url: source, isFamilyFriendly: true },
      { '@type': 'Article', headline: 'Related', url: 'https://publisher.com/news/other', isFamilyFriendly: false },
    ] },
  ]) {
    const result = await fixture(async () => response(html(`<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`))).lookup(source);
    assert.ok(result, JSON.stringify(jsonLd));
  }
});
