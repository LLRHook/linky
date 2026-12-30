import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ChannelType, MessageFlags, PermissionFlagsBits, PermissionsBitField,
  type ChatInputCommandInteraction, type Message, type MessageCreateOptions } from 'discord.js';
import { execute } from '../src/commands/fix';
import type { Config } from '../src/config';
import { blueskyPostPanel } from '../src/services/BlueskyPanel';
import { createBlueskyLookup, fetchBlueskyPost, type BlueskyLookup, type BlueskyResult } from '../src/services/BlueskyPost';
import { BLUESKY_CHECK_TIMEOUT, MAX_BLUESKY_POSTS, prepareBlueskyDelivery, withheldBlueskyNotice } from '../src/services/BlueskyRestriction';
import { createPrivateMediaPreparer } from '../src/services/PrivateMedia';
import { createLinkRepostHandler, type LinkRepostOptions } from '../src/services/SocialLinkService';
import { botMessage, commandInteraction, createForbidden, repostSource, sendableChannel, TEST_BOT_ID, TEST_CHANNEL_ID,
  type InteractionEvent } from './support/discord';

// Synthetic AppView payloads; no network is used.
const DID = 'did:plc:abcdefghijklmnopqrstuvwx', QUOTE_DID = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
const HANDLE = 'linky-test.bsky.social', LABEL = [{ src: DID, val: 'porn' }];
const link = (rkey: string) => `https://bsky.app/profile/${HANDLE}/post/${rkey}`;
const SOURCE = link('labelled'), CLEAR = link('clear');
const VIDEO = { $type: 'app.bsky.embed.video#view', playlist: 'https://video.bsky.app/watch/x/playlist.m3u8' };
const CARD = { $type: 'app.bsky.embed.external#view', external: { uri: 'https://example.com' } };
const IMAGES = { $type: 'app.bsky.embed.images#view', images: [{ fullsize: `https://cdn.bsky.app/img/feed_fullsize/plain/${DID}/a@jpeg` }] };

const quote = (extra: object = {}) => ({ $type: 'app.bsky.embed.record#viewRecord', uri: `at://${QUOTE_DID}/app.bsky.feed.post/q`,
  author: { did: QUOTE_DID, handle: 'quoted.bsky.social', labels: [] }, value: { $type: 'app.bsky.feed.post', text: 'q' }, labels: [], ...extra });
const quoting = (record: object) => ({ $type: 'app.bsky.embed.record#view', record });
const thread = (rkey: string, post: object = {}, words: object = {}, author: object = {}) => ({ thread: {
  $type: 'app.bsky.feed.defs#threadViewPost', post: { uri: `at://${DID}/app.bsky.feed.post/${rkey}`,
    author: { did: DID, handle: HANDLE, labels: [], ...author }, record: { $type: 'app.bsky.feed.post', text: 'Hello', embed: {}, ...words },
    embed: IMAGES, labels: [], ...post } } });
const reply = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const read = (value: unknown) => fetchBlueskyPost(`${HANDLE}/labelled`, async () => reply(value));

