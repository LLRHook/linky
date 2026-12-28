import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createXReplies, parseXReplies } from '../src/services/XReplies';
import fixture from './fixtures/x-conversation.json';

const ID = fixture.status.id;
type Reply = typeof fixture.replies[number] & { possibly_sensitive?: boolean };
const reply = (extra: Record<string, unknown> = {}): Reply => ({ ...fixture.replies[0], text: 'Plain reply', likes: 5, ...extra }) as Reply;
const conversation = (replies: unknown[], status: Record<string, unknown> = {}) =>
  ({ status: { ...fixture.status, author: { screen_name: 'NASA' }, ...status }, replies });

test('a recorded conversation yields one reply: most liked, newest on a tie, without the addressed handles', () => {
  assert.deepEqual(parseXReplies(fixture, ID), { name: 'Valentina', handle: 'Valentina122237', likes: 2,
    text: 'Another supply run to the ISS. Space logistics never stops 🚀' });
  const liked = structuredClone(fixture); liked.replies[1].likes = 3;
  assert.equal(parseXReplies(liked, ID)!.handle, 'rayvahey');
});

test('unusable X replies are never picked, however many likes they have', () => {
  const good = reply({ id: '9', likes: 1, text: 'The good one' });
  for (const [reason, bad] of Object.entries({
    'by the poster': { author: { name: 'NASA', screen_name: 'nasa' } }, sensitive: { possibly_sensitive: true },
    'answers another post': { replying_to: { status: '999' } }, 'only handles': { text: '@NASA @northropgrumman ' },
    'no text': { text: '' }, 'oversized text': { text: 'a'.repeat(100_001) }, 'unnamed author': { author: { name: ' ', screen_name: 'a' } },
    'invalid handle': { author: { name: 'A', screen_name: 'a/b' } }, 'text likes': { likes: '900' }, 'no time': { created_timestamp: undefined },
    'invalid ID': { id: 'x' },
  })) assert.equal(parseXReplies(conversation([reply({ likes: 900, ...bad }), good]), ID)?.text, 'The good one', reason);
  assert.equal(parseXReplies(conversation([reply({ likes: 0 })]), ID), null, 'an unliked reply is not a top reply');
  assert.equal(parseXReplies(conversation([]), ID), null);
  assert.equal(parseXReplies(conversation([good], { id: '1' }), ID), null, 'a different post');
  for (const value of [null, [], { status: fixture.status }, { ...fixture, replies: {} }]) assert.equal(parseXReplies(value, ID), null);
});

test('a reply of only photos or a GIF keeps them and never shows the handle it answers', () => {
  const photo = (name: string, host = 'pbs.twimg.com') => ({ type: 'photo', url: `https://${host}/media/${name}.jpg?name=orig` });
  const pick = (extra: Record<string, unknown>) => parseXReplies(conversation([reply({ likes: 29, ...extra }), reply({ id: '9', likes: 12, text: '@NASA In words' })]), ID)!;
  // FxTwitter returns the addressed handle alone, with nothing after it.
  const only = pick({ text: '@NASA', media: { all: [photo('A')] } });
  assert.equal(only.text, ''); assert.equal(only.likes, 29); assert.deepEqual(only.media, [photo('A')]);
  const gif = (path: string) => ({ type: 'gif', url: `https://video.twimg.com/${path}` });
  const animated = pick({ text: '@NASA', media: { all: [gif('tweet_video/Ab-1_c.mp4')] } });
  assert.equal(animated.text, ''); assert.equal(animated.likes, 29);
  assert.deepEqual(animated.media, [{ type: 'gif', url: 'https://gif.fxtwitter.com/tweet_video/Ab-1_c.gif' }], 'the real GIF, not X\'s MP4');
  const both = pick({ text: '@NASA @ESA Look', media: { all: [photo('A'), photo('A'), ...'BCDE'.split('').map(name => photo(name))] } });
  assert.equal(both.text, 'Look'); assert.deepEqual(both.media, 'ABCD'.split('').map(name => photo(name)), 'four different photos at most');
  for (const [reason, media] of Object.entries({ 'no media': {}, 'another host': { all: [photo('A', 'evil.test')] }, 'a lookalike host': { all: [photo('A', 'pbs.twimg.com.evil.test')] },
    'plain HTTP': { all: [{ type: 'photo', url: 'http://pbs.twimg.com/media/A.jpg' }] }, 'a video': { all: [{ type: 'video', url: 'https://video.twimg.com/a.mp4' }] },
    'a GIF on another host': { all: [{ type: 'gif', url: 'https://evil.test/tweet_video/a.mp4' }] }, 'a GIF at another path': { all: [gif('other/a.mp4')] },
    malformed: { all: [null, { type: 'photo' }, { type: 'photo', url: 'x' }] }, 'not a list': { all: {} } })) {
    assert.equal(pick({ text: '@NASA', media }).text, 'In words', reason);
    assert.equal(pick({ text: '@NASA Look', media }).media, undefined, reason);
  }
});

