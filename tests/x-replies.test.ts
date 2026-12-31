import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createXReplies, parseXReplies, parseXReplyTranslation } from '../src/services/XReplies';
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
    'sensitive quote': { possibly_sensitive: false, quote: { possibly_sensitive: true } },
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

const statusReply = (extra: Record<string, unknown> = {}) => ({
  code: 200,
  status: {
    id: '2124913864445718988', type: 'status', lang: 'es', text: '@NASA Hola mundo',
    translation: { text: '@NASA Hello world', source_lang: 'es', target_lang: 'en' },
    ...extra,
  },
});

test('reply translation validates status identity, sensitivity, language tags and translated text', () => {
  const replyId = '2124913864445718988';
  assert.deepEqual(parseXReplyTranslation(statusReply(), replyId, 'Hola mundo'),
    { kind: 'translated', text: 'Hello world', language: 'Spanish' });
  assert.deepEqual(parseXReplyTranslation(statusReply({
    lang: 'ZH-cn', translation: { text: 'Translated Chinese', source_lang: 'zh-TW', target_lang: 'en' },
  }), replyId, '中文'), { kind: 'translated', text: 'Translated Chinese', language: 'Chinese' });
  assert.deepEqual(parseXReplyTranslation(statusReply({
    lang: 'in', translation: { text: 'Indonesian text', source_lang: 'id', target_lang: 'en' },
  }), replyId, 'Teks'), { kind: 'translated', text: 'Indonesian text', language: 'Indonesian' });
  assert.deepEqual(parseXReplyTranslation(statusReply({
    lang: 'iw', translation: { text: 'Hebrew text', source_lang: 'he', target_lang: 'en' },
  }), replyId, 'עברית'), { kind: 'translated', text: 'Hebrew text', language: 'Hebrew' });
  assert.deepEqual(parseXReplyTranslation(statusReply({ possibly_sensitive: true }), replyId, 'Hola mundo'),
    { kind: 'sensitive' });
  assert.deepEqual(parseXReplyTranslation(statusReply({ possibly_sensitive: false, quote: { possibly_sensitive: true } }), replyId, 'Hola mundo'),
    { kind: 'sensitive' });
  assert.deepEqual(parseXReplyTranslation(statusReply({ translation: undefined }), replyId, 'Hola mundo'),
    { kind: 'pending' });
  assert.deepEqual(parseXReplyTranslation(statusReply({ translation: null }), replyId, 'Hola mundo'),
    { kind: 'pending' });
  for (const bad of [null, { code: 500, status: statusReply().status }, statusReply({ id: '999' })]) {
    assert.deepEqual(parseXReplyTranslation(bad, replyId, 'Hola mundo'), { kind: 'error' });
  }
  for (const none of [
    statusReply({ type: 'tombstone' }),
    statusReply({ lang: 'en' }),
    statusReply({ lang: 'und' }),
    statusReply({ lang: 'qme' }),
    statusReply({ translation: { text: 'Hello', source_lang: 'ja', target_lang: 'en' } }),
    statusReply({ translation: { text: 'Bonjour', source_lang: 'es', target_lang: 'fr' } }),
    statusReply({ translation: { text: '@NASA ', source_lang: 'es', target_lang: 'en' } }),
    statusReply({ translation: { text: 'https://example.test/only', source_lang: 'es', target_lang: 'en' } }),
    statusReply({ translation: { text: 'Hola mundo', source_lang: 'es', target_lang: 'en' } }),
    statusReply({ translation: { text: 'a'.repeat(100_001), source_lang: 'es', target_lang: 'en' } }),
  ]) assert.deepEqual(parseXReplyTranslation(none, replyId, 'Hola mundo'), { kind: 'none' }, JSON.stringify(none));
});

test('non-English X replies are translated when enabled, preserving media and isolating untranslated callers', async () => {
  const replyId = '2124913864445718988', photo = { type: 'photo' as const, url: 'https://pbs.twimg.com/media/A.jpg' };
  const calls: string[] = [];
  let now = 0;
  const lookup = createXReplies(async (url, options) => {
    calls.push(String(url));
    assert.equal(options!.redirect, 'error'); assert.equal(options!.credentials, 'omit'); assert.equal(options!.headers, undefined);
    if (String(url).includes('/2/conversation/')) {
      return Response.json(conversation([reply({ id: replyId, lang: 'es', text: '@NASA Qué increíble', media: { all: [photo] } })]));
    }
    assert.equal(url, `https://api.fxtwitter.com/2/status/${replyId}?lang=en`);
    return Response.json(statusReply({ text: '@NASA Qué increíble', translation: { text: '@NASA How incredible', source_lang: 'es', target_lang: 'en' } }));
  }, () => now);
  const original = await lookup(ID);
  assert.deepEqual(original, { name: 'Valentina', handle: 'Valentina122237', likes: 5, text: 'Qué increíble', media: [photo] });
  assert.deepEqual(calls, [`https://api.fxtwitter.com/2/conversation/${ID}`]);
  const [translated, secondTranslated] = await Promise.all([lookup(ID, { translate: true }), lookup(ID, { translate: true })]);
  assert.deepEqual(translated, { name: 'Valentina', handle: 'Valentina122237', likes: 5, text: 'How incredible', language: 'Spanish', media: [photo] });
  assert.deepEqual(secondTranslated, translated);
  assert.deepEqual(calls, [`https://api.fxtwitter.com/2/conversation/${ID}`, `https://api.fxtwitter.com/2/status/${replyId}?lang=en`]);
  // Untranslated callers still receive the original text without leaking the cached translation.
  assert.equal(await lookup(ID), original);
  assert.equal(calls.length, 2);
  now = 299_999;
  assert.deepEqual(await lookup(ID, { translate: true }), translated);
  assert.equal(calls.length, 2);
  now = 300_000;
  await lookup(ID, { translate: true });
  assert.equal(calls.length, 4);
});