const RESTRICTED: [string, object][] = [
  ['post label', thread('labelled', { labels: LABEL })],
  ['record self-label', thread('labelled', {}, { labels: { $type: 'com.atproto.label.defs#selfLabels', values: [{ val: 'nudity' }] } })],
  ['author label', thread('labelled', {}, {}, { labels: [{ val: '!no-unauthenticated' }] })],
  ['labelled video', thread('labelled', { embed: VIDEO, labels: LABEL })],
  ['labelled link card', thread('labelled', { embed: CARD, labels: LABEL })],
  ['a bot author with a labelled post', thread('labelled', { labels: LABEL }, {}, { labels: [{ val: 'bot' }] })],
  ['quote label', thread('labelled', { embed: quoting(quote({ labels: LABEL })) })],
  ['quote author label', thread('labelled', { embed: quoting(quote({ author: { did: QUOTE_DID, handle: 'q.bsky.social', labels: LABEL } })) })],
  ['quote self-label', thread('labelled', { embed: quoting(quote({ value: { text: 'q', labels: { values: [{ val: 'sexual' }] } } })) })],
  ['labelled quoted video beside own video', thread('labelled', { embed: { $type: 'app.bsky.embed.recordWithMedia#view', media: VIDEO,
    record: { record: quote({ labels: LABEL, embeds: [VIDEO] }) } } })],
  ['a labelled quote inside a quote', thread('labelled', { embed: quoting(quote({ embeds: [quoting(quote({ labels: LABEL }))] })) })],
  ['labels that cannot be read', thread('labelled', { labels: {} })],
];
const outage = async () => new Response('{}', { status: 502 });
/** Verified, unlabelled posts without a block of their own. */
const UNRENDERABLE: [string, object][] = [
  ['video', thread('labelled', { embed: VIDEO })],
  ['link card', thread('labelled', { embed: CARD })],
  ['a quoted video', thread('labelled', { embed: quoting(quote({ embeds: [VIDEO] })) })],
  ['a quoted feed', thread('labelled', { embed: quoting({ $type: 'app.bsky.feed.defs#generatorView', creator: { did: QUOTE_DID, labels: [] } }) })],
  ['a quote of a quote', thread('labelled', { embed: quoting(quote({ embeds: [quoting(quote())] })) })],
  ['a bot account', thread('labelled', {}, {}, { labels: [{ val: 'bot' }] })],
  ['empty self-labels', thread('labelled', {}, { labels: { values: [] } })],
];
/** Answers that leave open which post this is, or what it or a post it quotes is labelled. */
const UNVERIFIED: [string, unknown][] = [
  ['a removed quote', thread('labelled', { embed: quoting({ $type: 'app.bsky.embed.record#viewNotFound', notFound: true }) })],
  ['a blocked quote', thread('labelled', { embed: quoting({ $type: 'app.bsky.embed.record#viewBlocked', blocked: true, author: { did: QUOTE_DID } }) })],
  ['a detached quote', thread('labelled', { embed: quoting({ $type: 'app.bsky.embed.record#viewDetached' }) })],
  ['not found', { thread: { $type: 'app.bsky.feed.defs#notFoundPost', notFound: true } }],
  ['blocked', { thread: { $type: 'app.bsky.feed.defs#blockedPost', blocked: true } }],
  ['another record key', thread('other', { labels: LABEL })],
  ['another author', thread('labelled', {}, {}, { handle: 'someone.else.social' })],
  ['an unusable handle', thread('labelled', {}, {}, { handle: 'handle.invalid' })],
  ['a URI of another account', thread('labelled', { uri: `at://${QUOTE_DID}/app.bsky.feed.post/labelled` })],
  ['another record type', thread('labelled', {}, { $type: 'app.bsky.feed.like' })],
  ['no words', thread('labelled', {}, { text: 7 })],
  ['an unknown embed', thread('labelled', { embed: { $type: 'app.bsky.embed.future#view' } })],
  ['an unknown quoted record', thread('labelled', { embed: quoting({ $type: 'app.bsky.future#view' }) })],
  ['a quoted feed without its creator', thread('labelled', { embed: quoting({ $type: 'app.bsky.feed.defs#generatorView' }) })],
  ['a quote of another account', thread('labelled', { embed: quoting(quote({ uri: `at://${DID}/app.bsky.feed.post/q` })) })],
  ['a quote with malformed embeds', thread('labelled', { embed: quoting(quote({ embeds: {} })) })],
  ['a quote its view leaves out', thread('labelled', { embed: undefined }, { embed: { $type: 'app.bsky.embed.record' } })],
  ['a quote shown as images only', thread('labelled', {}, { embed: { $type: 'app.bsky.embed.recordWithMedia' } })],
  ['a quote in a quote its view leaves out', thread('labelled', { embed: quoting(quote({
    value: { $type: 'app.bsky.feed.post', text: 'q', embed: { $type: 'app.bsky.embed.record' } } })) })],
  ['null', null], ['an array', []], ['an empty object', {}],
];

const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());

test('a label on the post, author, record or any quote is restricted whatever the post embeds', async () => {
  for (const [name, value] of RESTRICTED) assert.equal(await read(value), 'restricted', name);
});

