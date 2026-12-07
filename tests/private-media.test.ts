import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { RequestOptions } from 'node:https';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { test } from 'node:test';
import { AttachmentBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { data, execute } from '../src/commands/fix';
import type { Config } from '../src/config';
import { createPrivateMediaPreparer, privateMediaSource, PRIVATE_MEDIA_TOTAL_BYTES } from '../src/services/PrivateMedia';
import { createStaticImageInspector, staticImageMagic } from '../src/services/VideoAttachment';
import { commandInteraction, deferred, reached, type InteractionEvent } from './support/discord';

const MiB = 1024 * 1024, did = 'did:plc:abcdefghijklmnopqrstuvwx';
const bsky = 'https://bsky.app/profile/test.bsky.social/post/3test', instagram = 'https://www.instagram.com/p/TEST/';
const cdn = (index = 0) => `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/image${index}@jpeg`;
const options = { platforms: ['bluesky', 'instagram'], uploadLimit: 20 * MiB };
// Container-valid synthetic JPEG for transport tests. Decoder behavior is tested separately below and with real FFmpeg.
const jpeg = (length = 32) => { const bytes = Buffer.alloc(length); bytes[0] = 255; bytes[1] = 216; bytes[2] = 255; bytes[3] = 218; bytes[5] = 2; bytes[length - 2] = 255; bytes[length - 1] = 217; return bytes; };
function bluesky(count = 2) {
  return { thread: { $type: 'app.bsky.feed.defs#threadViewPost', post: {
    uri: `at://${did}/app.bsky.feed.post/3test`, author: { did, handle: 'test.bsky.social', labels: [] },
    record: { $type: 'app.bsky.feed.post', text: '@everyone caption never returned', embed: { $type: 'app.bsky.embed.images' } }, labels: [],
    embed: { $type: 'app.bsky.embed.images#view', images: Array.from({ length: count }, (_, index) => ({ fullsize: cdn(index) })) },
  } } };
}
function fixture() {
  const requests: RequestOptions[] = [], signals: AbortSignal[] = [], inspected: Buffer[] = [], dns: string[] = [];
  const state = { metadata: bluesky() as any,
    addresses: ['8.8.8.8'], media: (_request: RequestOptions): Response => new Response(jpeg(), { headers: { 'content-type': 'image/jpeg' } }),
    decode: true };
  const prepare = createPrivateMediaPreparer({ dns: async host => { dns.push(host); return state.addresses; },
    connect: async (request, signal) => {
      requests.push(request); signals.push(signal);
      if (request.hostname === 'public.api.bsky.app') {
        return new Response(JSON.stringify(state.metadata), { headers: { 'content-type': 'application/json' } });
      }
      return state.media(request);
    }, inspect: async bytes => { inspected.push(bytes); return state.decode ? { width: 2, height: 2 } : null; } });
  return { requests, signals, inspected, dns, state, prepare, source: bsky };
}

test('private static media uses the existing Bluesky provider and returns exact bytes in source order without a cache', async () => {
  const f = fixture();
  f.state.media = request => new Response(jpeg(String(request.path).includes('image0') ? 32 : 40),
    { headers: { 'content-type': 'image/jpeg' } });
  for (let repeat = 0; repeat < 2; repeat++) {
    const result = await f.prepare(f.source, options);
    assert(result); assert.equal(result.sourceUrl, f.source);
    assert.deepEqual(result.files.map(file => file.name), ['image-1.jpg', 'image-2.jpg']);
    assert.deepEqual(result.files.map(file => file.attachment), [jpeg(32), jpeg(40)]);
  }
  assert.equal(f.requests.length, 6, 'each explicit action has fresh metadata and downloads');
  assert.deepEqual(f.requests.slice(1, 3).map(request => String(request.path)),
    [0, 1].map(index => new URL(cdn(index)).pathname));
  assert.equal((f.requests[0].headers as Record<string, string>).Accept, 'application/json');
});

test('private transport pins public DNS for metadata and every media hop and never sends cookies or credentials', async () => {
  const f = fixture(); assert(await f.prepare(bsky, options));
  assert.deepEqual(f.dns, ['public.api.bsky.app', 'cdn.bsky.app', 'cdn.bsky.app']);
  for (const request of f.requests) {
    assert.equal(request.protocol, 'https:'); assert.equal(request.port, 443); assert.equal(request.servername, request.hostname);
    assert.equal(request.agent, false); assert.equal(request.rejectUnauthorized, true); assert.equal(request.family, 4);
    assert.equal(request.auth, undefined);
    const headers = request.headers as Record<string, string>;
    assert.deepEqual(Object.keys(headers).sort(), ['Accept', 'Accept-Encoding', 'User-Agent']);
    assert.equal(headers['Accept-Encoding'], 'identity');
    const lookup = request.lookup as Function;
    lookup(request.hostname, {}, (error: unknown, address: string, family: number) => { assert.equal(error, null); assert.equal(address, '8.8.8.8'); assert.equal(family, 4); });
    lookup(request.hostname, { all: true }, (error: unknown, addresses: unknown) => { assert.equal(error, null); assert.deepEqual(addresses, [{ address: '8.8.8.8', family: 4 }]); });
  }
  for (const addresses of [[], ['127.0.0.1'], ['8.8.8.8', '10.0.0.1'], ['::1'], Array(33).fill('8.8.8.8')]) {
    const blocked = fixture(); blocked.state.addresses = addresses;
    assert.equal(await blocked.prepare(bsky, options), null); assert.equal(blocked.requests.length, 0);
  }
});

test('private media requires one recognized enabled Bluesky post URL and a usable Discord allowance before network access', async () => {
  const f = fixture();
  for (const source of ['', 'https://x.com/user/status/1', 'https://example.com/a.jpg', bsky + ' ' + bsky,
    bsky + ' ||https://example.com||', instagram, instagram + ' https://example.com', 'http://bsky.app/profile/test.bsky.social/post/3test',
    'https://bsky.app:443/profile/test.bsky.social/post/3test', 'https://www.instagram.com/reel/TEST/',
    'https://www.instagram.com/tv/TEST/', 'https://www.instagram.com/share/TEST/', 'https://bsky.app/profile/test.bsky.social']) {
    assert.equal(privateMediaSource(source), null, source); assert.equal(await f.prepare(source, options), null);
  }
  for (const uploadLimit of [undefined, null, NaN, 0, MiB, '20000000']) assert.equal(await f.prepare(bsky, { ...options, uploadLimit }), null);
  assert.equal(await f.prepare(bsky, { ...options, platforms: [] }), null);
  assert.equal(await f.prepare(bsky, { ...options, signal: AbortSignal.abort() }), null);
  assert.equal(f.requests.length, 0);
});

test('Bluesky labels, author labels, record labels, quotes, videos and unknown image origins abstain before downloading', async () => {
  for (const mutate of [
    (post: any) => { post.labels = [{ val: 'porn' }]; },
    (post: any) => { post.author.labels = [{ val: 'sexual' }]; },
    (post: any) => { post.record.labels = { values: [{ val: 'nudity' }] }; },
    (post: any) => { post.labels = null; },
    (post: any) => { post.embed = { $type: 'app.bsky.embed.video#view' }; },
    (post: any) => { delete post.embed; delete post.record.embed; },
    (post: any) => { post.embed.images = []; },
    (post: any) => { post.embed.images[0].fullsize = 'https://evil.example/a.jpg'; },
    (post: any) => { post.embed.images[0].fullsize = cdn().replace(did, 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'); },
    (post: any) => { const images = post.embed; post.embed = { $type: 'app.bsky.embed.recordWithMedia#view', media: images,
      record: { record: { $type: 'app.bsky.embed.record#viewRecord', uri: `at://${did}/app.bsky.feed.post/quote`,
        author: post.author, value: { $type: 'app.bsky.feed.post', text: 'quoted' }, labels: [] } } }; },
  ]) {
    const f = fixture(); mutate(f.state.metadata.thread.post);
    assert.equal(await f.prepare(bsky, options), null); assert.equal(f.requests.length, 1);
  }
});

test('private image redirects stay within Bluesky author-scoped media hosts with a two-hop cap and fresh pinned DNS', async () => {
  const f = fixture();
  let redirects = 0;
  f.state.media = request => String(request.path).endsWith('@jpeg')
    ? (redirects++, new Response(null, { status: 302, headers: { location: String(request.path) + '?signed=ok' } }))
    : new Response(jpeg(), { headers: { 'content-type': 'image/jpeg' } });
  assert(await f.prepare(bsky, options)); assert.equal(redirects, 2); assert.equal(f.dns.length, 5);
  for (const location of ['https://evil.example/a.jpg', 'http://cdn.bsky.app/a.jpg', 'https://cdn.bsky.app:443/a.jpg',
    'https://user:pass@cdn.bsky.app/a.jpg', 'https://127.0.0.1/a.jpg', cdn().replace(did, 'did:plc:otherotherotherotherother'),
    cdn().replace('cdn.bsky.app', 'cdn.bsky.app:443'), cdn().replace('https:', '').replace('cdn.bsky.app', 'cdn.bsky.app:443')]) {
    const denied = fixture(); denied.state.media = () => new Response(null, { status: 302, headers: { location } });
    assert.equal(await denied.prepare(bsky, options), null); assert.equal(denied.requests.length, 2);
  }
  const loop = fixture(); loop.state.media = () => new Response(null, { status: 302, headers: { location: cdn() } });
  assert.equal(await loop.prepare(bsky, options), null); assert.equal(loop.requests.length, 4);
});

test('private image headers, magic bytes and decoder failures reject HTML, SVG, video, corruption and mismatched lengths', async () => {
  for (const [bytes, headers, status] of [
    [jpeg(), { 'content-type': 'text/html' }, 200], [Buffer.from('<html>challenge</html>'), { 'content-type': 'image/jpeg' }, 200],
    [jpeg(), { 'content-type': 'video/mp4' }, 200], [jpeg(), { 'content-type': 'image/svg+xml' }, 200],
    [jpeg(), { 'content-type': 'image/png' }, 200], [jpeg(), { 'content-type': 'image/jpeg', 'set-cookie': 'session=synthetic' }, 200],
    [jpeg(), { 'content-type': 'image/jpeg', 'content-encoding': 'gzip' }, 200],
    [jpeg(), { 'content-type': 'image/jpeg', 'content-range': 'bytes 0-31/32' }, 200],
    [jpeg(), { 'content-type': 'image/jpeg', 'content-length': '31' }, 200],
    [jpeg(), { 'content-type': 'image/jpeg', 'content-length': '33' }, 200],
    [jpeg(), { 'content-type': 'image/jpeg' }, 404], [Buffer.alloc(0), { 'content-type': 'image/jpeg' }, 200],
  ] as const) {
    const f = fixture(); f.state.media = () => new Response(Buffer.from(bytes), { status, headers: { ...headers } });
    assert.equal(await f.prepare(bsky, options), null);
  }
  const corrupt = fixture(); corrupt.state.decode = false;
  assert.equal(await corrupt.prepare(bsky, options), null); assert.equal(corrupt.inspected.length, 1);
});

test('private file count, per-file, total and Discord budgets reject the whole result without partial files', async () => {
  const over = fixture(); over.state.metadata = bluesky(11);
  assert.equal(await over.prepare(over.source, options), null); assert.equal(over.requests.length, 1);
  for (const declared of [String(8 * MiB + 1), '0', '-1', 'NaN']) {
    const f = fixture(); f.state.media = () => new Response(jpeg(), { headers: { 'content-type': 'image/jpeg', 'content-length': declared } });
    assert.equal(await f.prepare(bsky, options), null); assert.equal(f.inspected.length, 0);
  }
  const streamed = fixture(); streamed.state.media = () => new Response(jpeg(8 * MiB + 1), { headers: { 'content-type': 'image/jpeg' } });
  assert.equal((await streamed.prepare(bsky, options)) === null, true);
  const total = fixture(); total.state.metadata = bluesky(3);
  total.state.media = () => new Response(jpeg(7 * MiB), { headers: { 'content-type': 'image/jpeg' } });
  assert.equal((await total.prepare(bsky, { ...options, uploadLimit: 100 * MiB })) === null, true); assert.equal(total.inspected.length, 2);
  assert.equal(PRIVATE_MEDIA_TOTAL_BYTES, 19 * MiB);
  const discord = fixture(); discord.state.media = () => new Response(jpeg(600_000), { headers: { 'content-type': 'image/jpeg' } });
  assert.equal((await discord.prepare(bsky, { ...options, uploadLimit: 2 * MiB })) === null, true);
  const ten = fixture(); ten.state.metadata = bluesky(10);
  assert.equal((await ten.prepare(bsky, options))?.files.length, 10);
});

test('private jobs bound hanging DNS, connection, body, metadata and decoder work by cancellation', async () => {
  for (const stage of ['dns', 'connect', 'body', 'metadata', 'inspect']) {
    const controller = new AbortController(), entered = deferred();
    let cancelled = false;
    const waiting = () => { entered.resolve(); return new Promise<never>(() => {}); };
    const prepare = createPrivateMediaPreparer({ dns: stage === 'dns' ? waiting : async () => ['8.8.8.8'],
      connect: stage === 'connect' ? waiting : async request => {
        if (request.hostname === 'public.api.bsky.app') return new Response(stage === 'metadata'
          ? new ReadableStream({ start() { entered.resolve(); }, cancel() { cancelled = true; } }) : JSON.stringify(bluesky()),
        { headers: { 'content-type': 'application/json' } });
        if (stage === 'body') return new Response(new ReadableStream({ start() { entered.resolve(); }, cancel() { cancelled = true; } }),
          { headers: { 'content-type': 'image/jpeg' } });
        return new Response(jpeg(), { headers: { 'content-type': 'image/jpeg' } });
      }, inspect: stage === 'inspect' ? waiting : async () => ({ width: 2, height: 2 }) });
    const pending = prepare(bsky, { ...options, signal: controller.signal });
    await reached(entered.promise, pending, stage); controller.abort(); assert.equal(await pending, null, stage);
    if (stage === 'body' || stage === 'metadata') { await nextTurn(); assert(cancelled); }
  }
});

test('private jobs time out without caller cancellation and reject excess concurrent work', { timeout: 1_000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // AbortSignal.timeout uses the native timer; mock the constructor so this test controls that same deadline.
  const originalTimeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { const controller = new AbortController(); setTimeout(() => controller.abort(), ms); return controller.signal; });
  let entered = 0;
  const prepare = createPrivateMediaPreparer({ dns: async () => { entered++; return new Promise<string[]>(() => {}); } });
  const one = prepare(bsky, options), two = prepare(bsky, options);
  assert.equal(await prepare(bsky, options), null); assert.equal(entered, 2);
  t.mock.timers.tick(30_000);
  assert.equal(await one, null); assert.equal(await two, null);
  assert.notEqual(AbortSignal.timeout, originalTimeout);
});

test('private image body timeout cancels its reader at eight seconds without a caller abort', { timeout: 1_000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { const controller = new AbortController(); setTimeout(() => controller.abort(), ms); return controller.signal; });
  const f = fixture(), entered = deferred();
  let cancelled = false;
  f.state.media = () => new Response(new ReadableStream({ start() { entered.resolve(); }, cancel() { cancelled = true; } }),
    { headers: { 'content-type': 'image/jpeg' } });
  const work = f.prepare(bsky, options);
  await reached(entered.promise, work, 'image body'); t.mock.timers.tick(8_000);
  assert.equal(await work, null); assert(cancelled);
});

test('private total deadline stops sequential downloads that individually remain below their transfer timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { const controller = new AbortController(); setTimeout(() => controller.abort(), ms); return controller.signal; });
  const f = fixture(); f.state.metadata = bluesky(10);
  f.state.media = () => new Response(new ReadableStream({ start(controller) {
    const timer = setTimeout(() => { controller.enqueue(jpeg()); controller.close(); }, 4_000);
    f.signals.at(-1)!.addEventListener('abort', () => clearTimeout(timer), { once: true });
  } }), { headers: { 'content-type': 'image/jpeg' } });
  let settled = false, result: unknown;
  const pending = f.prepare(bsky, options).then(value => { settled = true; result = value; });
  for (let step = 0; step < 8; step++) { await nextTurn(); t.mock.timers.tick(4_000); await nextTurn(); }
  assert.equal(settled, true, 'the total deadline must stop the full set after 30 seconds');
  assert.equal(result, null); await pending;
});

