import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBlueskyReplies, parseBlueskyReplies } from '../src/services/BlueskyReplies';
import fixture from './fixtures/bluesky-replies.json';

const DID = fixture.thread.post.author.did, HANDLE = fixture.thread.post.author.handle;
const RKEY = fixture.thread.post.uri.split('/').at(-1)!;
const ID = `${HANDLE}/${RKEY}`;
const parse = (value: unknown = fixture) => parseBlueskyReplies(value, ID);
const spam = [{ val: 'spam' }];

test('the most liked Bluesky reply is picked for a handle or DID request; other posts abstain', () => {
  assert.deepEqual(parse(), { name: 'Example Reply 3', handle: 'reply3.example.test', text: 'Synthetic reply 3.', likes: 13 });
  assert.equal(parseBlueskyReplies(fixture, `${DID}/${RKEY}`)!.likes, 13);
  for (const id of [`${HANDLE}/wrong`, `other.example.test/${RKEY}`, `did:plc:zzzzzzzzzzzzzzzzzzzzzzzz/${RKEY}`, 'nonsense']) {
    assert.equal(parseBlueskyReplies(fixture, id), null, id);
  }
});

test('unusable Bluesky replies are skipped for the next most liked one', () => {
  type Entry = typeof fixture.thread.replies[number];
  for (const [reason, change] of Object.entries<(entry: Entry) => void>({
    'by the poster': entry => { entry.post.author.did = DID; entry.post.uri = `at://${DID}/app.bsky.feed.post/reply3`; },
    'labelled post': entry => { Object.assign(entry.post, { labels: spam }); },
    'labelled author': entry => { Object.assign(entry.post.author, { labels: [{ val: '!no-unauthenticated' }] }); },
    'self-labelled': entry => { Object.assign(entry.post.record, { labels: { values: spam } }); },
    'another parent': entry => { entry.post.record.reply.parent.uri = 'at://other/app.bsky.feed.post/other'; },
    blocked: entry => { entry.$type = 'app.bsky.feed.defs#blockedPost'; },
    'not found': entry => { entry.$type = 'app.bsky.feed.defs#notFoundPost'; },
    'invalid handle': entry => { entry.post.author.handle = 'handle.invalid'; },
    'another author ID': entry => { entry.post.author.did = 'did:plc:zzzzzzzzzzzzzzzzzzzzzzzz'; },
    'no text': entry => { entry.post.record.text = ' \n'; }, unliked: entry => { entry.post.likeCount = 0; },
    'no date': entry => { entry.post.record.createdAt = 'yesterday'; },
  })) {
    const value = structuredClone(fixture); change(value.thread.replies[3]);
    assert.equal(parse(value)?.handle, 'reply2.example.test', reason);
  }
});

test('replies hidden by the poster are skipped in both threadgate positions; an unreadable gate abstains', () => {
  const value = structuredClone(fixture), uris = value.thread.replies.map(entry => entry.post.uri);
  value.thread.post.threadgate.record.hiddenReplies = [uris[3]];
  Object.assign(value, { threadgate: { record: { hiddenReplies: [uris[2]] } } });
  assert.equal(parse(value)!.handle, 'reply1.example.test');
  Object.assign(value, { threadgate: { record: { hiddenReplies: 'all' } } }); assert.equal(parse(value), null);
});