test('a verified post without a block is told apart from one that could not be verified', async () => {
  for (const [name, value] of UNRENDERABLE) assert.equal(await read(value), 'unrenderable', name);
  for (const [name, value] of UNVERIFIED) assert.equal(await read(value), null, name);
  const failures: [string, typeof fetch][] = [
    ['outage', outage],
    ['refused', async () => { throw new TypeError('redirect refused'); }],
    ['timeout', async () => { throw new DOMException('timed out', 'TimeoutError'); }],
    ['malformed JSON', async () => new Response('{"thread":')],
    ['oversized', async () => reply({ ...thread('labelled', { embed: VIDEO }), padding: 'x'.repeat(256 * 1024) })],
  ];
  for (const [name, answer] of failures) assert.equal(await fetchBlueskyPost(`${HANDLE}/labelled`, answer), null, name);
  assert(typeof (await read(thread('labelled'))) === 'object');
  const unusable = (labels: object[]) => async () => reply(thread('labelled', { embed: VIDEO }, {}, { handle: 'handle.invalid', labels }));
  assert.equal(await fetchBlueskyPost(`${DID}/labelled`, unusable([])), 'unrenderable', 'a DID link needs no handle');
  assert.equal(await fetchBlueskyPost(`${DID}/labelled`, unusable(LABEL)), 'restricted');
  assert.equal(await fetchBlueskyPost(`${QUOTE_DID}/labelled`, unusable([])), null, 'another DID');
});

test('a restriction is cached for five minutes, not the 30 s of a failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let requests = 0;
  const lookup = createBlueskyLookup(async () => { requests++; return reply(thread('labelled', { labels: LABEL })); });
  assert.equal(await lookup(`${HANDLE}/labelled`), 'restricted');
  t.mock.timers.tick(5 * 60_000 - 1);
  assert.equal(await lookup(`${HANDLE}/labelled`), 'restricted');
  assert.equal(requests, 1);
  assert.equal(await blueskyPostPanel(SOURCE, ['bluesky'], lookup), undefined, 'a restricted post never has a block');
});

test('an expired restriction stays withheld through an outage and until a lookup verifies the post', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let answer: () => Promise<Response> = async () => reply(thread('labelled', { labels: LABEL })), requests = 0;
  const lookup = createBlueskyLookup(async () => { requests++; return answer(); });
  const state = async () => (await prepareBlueskyDelivery(SOURCE, lookup)).blocked;
  assert.equal(await state(), 'restricted');
  answer = outage;
  t.mock.timers.tick(5 * 60_000);
  assert.equal(await state(), 'unverified');
  assert.equal(await state(), 'unverified');
  assert.equal(requests, 2, 'a failure is not asked again for 30 s');
  answer = async () => reply(thread('labelled', { embed: VIDEO }));
  t.mock.timers.tick(30_000);
  assert.equal(await state(), undefined);
  assert.equal(await state(), undefined);
  assert.equal(requests, 3, 'a verified video is cached like a post');
});

test('a ninth concurrent lookup is unverified, and so withheld', async () => {
  const gates: (() => void)[] = [];
  const lookup = createBlueskyLookup(async url => {
    await new Promise<void>(resolve => gates.push(resolve));
    return reply(thread(decodeURIComponent(String(url)).split('.post/')[1].split('&')[0], { embed: VIDEO }));
  });
  const waiting = Array.from({ length: 8 }, (_, index) => lookup(`${HANDLE}/p${index}`));
  assert.equal((await prepareBlueskyDelivery(CLEAR, lookup)).blocked, 'unverified');
  gates.forEach(open => open());
  assert((await Promise.all(waiting)).every(result => result === 'unrenderable'));
});

test('a delivery reads each visible post once, at most four at a time, and hides every post when one is blocked', async () => {
  let active = 0, peak = 0;
  const calls: string[] = [];
  const clear: BlueskyLookup = async id => {
    calls.push(id); peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve)); active--;
    return 'unrenderable';
  };
  const many = Array.from({ length: MAX_BLUESKY_POSTS }, (_, index) => link(`p${index}`));
  const open = await prepareBlueskyDelivery([...many, many[0], `<${link('hidden')}>`, `||${link('spoiler')}||`].join(' '), clear);
  assert.equal(open.blocked, undefined);
  assert.deepEqual(calls, many.map((_, index) => `${HANDLE}/p${index}`));
  assert.equal(peak, 4);
  await open.lookupBluesky(`${HANDLE}/p0`);
  assert.equal(calls.length, many.length, 'the snapshot sends nothing more');
  const post = await read(thread('labelled'));
  const mixed = await prepareBlueskyDelivery(`${CLEAR} ${SOURCE}`, async id => id.endsWith('labelled') ? 'restricted' : post);
  assert.deepEqual([mixed.blocked, mixed.blockedUrls], ['restricted', [SOURCE]]);
  assert.equal(await mixed.lookupBluesky(`${HANDLE}/clear`), null);
  for (const failing of [async () => { throw new Error('offline'); }, async () => null, undefined] as (BlueskyLookup | undefined)[]) {
    const failed = await prepareBlueskyDelivery(SOURCE, failing);
    assert.deepEqual([failed.blocked, failed.blockedUrls], ['unverified', [SOURCE]]);
  }
  assert.equal((await prepareBlueskyDelivery('https://example.com', undefined)).blocked, undefined, 'no Bluesky post needs no lookup');
});

