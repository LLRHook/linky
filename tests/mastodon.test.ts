import assert from 'node:assert/strict';
import test from 'node:test';
import type { RequestOptions } from 'node:https';
import { createArticleLookup, findArticleLinks, formatArticlePreview, type ArticleLookupOptions } from '../src/services/ArticlePreview';
import { prepareArticlePosts } from '../src/services/ArticlePosts';
import { formatMastodonPost, isMastodonHost, parseMastodonStatus, parseMastodonUrl } from '../src/services/Mastodon';
import { expectedPreviews, inspectPreviews } from '../src/services/PreviewRecovery';

const id = '117746010667745733', handle = 'Mastodon';
const source = `https://mastodon.social/@${handle}/${id}`;
const photo = 'https://files.mastodon.social/media_attachments/files/117/746/original/photo.jpg';
const status = (overrides: Record<string, unknown> = {}) => ({ id, url: source, visibility: 'public', sensitive: false,
  spoiler_text: '', reblog: null, account: { acct: handle, display_name: 'Mastodon' },
  content: '<p>First &amp; <b>bold</b><br/>@everyone **test**</p><p>https://example.com [click](https://evil.com)</p>',
  media_attachments: [{ type: 'image', url: photo }], replies_count: 1, reblogs_count: 25, favourites_count: 48,
  created_at: '2026-12-07T16:38:59.729Z', ...overrides });
const link = parseMastodonUrl(source)!;
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const html = () => new Response('<head><meta property="og:type" content="article"><meta property="og:title" content="Unsafe fallback"></head>',
  { headers: { 'content-type': 'text/html' } });
function fixture(respond: NonNullable<ArticleLookupOptions['connect']> = async () => json(status()), extra: ArticleLookupOptions = {}) {
  const calls: RequestOptions[] = [];
  const lookup = createArticleLookup({ resolve4: async () => ['1.1.1.1'], ...extra,
    connect: async (settings, signal) => { calls.push(settings); return respond(settings, signal); } });
  return { lookup, calls };
}

test('Mastodon URLs accept both exact status shapes on each instance and reject unsafe origins and paths', () => {
  for (const host of ['mastodon.social', 'hachyderm.io']) for (const path of [`/@${handle}/${id}`, `/users/${handle}/statuses/${id}/`]) {
    assert.deepEqual(parseMastodonUrl(`https://${host}${path}?tracking=1#part`), { host, handle, id, url: `https://${host}/@${handle}/${id}` });
    assert.deepEqual(findArticleLinks(`https://${host}${path}`), [`https://${host}${path}`]);
  }
  for (const raw of ['http://mastodon.social/@a/1', 'https://www.mastodon.social/@a/1', 'https://mastodon.social.evil.com/@a/1',
    'https://other.instance/@a/1', 'https://u@mastodon.social/@a/1', 'https://mastodon.social:443/@a/1',
    'https://mastodon.social/@a', 'https://mastodon.social/@a/posts/1', 'https://mastodon.social/api/v1/statuses/1',
    'https://mastodon.social/@a/1/other', 'https://mastodon.social/@a/-1', 'https://mastodon.social/@a/1e3',
    'https://mastodon.social/@a/123456789012345678901', 'https://mastodon.social/@a/%31',
    'https://mastodon.social/other/../@a/1', 'https://mastodon.social\\@a/1']) assert.equal(parseMastodonUrl(raw), null, raw);
  assert.equal(isMastodonHost('toString'), false);
});

test('two instance status shapes prepare one attributed inert image card and exact delivery confirmation', async () => {
  for (const host of ['mastodon.social', 'hachyderm.io']) {
    const url = `https://${host}/@${handle}/${id}`, original = `https://${host}/users/${handle}/statuses/${id}`;
    const image = photo.replace('files.mastodon.social', host === 'mastodon.social' ? 'files.mastodon.social' : 'media.hachyderm.io');
    const f = fixture(async () => json(status({ url, media_attachments: [{ type: 'image', url: image }, { type: 'image', url: image }] })));
    const posts = await prepareArticlePosts([original], f.lookup);
    assert.equal(posts?.length, 1);
    const cards = posts![0].embeds;
    assert.equal(cards.length, 1);
    const [card] = cards;
    assert.equal(card.url, url);
    assert.equal(card.title, 'Mastodon post');
    assert.equal(card.author?.name, `Mastodon (@\u200bMastodon@\u200b${host})`);
    assert.equal(card.author?.url, `https://${host}/@Mastodon`);
    assert.deepEqual(card.image, { url: image });
    assert.equal(card.timestamp, '2026-12-07T16:38:59.729Z');
    assert.match(card.footer!.text, new RegExp(`Mastodon · ${host} · 1 replies · 25 boosts · 48 favourites · First of 2 images`));
    assert.equal(card.description, 'First & bold\n@\u200beveryone \\*\\*test\\*\\*\n\n[example.com](<https://example.com/>) \\[click\\]\\([evil.com](<https://evil.com/>)\\)');
    assert.doesNotMatch(card.description!, /@everyone|\]\(https/);
    const expected = expectedPreviews(original, `<${original}>`, [], posts!);
    assert.equal(inspectPreviews(cards, expected).ok, true);
    assert.equal(inspectPreviews([{ ...card, description: 'wrong' }], expected).ok, false);
    assert.equal(inspectPreviews([{ ...card, url: source.replace(id, '1') }], expected).ok, false);
    assert.equal(f.calls.length, 1, 'CDN images are displayed directly; no arbitrary media is fetched');
    assert.equal(f.calls[0].hostname, host);
    assert.equal(f.calls[0].path, `/api/v1/statuses/${id}`);
  }
});