test('malformed and labelled Bluesky posts abstain', () => {
  for (const change of [
    (v: typeof fixture) => { v.thread.post.author.did = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'; },
    (v: typeof fixture) => { v.thread.$type = 'app.bsky.feed.defs#blockedPost'; },
    (v: typeof fixture) => { Object.assign(v.thread.post, { labels: spam }); },
    (v: typeof fixture) => { Object.assign(v.thread.post.author, { labels: spam }); },
    (v: typeof fixture) => { v.thread.post.author.handle = 'handle.invalid'; },
    (v: typeof fixture) => { v.thread.replies = []; },
  ]) { const value = structuredClone(fixture); change(value); assert.equal(parse(value), null); }
  const value = structuredClone(fixture); value.thread.post.author.handle = HANDLE.toUpperCase(); assert.ok(parse(value));
});

test('a tie goes to the newest reply, and a future author date cannot win it', () => {
  const value = structuredClone(fixture); value.thread.replies = value.thread.replies.slice(0, 2);
  for (const entry of value.thread.replies) entry.post.likeCount = 10;
  assert.equal(parse(value)!.handle, 'reply1.example.test');
  value.thread.replies[0].post.record.createdAt = '2099-01-01T00:00:00Z';
  Object.assign(value.thread.replies[0].post, { indexedAt: '2026-01-01T00:00:00Z' });
  assert.equal(parse(value)!.handle, 'reply1.example.test');
});

test('a reply without a display name shows its handle', () => {
  const value = structuredClone(fixture); value.thread.replies[3].post.author.displayName = ' ';
  assert.equal(parse(value)!.name, 'reply3.example.test');
});

test('the Bluesky lookup sends one anonymous bounded request, shares it and caches five minutes', async () => {
  let now = 0, calls = 0;
  const lookup = createBlueskyReplies(async (url, options) => {
    calls++; assert.equal(url, `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(`at://${HANDLE}/app.bsky.feed.post/${RKEY}`)}&depth=1&parentHeight=0`);
    assert.equal(options!.redirect, 'error'); assert.equal(options!.credentials, 'omit'); assert.equal(options!.headers, undefined);
    const json = JSON.stringify(fixture); return new Response(json + ' '.repeat(1_048_576 - Buffer.byteLength(json)));
  }, () => now);
  assert.equal(await lookup('not a post'), null); assert.equal(calls, 0);
  const [first, second] = await Promise.all([lookup(ID), lookup(ID)]);
  assert.equal(first!.likes, 13); assert.equal(second, first); assert.equal(calls, 1);
  now = 299_999; await lookup(ID); assert.equal(calls, 1); now = 300_000; await lookup(ID); assert.equal(calls, 2);
});

test('Bluesky failures, redirects and oversized threads abstain quietly for thirty seconds', async () => {
  const redirected = new Response(JSON.stringify(fixture)); Object.defineProperty(redirected, 'redirected', { value: true });
  let cancelled = false;
  for (const answer of [() => { throw new Error('offline'); }, () => new Response('{}', { status: 500 }), () => redirected,
    () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-length': '1048577' } })] as (() => Response)[]) {
    let now = 0, calls = 0;
    const lookup = createBlueskyReplies(async () => { calls++; return answer(); }, () => now);
    assert.equal(await lookup(ID), null); now = 29_999; assert.equal(await lookup(ID), null); assert.equal(calls, 1);
    now = 30_000; assert.equal(await lookup(ID), null); assert.equal(calls, 2);
  }
  assert.equal(cancelled, true);
});

test('the five-second limit also ends a held Bluesky response body', async t => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { assert.equal(ms, 5_000); return timeout.signal; });
  let body!: ReadableStreamDefaultController<Uint8Array>, cancelled = false;
  const pending = createBlueskyReplies(async () => new Response(new ReadableStream<Uint8Array>({ start(controller) {
    body = controller; controller.enqueue(new TextEncoder().encode(JSON.stringify(fixture)));
  }, cancel() { cancelled = true; } })))(ID);
  await new Promise<void>(resolve => setImmediate(resolve)); timeout.abort();
  await new Promise<void>(resolve => setImmediate(resolve));
  // Let an unbounded reader finish too, so the test fails instead of hanging.
  if (!cancelled) body.close();
  assert.equal(await pending, null); assert.equal(cancelled, true);
});

test('Bluesky lookups are bounded: eight in flight and one hundred remembered', async () => {
  const waiting: (() => void)[] = []; let calls = 0;
  const held = createBlueskyReplies(async () => { calls++; await new Promise<void>(resolve => waiting.push(resolve)); return new Response('{}'); });
  const pending = Array.from({ length: 8 }, (_, index) => held(`${HANDLE}/a${index}`));
  assert.equal(await held(`${HANDLE}/a9`), null); assert.equal(calls, 8);
  for (const release of waiting) release(); await Promise.all(pending);
  let count = 0;
  const cached = createBlueskyReplies(async () => { count++; return new Response('{}'); });
  for (let index = 0; index <= 100; index++) await cached(`${HANDLE}/a${index}`);
  await cached(`${HANDLE}/a1`); assert.equal(count, 101); await cached(`${HANDLE}/a0`); assert.equal(count, 102);
});
