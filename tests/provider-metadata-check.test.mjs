import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { assessSource, embedFromMetadata, formatSummary, parseCorpus, readMetadata, runProviderMetadataCheck, summarize } from '../ops/provider-metadata-check.mjs';
import * as providers from '../dist/services/SocialProviders.js';
import * as recovery from '../dist/services/PreviewRecovery.js';

const services = { ...providers, ...recovery };
const page = tags => Object.entries(tags).map(([name, content]) => `<meta property="${name}" content="${content}"/>`).join('');
const respond = (status, html, location) => ({ status, headers: { get: name => name === 'location' ? location ?? null : null },
  arrayBuffer: async () => new TextEncoder().encode(html).buffer });

test('metadata reading accepts either attribute order, decodes entities and keeps the first value per name', () => {
  const tags = readMetadata('<meta content="https://x.com/a/status/1" property="og:url"><meta name="twitter:title" content="A &amp; B">' +
    '<meta property="og:image" content="https://cdn.example/first"><meta property="og:image" content="https://cdn.example/second">');
  assert.equal(tags.get('og:url'), 'https://x.com/a/status/1');
  assert.equal(tags.get('twitter:title'), 'A & B');
  assert.equal(tags.get('og:image'), 'https://cdn.example/first');
  const embed = embedFromMetadata(new Map([['twitter:player:stream', 'https://cdn.example/v.mp4'], ['og:title', 'T']]), 'https://tnktok.com/t/abc/');
  assert.deepEqual(embed, { url: 'https://tnktok.com/t/abc/', title: 'T', video: { url: 'https://cdn.example/v.mp4' } });
});

test('a TikTok share link is satisfied by the canonical post metadata and a full link still needs its own ID', async () => {
  const post = 'https://www.tiktok.com/@e0rik00/video/7686471409861659936';
  const canonical = page({ 'og:url': post, 'og:title': '@e0rik00',
    'og:video': 'https://offload.example/7686471409861659936.mp4' });
  const fetch = async () => respond(200, canonical);
  const normalizedServices = { ...services, normalizeMobileLinks: async (source, platforms) => {
    assert(platforms.includes('tiktok'));
    assert.equal(source, 'https://www.tiktok.com/t/ZTU7oFukc/');
    return { content: post, originals: new Map() };
  } };
  const share = await assessSource({ source: 'https://www.tiktok.com/t/ZTU7oFukc/', expect: 'video' }, normalizedServices, { fetch });
  assert.equal(share.platform, 'tiktok'); assert.equal(share.ok, true);
  assert.deepEqual(share.providers.map(item => [item.providerId, item.satisfied, item.media, item.expectationMet]), [['tnktok', true, 'video', true]]);
  assert.equal(share.providers[0].url, post.replace('www.tiktok.com', 'tnktok.com'));
  const unresolved = await assessSource({ source: 'https://www.tiktok.com/t/ZTU7oFukc/', expect: 'video' }, services, { fetch });
  assert.equal(unresolved.ok, false, 'unresolved shares cannot treat an arbitrary canonical video as their own');
  const other = await assessSource({ source: 'https://www.tiktok.com/@e0rik00/video/1', expect: 'video' }, services, { fetch });
  assert.equal(other.ok, false); assert.equal(other.providers[0].satisfied, false);
});

test('error cards, missing media, HTTP failures and cross-origin redirects are reported without satisfying Linky', async () => {
  const reel = { source: 'https://www.instagram.com/reel/DdFKS1ABmK4/', expect: 'video' };
  const outcome = result => result.providers.map(item => [item.providerId, item.status, item.satisfied]);
  const errorCard = source => page({ 'og:url': source, 'og:title': 'Error', 'og:description': 'Try again later' });
  // Instagram has one provider; the retired Instagram7 host is never requested.
  const requested = [];
  const refused = await assessSource(reel, services, { fetch: async url => { requested.push(new URL(url).hostname); return respond(403, ''); } });
  assert.equal(refused.ok, false);
  assert.deepEqual(outcome(refused), [['oginstagram', 403, false]]);
  assert.deepEqual(requested, ['oginstagram.com']);
  const failedReel = await assessSource(reel, services, { fetch: async () => respond(200, errorCard(reel.source)) });
  assert.equal(failedReel.ok, false);
  assert.deepEqual(outcome(failedReel), [['oginstagram', 200, false]]);
  // Each catalogued provider is reported in order when a platform has two.
  const post = { source: 'https://x.com/jack/status/20', expect: 'text' };
  const byHost = { 'fixupx.com': respond(200, errorCard(post.source)), 'vxtwitter.com': respond(403, '') };
  const result = await assessSource(post, services, { fetch: async url => byHost[new URL(url).hostname] });
  assert.equal(result.ok, false);
  assert.deepEqual(outcome(result), [['fixupx', 200, false], ['fixvx', 403, false]]);
  const thumbnailOnly = await assessSource(reel, services, { fetch: async () => respond(200, page({ 'og:url': 'https://www.instagram.com/reel/DdFKS1ABmK4/', 'og:image': 'https://cdn.example/t.jpg' })) });
  assert.equal(thumbnailOnly.ok, false, 'a Reel thumbnail without video metadata is not a useful preview');
  const redirected = await assessSource({ source: 'https://x.com/jack/status/20', expect: 'text' }, services,
    { fetch: async () => respond(302, '', 'http://insecure.example/') });
  assert.equal(redirected.ok, false); assert.equal(redirected.providers[0].redirectRejected, true);
  const failing = await assessSource({ source: 'https://x.com/jack/status/20', expect: 'text' }, services, { fetch: async () => { throw new Error('boom'); } });
  assert.equal(failing.providers[0].error, 'fetch_failed'); assert.equal(failing.ok, false);
});