test('Mastodon status identity and public-only labels fail closed without any generic article request', async () => {
  const rejected = [{ id: '1' }, { url: source.replace(id, '1') }, { url: source.replace('mastodon.social', 'hachyderm.io') },
    { url: 'https://mastodon.social/@Mastodon' }, { url: source.replace('https:', 'http:') }, { url: undefined },
    { account: { acct: 'Mastodon@remote.example' } }, { account: { acct: 'other' } },
    { visibility: 'unlisted' }, { visibility: 'private' }, { visibility: 'direct' }, { visibility: undefined },
    { sensitive: true }, { sensitive: undefined }, { sensitive: 'false' }, { sensitive: 0 },
    { spoiler_text: 'CW' }, { spoiler_text: ' \t\n' }, { spoiler_text: '\u00a0' }, { spoiler_text: '\u3000' }, { spoiler_text: '\ufeff' },
    { spoiler_text: undefined }, { spoiler_text: false }, { reblog: status() }, { reblog: false }, { reblog: undefined },
    { content: 3 }, { content: '', media_attachments: [] }, { media_attachments: 'bad' }];
  for (const overrides of rejected) {
    assert.equal(parseMastodonStatus(status(overrides), link), null, JSON.stringify(overrides));
    const f = fixture(async settings => settings.path?.startsWith('/api/') ? json(status(overrides)) : html());
    assert.equal(await prepareArticlePosts([source], f.lookup), null, JSON.stringify(overrides));
    assert.equal(f.calls.length, 1, 'unsafe status must never request the OG page');
  }
  const plainAuthorPost = parseMastodonStatus(status({ account: { acct: handle, display_name: 'Jane_Doe - Admin (she/her)' } }), link)!;
  assert.equal(formatMastodonPost(plainAuthorPost)[0].author!.name, `Jane_Doe - Admin (she/her) (@\u200b${handle}@\u200bmastodon.social)`);
});

test('Mastodon media is static image only on the owning instance CDN; remote_url and video posters are ignored', () => {
  for (const url of ['https://media.hachyderm.io/a.jpg', 'https://evil.com/a.jpg', 'http://files.mastodon.social/a.jpg',
    'https://files.mastodon.social.evil.com/a.jpg', 'https://files.mastodon.social:443/a.jpg',
    'https://u@files.mastodon.social/a.jpg', 'https://files.mastodon.social/a/../a.jpg',
    'https://files.mastodon.social/a.jpg?q=1', 'https://files.mastodon.social/a.gif', 'https://files.mastodon.social/a.svg']) {
    const post = parseMastodonStatus(status({ media_attachments: [{ type: 'image', url, remote_url: photo, preview_url: photo }] }), link)!;
    assert.equal(post.image, undefined, url);
    assert.equal(post.imageCount, 0);
    assert.deepEqual(formatMastodonPost({ ...post, image: url }), []);
  }
  for (const type of ['video', 'gifv', 'audio', 'unknown']) {
    assert.equal(parseMastodonStatus(status({ content: '', media_attachments: [{ type, url: photo, preview_url: photo }] }), link), null);
    assert.equal(parseMastodonStatus(status({ media_attachments: [{ type, url: photo, preview_url: photo }] }), link)!.image, undefined);
  }
  const text = parseMastodonStatus(status({ media_attachments: [] }), link)!;
  assert.equal(formatMastodonPost(text)[0].image, undefined);
  assert.deepEqual(formatMastodonPost({ ...text, url: 'https://other.instance/@Mastodon/1' }), []);
  const heavy = parseMastodonStatus(status({ content: '&#64;everyone ' + '*😀'.repeat(20000), account: { acct: handle, display_name: '@here https://evil.com' } }), link)!;
  const card = formatMastodonPost(heavy)[0];
  assert.ok(card.description!.length <= 4096);
  assert.ok(card.author!.name.length <= 256);
  assert.doesNotMatch(JSON.stringify(card), /@everyone|@here|https:\/\/evil/);
});