test('private metadata rejects redirects, cookies, encoding, unavailable and oversized bodies without a media request', async () => {
  for (const response of [
    () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }),
    () => new Response(JSON.stringify(bluesky()), { headers: { 'content-type': 'application/json', 'set-cookie': 'session=synthetic' } }),
    () => new Response('{}', { headers: { 'content-type': 'text/html' } }),
    () => new Response('{}', { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } }),
    () => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }),
    () => new Response('x'.repeat(256 * 1024 + 1), { headers: { 'content-type': 'application/json' } }),
  ]) {
    let requests = 0;
    const prepare = createPrivateMediaPreparer({ dns: async () => ['8.8.8.8'], connect: async () => { requests++; return response(); } });
    assert.equal(await prepare(bsky, options), null); assert.equal(requests, 1);
  }
});

function interactionFixture(content = bsky, mediaOnly: boolean | undefined = true) {
  const events: InteractionEvent[] = [];
  const source = { delete: () => assert.fail('source deletion'), edit: () => assert.fail('source edit'), suppressEmbeds: () => assert.fail('source suppression') };
  const input = commandInteraction(events, {
    isChatInputCommand: () => true, options: { getString: () => content, getBoolean: (): boolean | undefined => mediaOnly },
    guildId: 'guild' as string | null, attachmentSizeLimit: 20 * MiB,
    channel: { isThread: () => false, send: () => assert.fail('public channel send') },
    memberPermissions: { has: (): boolean => true }, targetMessage: source,
    followUp: () => assert.fail('public follow-up'),
  });
  return { events, input, interaction: input as unknown as ChatInputCommandInteraction };
}
const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['bluesky', 'instagram'], translateTweets: false, settingsPath: 'unused' };