test('a delivery has one time limit, a post limit and a notice that always fits', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const hung: BlueskyLookup = () => { calls++; return new Promise(() => {}); };
  const pending = prepareBlueskyDelivery(Array.from({ length: 9 }, (_, index) => link(`p${index}`)).join(' '), hung);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(BLUESKY_CHECK_TIMEOUT);
  assert.equal((await pending).blocked, 'unverified');
  assert.equal(calls, 4, 'nothing more is asked after the limit');
  const long = Array.from({ length: MAX_BLUESKY_POSTS + 1 }, (_, index) => `${link(`${index}`.padEnd(430, 'x'))}#${'f'.repeat(900)}`);
  const over = await prepareBlueskyDelivery(long.join(' '), forbidden.forbid('no lookup over the post limit') as BlueskyLookup);
  assert.equal(over.blocked, 'unverified');
  const notice = withheldBlueskyNotice(over);
  assert(notice.length <= 2_000, String(notice.length));
  assert.equal(notice.match(/<https:/g)?.length, 3);
  assert.doesNotMatch(notice, /#/);
  assert.match(notice, /\nand 8 more$/);
});

/** AppView answers: `labelled` is a labelled video, `clear` an ordinary video, which has no block of its own. */
function appView() {
  const requests: string[] = [];
  const lookup = createBlueskyLookup(async url => {
    const rkey = decodeURIComponent(String(url)).split('.post/')[1].split('&')[0];
    requests.push(rkey);
    return rkey === 'down' ? outage() : reply(thread(rkey, { embed: VIDEO, labels: rkey === 'labelled' ? LABEL : [] }));
  });
  return { requests, lookup };
}

async function automatic(content: string, options: LinkRepostOptions = {}, run: { refresh?: boolean; forceReply?: boolean; manualRetry?: boolean } = {}) {
  const view = appView(), sends: MessageCreateOptions[] = [], events: string[] = [];
  const card = botMessage({ components: [], delete: async () => { events.push('delete card'); } });
  const source = repostSource({ content, guild: { members: { me: { id: TEST_BOT_ID } }, premiumTier: 0 },
    client: { user: { id: TEST_BOT_ID }, on() {}, off() {} },
    channel: sendableChannel({ type: ChannelType.GuildText, send: async (payload: MessageCreateOptions) => { sends.push(payload); return card; } }),
    delete: async () => { events.push('delete original'); } });
  const log = { info: () => {}, warn: () => {}, error: () => {} };
  const handler = createLinkRepostHandler([TEST_CHANNEL_ID], log, undefined, { platforms: ['bluesky', 'tiktok'], lookupBluesky: view.lookup,
    rememberRepost: async () => true, verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: true, attributed: [...expected] }),
    ...options });
  await handler(source as unknown as Message, run);
  return { requests: view.requests, sends, events };
}

test('automatic delivery withholds every blocked preview, with only a Retry notice for an unverified refresh', async () => {
  for (const mode of ['replace', 'reply'] as const) for (const run of [{}, { manualRetry: true, forceReply: true }, { refresh: true }]) {
    for (const rkey of ['labelled', 'down']) for (const content of [link(rkey), `${CLEAR} ${link(rkey)}`, `${link(rkey)} https://www.tiktok.com/@name/video/123`]) {
      const f = await automatic(content, { serverPreferences: () => ({ mode }), verifyPreview: forbidden.forbid('no fixer card'),
        normalizeMobileLinks: forbidden.forbid('no share resolution') }, run);
      if ('refresh' in run && run.refresh && rkey === 'down') {
        assert.equal(f.sends.length, 1);
        assert.match(String(f.sends[0].content), /could not check a Bluesky post for content labels/);
        assert.doesNotMatch(JSON.stringify(f.sends[0]), /bskx|fxbsky|vxtiktok/);
      } else {
        assert.deepEqual(f.sends, [], `${mode} ${content}`);
      }
      assert.deepEqual(f.events, []);
      assert.equal(f.requests.filter(key => key === rkey).length, 1);
    }
  }
});