test('a quoted value keeps the other quote character inside it', () => {
  const tags = readMetadata(`<meta property="og:description" content="Sorry, that post doesn't exist :("><meta name='twitter:title' content='Say "hi"'>`);
  assert.equal(tags.get('og:description'), 'Sorry, that post doesn\'t exist :(');
  assert.equal(tags.get('twitter:title'), 'Say "hi"');
  for (const newline of ['\n', '\r\n']) {
    const caption = readMetadata(`<meta property="og:description" content="First line${newline}Second line">`);
    assert.equal(caption.get('og:description'), `First line${newline}Second line`);
  }
});

test('a multiline caption still satisfies a post and a multiline error card still fails it', async () => {
  const source = 'https://x.com/jack/status/20';
  const caption = await assessSource({ source, expect: 'text' }, services, { fetch: async () => respond(200, page({ 'og:url': source,
    'og:title': 'jack (@jack)', 'og:description': 'First line\r\nSecond line' })) });
  assert.equal(caption.ok, true);
  assert.ok(caption.providers.every(provider => provider.satisfied));
  const errorCard = await assessSource({ source, expect: 'image' }, services, { fetch: async () => respond(200, page({ 'og:url': source,
    'og:title': 'FixupX', 'og:description': 'Sorry, that post doesn&#39;t exist :(\nTry again later', 'og:image': 'https://cdn.example/logo.png' })) });
  assert.equal(errorCard.ok, false);
  assert.ok(errorCard.providers.every(provider => !provider.satisfied));
});

test('an unavailable expectation passes only when no provider claims the post', async () => {
  const entry = { source: 'https://x.com/jack/status/20', expect: 'unavailable' };
  const missing = await assessSource(entry, services, { fetch: async () => respond(404, page({ 'og:title': 'Not found' })) });
  assert.equal(missing.ok, true);
  // Live 2026-12-01: FixupX served this deleted-post card; cutting it at the apostrophe made the tool call it satisfied.
  const deleted = await assessSource(entry, services, { fetch: async () => respond(200, page({ 'og:url': 'https://x.com/jack/status/20',
    'og:title': 'FixupX', 'og:description': 'Sorry, that post doesn\'t exist :(' })) });
  assert.equal(deleted.ok, true);
  assert.ok(deleted.providers.every(provider => !provider.satisfied));
  const present = await assessSource(entry, services, { fetch: async () => respond(200, page({ 'og:url': 'https://x.com/jack/status/20', 'og:title': 'jack (@jack)', 'og:description': 'just setting up my twttr' })) });
  assert.equal(present.ok, false);
});

test('the summary counts sources, provider responses, errors and latency per platform and the CLI validates its input', async () => {
  const fetch = async url => new URL(url).hostname === 'vxtwitter.com' ? respond(500, '')
    : respond(200, page({ 'og:url': 'https://x.com/jack/status/20', 'og:title': 'jack (@jack)', 'og:description': 'text' }));
  const report = summarize([await assessSource({ source: 'https://x.com/jack/status/20', expect: 'text' }, services, { fetch })], new Date(0));
  assert.deepEqual(report.platforms.x, { sources: 1, ok: 1, providers: 2, satisfied: 1, expectationMet: 1, errors: 1, medianMs: report.platforms.x.medianMs, maxMs: report.platforms.x.maxMs });
  assert.match(formatSummary(report), /x: 1\/1 sources met their expectation; 1\/2 provider responses satisfied Linky; 1 errors/);
  assert.throws(() => parseCorpus('[{"source":"https://x.com/jack/status/20","expect":"maybe"}]'), /corpus_entry_invalid/);
  let output = '';
  const write = text => { output += text; };
  assert.equal(await runProviderMetadataCheck(['--days', '1'], { write, services, fetch }), 2);
  assert.match(output, /provider_metadata_check_failed/);
  output = '';
  assert.equal(await runProviderMetadataCheck(['--json', 'https://x.com/jack/status/20'], { write, services, fetch }), 0);
  assert.equal(JSON.parse(output).scope, 'provider-metadata-only');
});