test('media_only slash option declares private static-image scope and remains optional', () => {
  const option = data.toJSON().options?.find(option => option.name === 'media_only');
  assert(option); assert.equal(option.type, 5); assert.notEqual(option.required, true);
  assert.match(option.description, /static images.*private files.*Bluesky/);
  assert.doesNotMatch(option.description, /Instagram/);
});

test('media_only always defers ephemeral in guild, DM, private-channel and user-install contexts regardless of send permission', async () => {
  for (const guild of [true, false]) for (const canSend of [true, false]) for (const context of [0, 1, 2]) {
    const f = interactionFixture(); f.input.guildId = guild ? 'guild' : null;
    Object.assign(f.input, { context, authorizingIntegrationOwners: { '1': 'user' } });
    f.input.memberPermissions.has = () => canSend;
    await execute(f.interaction, config, { preparePrivateMedia: async () => ({ sourceUrl: bsky,
      files: [new AttachmentBuilder(jpeg(), { name: 'image-1.jpg' })] }),
    lookupBluesky: async () => assert.fail('normal card path'), normalizeMobileLinks: async () => assert.fail('share resolver') });
    assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit']);
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral);
    const payload = f.events[1].payload;
    assert.equal(payload.content, `Original post: <${bsky}>`); assert.equal(payload.files.length, 1);
    assert.deepEqual(payload.allowedMentions, { parse: [] }); assert.deepEqual(payload.embeds, []); assert.deepEqual(payload.components, []);
  }
});