test('automatic delivery keeps the ordinary fixer card of verified unlabelled videos, with one request per post', async () => {
  for (const rkeys of [['clear'], ['clear', 'other']]) {
    const f = await automatic(rkeys.map(link).join(' '));
    assert.equal(f.sends.length, 1);
    for (const rkey of rkeys) assert(String(f.sends[0].content).includes(`https://bskx.app/profile/${HANDLE}/post/${rkey}`));
    assert.deepEqual(f.requests, rkeys);
  }
});

test('an opted-out sharer, a bypass, a disabled platform and hidden links send no Bluesky request', async () => {
  for (const [content, options] of [
    [SOURCE, { isOptedOut: () => true }],
    [SOURCE, { serverEnabled: () => false }],
    [`${SOURCE} https://www.tiktok.com/@name/video/123`, { serverPreferences: () => ({ platforms: { bluesky: false } }) }],
    [`<${SOURCE}> https://www.tiktok.com/@name/video/123`, {}],
  ] as [string, LinkRepostOptions][]) assert.deepEqual((await automatic(content, options)).requests, [], content);
});

const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['bluesky', 'tiktok'],
  translateTweets: false, settingsPath: 'unused' };
type Payload = { flags?: number; content?: string | null; components?: unknown[]; files?: unknown[] };

function manual(content: string, { guild = true, slash = true, mediaOnly = false } = {}) {
  const events: InteractionEvent<Payload>[] = [];
  const message = botMessage({ components: [] });
  const input = commandInteraction(events, { isChatInputCommand: () => slash, guildId: guild ? 'guild' : null,
    client: { user: { id: TEST_BOT_ID }, on() {}, off() {} }, channel: guild ? { isThread: () => false } : null,
    appPermissions: new PermissionsBitField(PermissionFlagsBits.AttachFiles),
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), attachmentSizeLimit: 20 * 1024 * 1024,
    options: { getString: () => content, getBoolean: () => mediaOnly }, targetMessage: { id: '1', content, editedTimestamp: null },
    editReply: async (payload: Payload) => { events.push({ name: 'edit', payload }); return message as unknown as Message; },
    fetchReply: async () => message as unknown as Message });
  return { events, interaction: input as unknown as ChatInputCommandInteraction };
}

test('/fix and Fix with Linky withhold a restricted or unverified post in a DM and a server, alone or beside other links', async () => {
  for (const guild of [true, false]) for (const slash of [true, false]) {
    for (const rkey of ['labelled', 'down']) for (const content of [link(rkey), `${CLEAR} ${link(rkey)}`, `${link(rkey)} https://www.tiktok.com/@name/video/123`]) {
      const view = appView(), f = manual(content, { guild, slash });
      await execute(f.interaction, config, { lookupBluesky: view.lookup, verifyPreview: forbidden.forbid('no fixer card') });
      assert.deepEqual(f.events.map(event => event.name), ['defer', 'edit'], 'acknowledged before the lookup');
      const notice = f.events[1].payload!;
      assert.match(notice.content!, rkey === 'down' ? /could not check a Bluesky post for content labels/ : /withheld the preview because a Bluesky post/);
      assert(notice.content!.endsWith(`unchanged${rkey === 'down' ? '; try again in a minute' : ''}.\n<${link(rkey)}>`), 'only the blocked link, suppressed');
      assert.equal(notice.flags, MessageFlags.SuppressEmbeds);
      assert.deepEqual(notice.components, []);
      assert.doesNotMatch(JSON.stringify(f.events), /bskx|fxbsky|tnktok/);
      assert.equal(view.requests.filter(key => key === rkey).length, 1);
    }
  }
});

test('/fix keeps the ordinary fixer card of verified unlabelled videos, with one request per post', async () => {
  for (const guild of [true, false]) for (const rkeys of [['clear'], ['clear', 'other']]) {
    const view = appView(), f = manual(rkeys.map(link).join(' '), { guild });
    await execute(f.interaction, config, { lookupBluesky: view.lookup,
      verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: true, attributed: [...expected] }) });
    const sent = JSON.stringify(f.events);
    for (const rkey of rkeys) assert(sent.includes(`https://bskx.app/profile/${HANDLE}/post/${rkey}`));
    assert.deepEqual(view.requests, rkeys);
  }
  const off = appView(), f = manual(SOURCE);
  await execute(f.interaction, config, { lookupBluesky: off.lookup, serverPreferences: () => ({ platforms: { bluesky: false } }) });
  assert.deepEqual(off.requests, [], 'a disabled platform is not looked up');
});