test('English, media-only, link-only and non-linguistic replies send no translation request', async () => {
  for (const [label, extra] of [
    ['English', { lang: 'en', text: '@NASA Hello' }],
    ['regional English', { lang: 'en-GB', text: '@NASA Hello' }],
    ['missing lang', { lang: undefined, text: '@NASA Hello' }],
    ['null lang', { lang: null, text: '@NASA Hello' }],
    ['undetermined', { lang: 'und', text: '@NASA Hello' }],
    ['no linguistic content', { lang: 'zxx', text: '@NASA 🚀' }],
    ['private-use qme', { lang: 'qme', text: '@NASA Hello' }],
    ['private-use qst', { lang: 'qst', text: '@NASA ok' }],
    ['artificial', { lang: 'art', text: '@NASA haha' }],
    ['media-only', { lang: 'ja', text: '@NASA', media: { all: [{ type: 'photo', url: 'https://pbs.twimg.com/media/A.jpg' }] } }],
    ['link-only', { lang: 'ja', text: '@NASA https://example.test/x', media: { all: [{ type: 'photo', url: 'https://pbs.twimg.com/media/A.jpg' }] } }],
  ] as [string, Record<string, unknown>][]) {
    const calls: string[] = [];
    const lookup = createXReplies(async url => {
      calls.push(String(url));
      return Response.json(conversation([reply(extra)]));
    });
    assert.ok(await lookup(ID, { translate: true }), label);
    assert.deepEqual(calls, [`https://api.fxtwitter.com/2/conversation/${ID}`], label);
  }
});

test('a cold status lookup without translation retries once, then falls back and retries again after thirty seconds', async () => {
  const replyId = '2124913864445718988';
  let statusCalls = 0, now = 0;
  const warmed = createXReplies(async url => {
    if (String(url).includes('/2/conversation/')) return Response.json(conversation([reply({ id: replyId, lang: 'ja', text: '@NASA 楽しみ' })]));
    statusCalls++;
    return Response.json(statusCalls === 1
      ? statusReply({ id: replyId, lang: 'ja', text: '@NASA 楽しみ', translation: undefined })
      : statusReply({ id: replyId, lang: 'ja', text: '@NASA 楽しみ', translation: { text: 'Looking forward to it', source_lang: 'ja', target_lang: 'en' } }));
  }, () => now);
  const result = await warmed(ID, { translate: true });
  assert.equal(statusCalls, 2);
  assert.equal(result?.text, 'Looking forward to it');
  assert.equal(result?.language, 'Japanese');

  // When both attempts omit translation, stop at two calls, keep original text, and retry after 30 seconds.
  statusCalls = 0; now = 0;
  const cold = createXReplies(async url => {
    if (String(url).includes('/2/conversation/')) return Response.json(conversation([reply({ id: replyId, lang: 'ja', text: '@NASA 楽しみ' })]));
    statusCalls++;
    return Response.json(statusReply({ id: replyId, lang: 'ja', text: '@NASA 楽しみ', translation: undefined }));
  }, () => now);
  const fallback = await cold(ID, { translate: true });
  assert.equal(statusCalls, 2);
  assert.equal(fallback?.text, '楽しみ');
  assert.equal(fallback?.language, undefined);
  now = 29_999; await cold(ID, { translate: true }); assert.equal(statusCalls, 2);
  now = 30_000; await cold(ID, { translate: true }); assert.equal(statusCalls, 4);
});