test('private failures, disabled settings, cancellation, setting changes and upload errors use only the ephemeral original response', async () => {
  for (const kind of ['unsupported', 'multiple', 'operator-disabled', 'server-disabled', 'unavailable', 'throw', 'cancelled', 'changed', 'upload']) {
    const f = interactionFixture(kind === 'unsupported' ? 'https://x.com/user/status/1' : kind === 'multiple' ? `${bsky} ${instagram}` : bsky);
    const controller = new AbortController();
    let enabled = true, prepares = 0;
    const prepare = async () => { prepares++; if (kind === 'throw') throw Error('provider private detail');
      if (kind === 'cancelled') controller.abort(); if (kind === 'changed') enabled = false;
      return kind === 'unavailable' ? null : { sourceUrl: bsky, files: [new AttachmentBuilder(jpeg(), { name: 'image-1.jpg' })] }; };
    if (kind === 'upload') Object.assign(f.input, { editReply: async (payload: any) => {
      if (payload.files.length) { f.events.push({ name: 'failed-upload', payload }); throw Error('Discord refused'); }
      f.events.push({ name: 'edit', payload });
    } });
    await execute(f.interaction, kind === 'operator-disabled' ? { ...config, rewritePlatforms: [] } : config, {
      preparePrivateMedia: prepare, signal: controller.signal,
      serverPreferences: () => ({ platforms: { bluesky: kind !== 'server-disabled' && enabled } }),
    });
    assert.equal(f.events[0].payload.flags, MessageFlags.Ephemeral, kind);
    const payload = f.events.at(-1)!.payload;
    assert.match(payload.content, /Private files unavailable/); assert.deepEqual(payload.files, []);
    assert.deepEqual(payload.embeds, []); assert.deepEqual(payload.components, []); assert.deepEqual(payload.allowedMentions, { parse: [] });
    if (['unsupported', 'multiple', 'operator-disabled', 'server-disabled'].includes(kind)) assert.equal(prepares, 0);
    assert(f.events.every(event => ['defer', 'edit', 'failed-upload'].includes(event.name)));
  }
});