test('supported Mastodon hosts cannot render generic articles, including profiles and redirect destinations', async () => {
  for (const path of ['/@Mastodon', '/about', '/@Mastodon/not-an-id', `/@Mastodon/${id}`]) {
    const url = `https://mastodon.social${path}`, f = fixture(async () => html());
    assert.equal(await f.lookup(url), null);
    assert.equal(f.calls.length, path.endsWith(id) ? 1 : 0);
    assert.deepEqual(formatArticlePreview({ source: url, url, title: 'Unsafe', publisher: 'Mastodon' }), []);
  }
  const unknown = 'https://other.instance/@Mastodon/1';
  const generic = fixture(async () => html());
  assert.ok(await generic.lookup(unknown));
  assert.equal(generic.calls[0].path, '/@Mastodon/1');
  assert.ok(generic.calls.every(call => !call.path?.startsWith('/api/')));
  const redirected = fixture(async () => new Response(null, { status: 302, headers: { location: source } }));
  assert.equal(await redirected.lookup('https://news.example.org/story'), null);
  assert.equal(redirected.calls.length, 1);
  assert.deepEqual(formatArticlePreview({ source: unknown, url: source, title: 'Unsafe', publisher: 'Mastodon' }), []);
  const post = parseMastodonStatus(status(), link)!;
  assert.deepEqual(formatArticlePreview({ source: source.replace(id, '1'), url: source, title: 'Mastodon', publisher: 'Mastodon', mastodon: post }), []);
});

test('Mastodon bounded pinned JSON fetch refuses redirects, deleted statuses, compression, wrong types and byte overflow', async () => {
  const responses = [() => new Response(JSON.stringify(status()), { status: 302, headers: { location: source, 'content-type': 'application/json' } }),
    () => new Response(null, { status: 404 }), () => new Response(null, { status: 403 }), html,
    () => { const response = json(status()); response.headers.set('content-encoding', 'gzip'); return response; },
    () => json(status({ padding: 'x'.repeat(512 * 1024) })),
    () => new Response('{', { headers: { 'content-type': 'application/json' } }),
    () => { throw Error('instance refused'); }];
  for (const respond of responses) {
    const f = fixture(async () => respond());
    assert.equal(await f.lookup(source), null);
    assert.equal(f.calls.length, 1);
  }
  const f = fixture();
  assert.ok(await f.lookup(source));
  const settings = f.calls[0], headers = settings.headers as Record<string, string>;
  assert.equal(settings.protocol, 'https:');
  assert.equal(settings.servername, 'mastodon.social');
  assert.equal(settings.rejectUnauthorized, true);
  assert.equal(headers.accept, 'application/json');
  assert.equal(headers['accept-encoding'], 'identity');
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.authorization, undefined);
  assert(settings.lookup);
  const pinned = await new Promise(resolve => settings.lookup!('mastodon.social', { all: false }, (_error, address) => resolve(address)));
  assert.equal(pinned, '1.1.1.1');
  await f.lookup(source);
  assert.equal(f.calls.length, 1, 'successful cards share the bounded article cache');
  const privateDns = fixture(undefined, { resolve4: async () => ['127.0.0.1'] });
  assert.equal(await privateDns.lookup(source), null);
  assert.equal(privateDns.calls.length, 0);
  const privateImage = fixture(undefined, { resolve4: async host => [host === 'files.mastodon.social' ? '127.0.0.1' : '1.1.1.1'] });
  assert.equal((await privateImage.lookup(source))?.mastodon?.image, undefined);
});

test('Mastodon stalled JSON fetch observes the bounded deadline and caller cancellation', async () => {
  for (const cancel of [false, true]) {
    const caller = new AbortController();
    let aborted = false;
    const f = fixture((_settings, signal) => new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true });
      if (cancel) caller.abort();
    }), { timeoutMs: 20 });
    assert.equal(await f.lookup(source, caller.signal), null);
    assert.equal(aborted, true);
    assert.equal(f.calls.length, 1);
  }
});

test('Mastodon JSON timeout cannot be configured above five seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started!: () => void;
  const connected = new Promise<void>(resolve => { started = resolve; });
  let signal: AbortSignal | undefined;
  const f = fixture((_settings, pendingSignal) => {
    signal = pendingSignal;
    started();
    return new Promise<Response>((resolve, reject) => {
      const late = setTimeout(() => resolve(json(status())), 6000);
      pendingSignal.addEventListener('abort', () => { clearTimeout(late); reject(pendingSignal.reason); }, { once: true });
    });
  }, { timeoutMs: 30_000 });
  const pending = f.lookup(source);
  await connected;
  t.mock.timers.tick(5001);
  assert.equal(signal?.aborted, true);
  assert.equal(await pending, null);
});