test('sensitive reply status withholds the reply, while translation failures keep the original reply text', async () => {
  const replyId = '2124913864445718988';
  const sensitive = createXReplies(async url => {
    if (String(url).includes('/2/conversation/')) return Response.json(conversation([reply({ id: replyId, lang: 'es', text: '@NASA Hola' })]));
    return Response.json(statusReply({ id: replyId, possibly_sensitive: true }));
  });
  assert.equal(await sensitive(ID, { translate: true }), null);
  assert.equal(await sensitive(ID), null, 'a positively observed sensitive reply stays withheld for untranslated callers too');

  const redirected = new Response(JSON.stringify(statusReply())); Object.defineProperty(redirected, 'redirected', { value: true });
  for (const answer of [
    () => new Response('{}', { status: 503 }),
    () => redirected,
    () => { throw new Error('offline'); },
    () => new Response('not json'),
    () => new Response(' '.repeat(262_145)),
    () => Response.json({ code: 500, status: statusReply().status }),
  ] as (() => Response)[]) {
    let now = 0, statusCalls = 0;
    const lookup = createXReplies(async url => {
      if (String(url).includes('/2/conversation/')) return Response.json(conversation([reply({ id: replyId, lang: 'es', text: '@NASA Hola' })]));
      statusCalls++; return answer();
    }, () => now);
    const result = await lookup(ID, { translate: true });
    assert.equal(result?.text, 'Hola'); assert.equal(result?.language, undefined);
    now = 29_999; await lookup(ID, { translate: true }); assert.equal(statusCalls, 1);
    now = 30_000; await lookup(ID, { translate: true }); assert.equal(statusCalls, 2);
  }
});

test('reply translation stops after 3.5 seconds and bounds in-flight and cached translations', async t => {
  const replyId = '2124913864445718988';
  const deadlines: number[] = [];
  const translationAbort = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    return ms === 3_500 ? translationAbort.signal : new AbortController().signal;
  });
  const pending = createXReplies(async (url, options) => {
    if (String(url).includes('/2/conversation/')) return Response.json(conversation([reply({ id: replyId, lang: 'es', text: '@NASA Hola' })]));
    return new Promise<Response>((_resolve, reject) => {
      options!.signal!.addEventListener('abort', () => reject(new Error('deadline')), { once: true });
    });
  })(ID, { translate: true });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  translationAbort.abort();
  const result = await pending;
  assert.equal(result?.text, 'Hola', 'timed-out translation falls back to the original reply');
  assert.equal(result?.language, undefined);
  assert.deepEqual(deadlines, [5_000, 3_500]);

  t.mock.restoreAll();
  const waiting: (() => void)[] = [], statusCalls: string[] = [];
  const held = createXReplies(async url => {
    const address = String(url);
    const match = /\/2\/conversation\/(\d+)$/.exec(address);
    if (match) return Response.json(conversation([reply({ id: `90${match[1]}`, lang: 'es', text: '@NASA Hola', replying_to: { status: match[1] } })], { id: match[1] }));
    statusCalls.push(address);
    await new Promise<void>(resolve => waiting.push(resolve));
    return Response.json(statusReply({ id: address.match(/\/status\/(\d+)/)![1] }));
  });
  const inflight = Array.from({ length: 8 }, (_, index) => held(String(index + 1), { translate: true }));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  const ninth = await held('9', { translate: true });
  assert.equal(ninth?.text, 'Hola');
  assert.equal(ninth?.language, undefined);
  assert.equal(statusCalls.length, 8, 'the ninth translation abstains without a status request');
  for (const release of waiting) release();
  await Promise.all(inflight);

  // Translation cache holds at most 100 replies, evicting the oldest entry on the 101st.
  let transCount = 0;
  const cachedTrans = createXReplies(async url => {
    const address = String(url);
    const conv = /\/2\/conversation\/(\d+)$/.exec(address);
    if (conv) return Response.json(conversation([reply({ id: `80${conv[1]}`, lang: 'es', text: '@NASA Hola', replying_to: { status: conv[1] } })], { id: conv[1] }));
    transCount++;
    return Response.json(statusReply({ id: address.match(/\/status\/(\d+)/)![1], text: '@NASA Hola',
      translation: { text: 'Hello', source_lang: 'es', target_lang: 'en' } }));
  });
  for (let index = 1; index <= 101; index++) await cachedTrans(String(index), { translate: true });
  assert.equal(transCount, 101);
  await cachedTrans('2', { translate: true });
  assert.equal(transCount, 101, 'the second reply is still cached');
  await cachedTrans('1', { translate: true });
  assert.equal(transCount, 102, 'the oldest translation was evicted');
});

test('onOriginal fires as soon as the conversation resolves, and never for a cached sensitive reply', async () => {
  const replyId = '2124913864445718988';
  let releaseStatus!: () => void;
  const statusGate = new Promise<void>(resolve => { releaseStatus = resolve; });
  const lookup = createXReplies(async url => {
    if (String(url).includes('/2/conversation/')) return Response.json(conversation([reply({ id: replyId, lang: 'es', text: '@NASA Hola' })]));
    await statusGate;
    return Response.json(statusReply({ id: replyId, possibly_sensitive: true }));
  });
  let originalText: string | undefined;
  const pending = lookup(ID, { translate: true, onOriginal: comment => { originalText = comment.text; } });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(originalText, 'Hola', 'untranslated reply is available before translation settles');
  releaseStatus();
  assert.equal(await pending, null, 'a sensitive status still withholds the reply');

  let secondOriginal: string | undefined;
  assert.equal(await lookup(ID, { translate: true, onOriginal: comment => { secondOriginal = comment.text; } }), null);
  assert.equal(secondOriginal, undefined, 'a cached sensitive reply never invokes onOriginal');
});