test('absent or false media_only preserves normal fix handling and the automatic path cannot invoke private preparation', async () => {
  for (const value of [undefined, false]) {
    const f = interactionFixture('https://unsupported.example/image.jpg');
    f.input.options.getBoolean = () => value;
    await execute(f.interaction, { ...config, rewritePlatforms: [] }, { preparePrivateMedia: async () => assert.fail('private action without opt-in') });
    assert.equal(f.events[0].name, 'reply'); assert.match(f.events[0].payload.content, /No supported post link/);
  }
  const automatic = await readFile('src/services/SocialLinkService.ts', 'utf8');
  assert.doesNotMatch(automatic, /PrivateMedia|privateMediaReply|media_only/);
});

test('static-image inspection requires magic, a single decoded frame, valid dimensions and a successful strict decode', async () => {
  let calls = 0;
  const inspect = createStaticImageInspector({ execute: async (program, args) => {
    calls++; assert(args.includes('-protocol_whitelist')); assert(args.includes('file,pipe')); assert(args.includes('-max_alloc'));
    if (program === 'ffprobe') { assert(args.includes('-count_frames')); return JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 2, height: 2, nb_read_frames: '1' }] }); }
    assert(args.includes('-xerror')); assert(args.includes('explode')); return '';
  } });
  assert.deepEqual(await inspect(jpeg(), 'image/jpeg'), { width: 2, height: 2 }); assert.equal(calls, 2);
  assert.equal(await inspect(Buffer.from('<html>not an image</html>'), 'image/jpeg'), null); assert.equal(calls, 2);
  for (const extra of [{ nb_read_frames: '2' }, { codec_name: 'h264' }, { width: 8193 }, { height: 0 }]) {
    const bad = createStaticImageInspector({ execute: async () => JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 2, height: 2, nb_read_frames: '1', ...extra }] }) });
    assert.equal(await bad(jpeg(), 'image/jpeg'), null);
  }
  const corrupt = createStaticImageInspector({ execute: async program => {
    if (program === 'ffprobe') return JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 2, height: 2, nb_read_frames: '1' }] });
    throw Error('invalid pixels');
  } });
  assert.equal(await corrupt(jpeg(), 'image/jpeg'), null);
});