test('the TikTok corpus separates unavailable share resolution from the confirmed long video', async () => {
  const corpus = parseCorpus(await readFile(new URL('../ops/preview-corpus.json', import.meta.url), 'utf8'));
  const share = corpus.find(entry => entry.source === 'https://www.tiktok.com/t/ZTU7oFukc/');
  const video = corpus.find(entry => entry.source === 'https://www.tiktok.com/@nba/video/7111722063571782958');
  assert.equal(share.expect, 'unavailable');
  assert.match(share.note, /7686471409861659936/);
  assert.equal(video.expect, 'video');
});

test('extended corpus covers GIF, synthetic unavailable, suppression and a public article', async () => {
  const corpus = parseCorpus(await readFile(new URL('../ops/preview-corpus.json', import.meta.url), 'utf8'));
  assert(corpus.some(entry => entry.expect === 'gif'));
  assert(corpus.some(entry => entry.expect === 'unavailable' && /LinkyMissingPost/.test(entry.source)));
  assert(corpus.some(entry => /!nolinky/.test(entry.source)));
  assert(corpus.some(entry => /www.nasa.gov/.test(entry.source)));
  const noFetch = async () => { throw Error('must not fetch'); };
  const suppressed = await assessSource({ source: 'https://x.com/jack/status/20 !nolinky', expect: 'text' }, services,
    { fetch: noFetch });
  assert.equal(suppressed.suppressed, true); assert.equal(suppressed.ok, true); assert.deepEqual(suppressed.providers, []);
  const gif = { source: 'https://x.com/pdxdylan/status/2017012886430769609', expect: 'gif' };
  const image = await assessSource(gif, services, { fetch: async () => respond(200, page({ 'og:url': gif.source, 'og:image': 'https://cdn.example/image.jpg' })) });
  assert.equal(image.ok, false);
  const animation = await assessSource(gif, services, { fetch: async () => respond(200, page({ 'og:url': gif.source, 'og:video': 'https://cdn.example/animation.mp4' })) });
  assert.equal(animation.ok, true);
  const gifImage = await assessSource(gif, services, { fetch: async () => respond(200, page({ 'og:url': gif.source, 'og:image': 'https://cdn.example/animation.gif' })) });
  assert.equal(gifImage.ok, true, 'a GIF image URL is metadata evidence, while actual animation remains a client check');
  const vxGifAvif = await assessSource(gif, services, { fetch: async () => respond(200, page({ 'og:url': gif.source,
    'og:image': 'https://gifconvert.vxtwitter.com/tweet_video/G_3egKWWUAACB0w.avif' })) });
  assert.equal(vxGifAvif.ok, true, 'vxtwitter GIF-converted animated AVIF satisfies gif metadata');
  const failed = await assessSource({ source: 'https://x.com/jack/status/20', expect: 'unavailable' }, services, { fetch: noFetch });
  assert.equal(failed.ok, false, 'a setup/network error is not an unavailable post observation');
  for (const status of [403, 500]) {
    const blocked = await assessSource({ source: 'https://x.com/jack/status/20', expect: 'unavailable' }, services,
      { fetch: async () => respond(status, page({ 'og:title': 'Challenge' })) });
    assert.equal(blocked.ok, false, `HTTP ${status} challenge or server error cannot pass an unavailable control`);
  }
  const unrecognized = await assessSource({ source: 'https://x.com/not-a-post', expect: 'unavailable' }, services);
  assert.equal(unrecognized.ok, false, 'an empty provider list cannot pass an unavailable control');
});

test('article stage uses the real article lookup and exact card matcher with injected fetch', async () => {
  const source = 'https://www.nasa.gov/news/public-story/';
  const requests = [];
  const options = { articleOptions: { resolve4: async () => ['1.1.1.1'] }, fetch: async url => {
    requests.push(url);
    return new Response('<html><head>' + page({ 'og:type': 'article', 'og:title': 'A public NASA story',
      'og:url': source, 'og:image': 'https://www.nasa.gov/image.jpg' }) + '</head></html>', { headers: { 'content-type': 'text/html' } });
  } };
  const article = await assessSource({ source, expect: 'image' }, services, options);
  assert.equal(article.platform, 'articles'); assert.equal(article.ok, true);
  assert.equal(article.providers[0].providerId, 'article-metadata');
  assert.equal(article.providers[0].satisfied, true); assert.deepEqual(requests, [source]);
  const nonarticle = await assessSource({ source, expect: 'text' }, services, { ...options,
    fetch: async () => new Response('<title>Index</title>', { headers: { 'content-type': 'text/html' } }) });
  assert.equal(nonarticle.ok, false);
});