test('the X lookup asks one fixed public address without credentials and shares and caches its answer', async () => {
  let now = 0, calls = 0;
  const lookup = createXReplies(async (url, options) => {
    calls++; assert.equal(url, `https://api.fxtwitter.com/2/conversation/${ID}`);
    assert.equal(options!.redirect, 'error'); assert.equal(options!.credentials, 'omit'); assert.equal(options!.headers, undefined);
    return new Response(JSON.stringify(fixture));
  }, () => now);
  assert.equal(await lookup('20/../../x'), null); assert.equal(calls, 0, 'an invalid ID sends nothing');
  const [first, second] = await Promise.all([lookup(ID), lookup(ID)]);
  assert.equal(first!.handle, 'Valentina122237'); assert.equal(second, first); assert.equal(calls, 1);
  now = 299_999; await lookup(ID); assert.equal(calls, 1);
  now = 300_000; await lookup(ID); assert.equal(calls, 2);
});

test('X failures are quiet and retried after thirty seconds; an answer without a usable reply lasts five minutes', async () => {
  const redirected = new Response(JSON.stringify(fixture)); Object.defineProperty(redirected, 'redirected', { value: true });
  for (const [answer, ttl] of [[() => new Response('{}', { status: 503 }), 30_000], [() => redirected, 30_000],
    [() => { throw new Error('offline'); }, 30_000], [() => new Response('not json'), 30_000],
    [() => new Response(' '.repeat(262_145)), 30_000], [() => new Response(JSON.stringify(conversation([]))), 300_000]] as [() => Response, number][]) {
    let now = 0, calls = 0;
    const lookup = createXReplies(async () => { calls++; return answer(); }, () => now);
    assert.equal(await lookup(ID), null);
    now = ttl - 1; assert.equal(await lookup(ID), null); assert.equal(calls, 1);
    now = ttl; assert.equal(await lookup(ID), null); assert.equal(calls, 2);
  }
});

test('X lookups stop after five seconds', async t => {
  const timeout = new AbortController(); let deadline: number | undefined;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { deadline = ms; return timeout.signal; });
  const pending = createXReplies(async (_url, options) => new Promise<Response>((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(new Error('deadline')), { once: true });
  }))(ID);
  timeout.abort(); assert.equal(await pending, null); assert.equal(deadline, 5_000);
});

test('X lookups are bounded: eight in flight and one hundred remembered', async () => {
  const waiting: (() => void)[] = [], calls: string[] = [];
  const held = createXReplies(async url => { calls.push(String(url)); await new Promise<void>(resolve => waiting.push(resolve)); return new Response('{}'); });
  const pending = Array.from({ length: 8 }, (_, index) => held(String(index + 1)));
  assert.equal(await held('9'), null); assert.equal(calls.length, 8, 'the ninth abstains without a request');
  for (const release of waiting) release(); await Promise.all(pending);
  let count = 0;
  const cached = createXReplies(async () => { count++; return new Response('{}'); });
  for (let index = 1; index <= 101; index++) await cached(String(index));
  await cached('2'); assert.equal(count, 101); await cached('1'); assert.equal(count, 102, 'the oldest answer was dropped');
});