test('JPEG static boundaries reject multiple frames, truncated scans and trailing data', () => {
  assert(staticImageMagic(jpeg(), 'image/jpeg'));
  assert(!staticImageMagic(Buffer.concat([jpeg(), jpeg()]), 'image/jpeg'));
  assert(!staticImageMagic(jpeg().subarray(0, -2), 'image/jpeg'));
  assert(!staticImageMagic(Buffer.concat([jpeg(), Buffer.from('trailing')]), 'image/jpeg'));
});

test('static PNG checks chunk integrity including corrupt ancillary metadata before decoding', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAADklEQVR4nGNkAAMWCAUAADgABkRoBWYAAAAASUVORK5CYII=', 'base64');
  assert(staticImageMagic(png, 'image/png'));
  const corrupt = Buffer.from(png); corrupt[41] ^= 1;
  assert(!staticImageMagic(corrupt, 'image/png'));
});

test('static WebP rejects animation flags, animation chunks, malformed sizes and trailing bytes before decoding', () => {
  const chunk = (type: string, payload: Buffer) => { const result = Buffer.alloc(8 + payload.length + payload.length % 2); result.write(type); result.writeUInt32LE(payload.length, 4); payload.copy(result, 8); return result; };
  const webp = (...chunks: Buffer[]) => { const body = Buffer.concat([Buffer.from('WEBP'), ...chunks]), head = Buffer.alloc(8); head.write('RIFF'); head.writeUInt32LE(body.length, 4); return Buffer.concat([head, body]); };
  const image = chunk('VP8 ', Buffer.alloc(10));
  assert(staticImageMagic(webp(image), 'image/webp'));
  assert(!staticImageMagic(webp(chunk('ANIM', Buffer.alloc(6)), image), 'image/webp'));
  const flags = Buffer.alloc(10); flags[0] = 2;
  assert(!staticImageMagic(webp(chunk('VP8X', flags), image), 'image/webp'));
  assert(!staticImageMagic(webp(image, image), 'image/webp'));
  assert(!staticImageMagic(Buffer.concat([webp(image), Buffer.from('trailing')]), 'image/webp'));
  assert(!staticImageMagic(webp(image).subarray(0, -1), 'image/webp'));
});