/** Answers in order; the last one repeats. */
function sequence(...answers: BlueskyResult[]) {
  const calls: string[] = [];
  const lookup: BlueskyLookup = async id => { calls.push(id); return answers[Math.min(calls.length, answers.length) - 1]; };
  return { calls, lookup };
}
const missed = async (_message: unknown, expected: readonly unknown[]) => ({ ok: false, missing: [...expected] as never[], videoMetadata: false });
const textPost = async () => { const post = await read(thread('labelled')); assert(post && typeof post !== 'string'); return post; };

test('automatic delivery checks again after other work, before the first publication and before each provider retry', async () => {
  for (const late of ['restricted', null] as const) {
    const first = sequence('unrenderable', late);
    const f = await automatic(SOURCE, { lookupBluesky: first.lookup });
    assert.deepEqual([f.sends, f.events, first.calls.length], [[], [], 2], 'the original is kept');
    const block = sequence(await textPost(), late);
    assert.deepEqual((await automatic(SOURCE, { lookupBluesky: block.lookup })).sends, [], 'nor a block');
    assert.equal(block.calls.length, 2);
    const retry = sequence('unrenderable', 'unrenderable', late);
    const g = await automatic(SOURCE, { lookupBluesky: retry.lookup, verifyPreview: missed });
    assert.equal(g.sends.length, 1);
    assert.deepEqual(g.events, ['delete card'], 'the unconfirmed card is removed and not edited to another provider');
    assert.equal(retry.calls.length, 3);
  }
});

test('an unconfirmed automatic block is not replaced by a card once its post cannot be verified', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const late of ['restricted', null] as const) {
    const post = await textPost(), answers = sequence(post, post, late);
    let done = false;
    const pending = automatic(SOURCE, { lookupBluesky: answers.lookup }).finally(() => { done = true; });
    for (let turn = 0; turn < 60 && !done; turn++) { await new Promise(resolve => setImmediate(resolve)); t.mock.timers.tick(1_000); }
    const f = await pending;
    assert.equal(f.sends.length, 1, 'only the block');
    assert.equal(f.sends[0].flags, MessageFlags.IsComponentsV2);
    assert.deepEqual(f.events, ['delete card'], 'the block is removed and the original kept');
    assert.equal(answers.calls.length, 3);
  }
});

test('/fix checks again before its card, its block, the card after a block and a provider retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const post = await textPost();
  for (const late of ['restricted', null] as const) for (const [stage, answers] of [
    ['card', ['unrenderable', late]], ['block', [post, late]], ['after block', [post, post, late]], ['retry', ['unrenderable', 'unrenderable', late]],
  ] as [string, BlueskyResult[]][]) {
    const view = sequence(...answers), f = manual(SOURCE);
    let done = false;
    const pending = execute(f.interaction, config, { lookupBluesky: view.lookup, verifyPreview: missed }).finally(() => { done = true; });
    for (let turn = 0; turn < 60 && !done; turn++) { await new Promise(resolve => setImmediate(resolve)); t.mock.timers.tick(1_000); }
    await pending;
    const last = f.events.at(-1)!.payload!;
    assert.match(JSON.stringify(last), late ? /has a content label/ : /could not check a Bluesky post/, stage);
    assert.doesNotMatch(JSON.stringify(last), /bskx|fxbsky|cdn\.bsky/, stage);
    assert.equal(last.flags, stage === 'after block' ? MessageFlags.IsComponentsV2 : MessageFlags.SuppressEmbeds, stage);
    assert.equal(f.events.length, stage === 'card' || stage === 'block' ? 2 : 3, stage);
    assert.equal(view.calls.length, answers.length, stage);
  }
});

test('private media returns no file and downloads nothing for any restricted or unverified post', async () => {
  for (const [name, value] of [...RESTRICTED, ...UNVERIFIED]) {
    const hosts: string[] = [];
    const prepare = createPrivateMediaPreparer({ dns: async () => ['8.8.8.8'],
      connect: async request => { hosts.push(String(request.hostname)); return reply(value); } });
    const f = manual(SOURCE, { guild: false, mediaOnly: true });
    await execute(f.interaction, config, { preparePrivateMedia: prepare, lookupBluesky: forbidden.forbid('no card lookup') as BlueskyLookup });
    assert.deepEqual(hosts, ['public.api.bsky.app'], name);
    const last = f.events.at(-1)!.payload!;
    assert.deepEqual(last.files, []);
    assert.match(last.content!, /^Private files unavailable/);
  }
});
