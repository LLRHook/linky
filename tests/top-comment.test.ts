import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ComponentType, type APIMessageTopLevelComponent, type Message } from 'discord.js';
import type { BlueskyPost } from '../src/services/BlueskyPost';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { parseLinkedInPost, formatLinkedInPost } from '../src/services/LinkedIn';
import { blockWithTopComment, cardWithTopComment, contentWithoutTopComment, contentWithTopComment, findTopComment, formatTopComment, topCommentInTime,
  type ShownComment, type TopComment } from '../src/services/TopComment';
import type { TweetTranslation } from '../src/services/TweetTranslation';
import { botMessage, repostSource, sendableChannel, TEST_CHANNEL_ID } from './support/discord';
import golden from './fixtures/linkedin-comments-golden.json';

const COMMENT: TopComment = { name: 'Ada', handle: 'ada', text: 'Nice post', likes: 1234 };
const SHOWN = '-# 💬 Top reply · **Ada** @\u200bada · 1.2K likes\n> Nice post';
const READY: ShownComment = { text: SHOWN, media: [] };
const tweet = (extra = {}) => ({ url: 'https://x.com/a/status/20', replies: 4, text: 'Post', language: null, author: { name: 'A' }, photos: [], ...extra }) as unknown as TweetTranslation;
const bluesky = (extra = {}) => ({ url: 'https://bsky.app/profile/a.example/post/abc', replyCount: 4, author: { did: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' }, ...extra }) as unknown as BlueskyPost;
const never = async () => assert.fail('No lookup may be sent');

test('the comment is two lines: its writer, then its words', () => {
  assert.equal(formatTopComment(COMMENT, 'reply'), SHOWN);
  assert.equal(formatTopComment({ name: 'Ada', text: 'One', likes: 1 }, 'comment'), '-# 💬 Top comment · **Ada** · 1 like\n> One');
  assert.equal(formatTopComment({ name: 'Ada', text: 'None', likes: 0 }, 'YouTube comment'), '-# 💬 Top YouTube comment · **Ada**\n> None');
  for (const comment of [{ name: '', text: 'x' }, { name: 'Ada', text: ' \n ' }, { name: 'Ada', text: 'https://example.test/only-a-link' }]) {
    assert.equal(formatTopComment(comment, 'reply'), null);
  }
});

test('a comment of only photos or GIFs is its writer line alone', () => {
  const media = [{ type: 'photo' as const, url: 'https://pbs.twimg.com/media/A.jpg' }], line = '-# 💬 Top reply · **Ada** @\u200bada · 1.2K likes';
  for (const text of ['', 'https://example.test/only-a-link']) assert.equal(formatTopComment({ ...COMMENT, text, media }, 'reply'), line);
  assert.equal(formatTopComment({ ...COMMENT, media }, 'reply'), SHOWN);
  assert.equal(formatTopComment({ ...COMMENT, name: '', media }, 'reply'), null);
  assert.equal(formatTopComment({ ...COMMENT, text: '', media: [] }, 'reply'), null);
});

test('hostile comment text cannot mention, link, format or leave its two lines', () => {
  const text = '@everyone <@1> <#2> **bold** [x](https://evil.test) discord.gg/evil\n# heading\n> quote\u202e ||spoiler|| `code`';
  const shown = formatTopComment({ name: `**@here**\n${'n'.repeat(100)}`, handle: 'a_b_c', text, likes: 3 }, 'reply')!;
  assert.equal(shown.split('\n').length, 2);
  assert.doesNotMatch(shown, /@(?!\u200b)/); assert.doesNotMatch(shown, /https?:|discord\.gg|\u202e/);
  assert.doesNotMatch(shown.split('\n')[1].slice(2), /(?<!\\)[*_`|[\]()<>#]/);
  for (const value of ['*@'.repeat(500), '🚀'.repeat(300), 'a'.repeat(500)]) {
    const line = formatTopComment({ name: value, text: value }, 'reply')!.split('\n');
    assert.ok(line[1].length <= 202, String(line[1].length)); assert.ok(line[0].length <= 90); assert.ok(!line[1].endsWith('\\'));
  }
});

test('a card post gains the comment under its text and loses exactly that again', () => {
  const content = 'Look https://x.com/a/status/20\n> quoted';
  assert.equal(contentWithTopComment(content, SHOWN), `${content}\n${SHOWN}`);
  assert.equal(contentWithoutTopComment(`${content}\n${SHOWN}`), content);
  assert.equal(contentWithoutTopComment(content), content);
  assert.equal(contentWithoutTopComment(`a\n${SHOWN}\nmore`), `a\n${SHOWN}\nmore`, 'only at the end');
  const full = 'a'.repeat(1_999 - SHOWN.length);
  assert.equal(contentWithTopComment(full, SHOWN).length, 2_000);
  assert.equal(contentWithTopComment(`${full}a`, SHOWN), `${full}a`, 'a full message is left alone');
});

test('a card gains the comment at the end of its text only when it fits Discord\'s embed limits', () => {
  assert.deepEqual(cardWithTopComment({ title: 'T', description: 'Post' }, SHOWN), { title: 'T', description: `Post\n\n${SHOWN}` });
  assert.deepEqual(cardWithTopComment({ title: 'T' }, SHOWN), { title: 'T', description: SHOWN });
  const room = 4_096 - SHOWN.length - 2;
  assert.equal(cardWithTopComment({ description: 'a'.repeat(room) }, SHOWN)!.description!.length, 4_096);
  assert.equal(cardWithTopComment({ description: 'a'.repeat(room + 1) }, SHOWN), null);
  const rest = { title: 't'.repeat(200), author: { name: 'n'.repeat(100) }, footer: { text: 'f'.repeat(600) }, fields: [{ name: 'x'.repeat(4), value: 'v'.repeat(1_000) }] };
  assert.equal(cardWithTopComment({ ...rest, description: 'a'.repeat(room) }, SHOWN)!.description!.length, 4_096, 'exactly 6,000 in all');
  assert.equal(cardWithTopComment({ ...rest, title: 't'.repeat(201), description: 'a'.repeat(room) }, SHOWN), null);
});

test('a post block gains the comment as its last line only when it fits', () => {
  const block = (text: string): APIMessageTopLevelComponent[] => [{ type: ComponentType.TextDisplay, content: 'lead' },
    { type: ComponentType.Container, components: [{ type: ComponentType.TextDisplay, content: text }] }];
  const before = block('post'), next = blockWithTopComment(before, READY);
  assert.deepEqual(before, block('post'), 'the published block is not changed in place');
  assert.deepEqual(next[1], { type: ComponentType.Container, components: [{ type: ComponentType.TextDisplay, content: 'post' }, { type: ComponentType.TextDisplay, content: SHOWN }] });
  const room = 4_000 - 'lead'.length - SHOWN.length;
  assert.notDeepEqual(blockWithTopComment(block('a'.repeat(room)), READY), block('a'.repeat(room)));
  const url = 'https://pbs.twimg.com/media/A.jpg', gif = 'https://gif.fxtwitter.com/tweet_video/A.gif';
  const pictured: ShownComment = { text: SHOWN, media: [{ type: 'photo', url }, { type: 'gif', url: gif }] };
  assert.deepEqual((blockWithTopComment(before, pictured)[1] as { components: unknown[] }).components.slice(1), [{ type: ComponentType.TextDisplay, content: SHOWN },
    { type: ComponentType.MediaGallery, items: [{ media: { url }, description: 'Photo from the top reply.' }, { media: { url: gif }, description: 'GIF from the top reply.' }] }], 'its photos and GIFs come right after it');
  for (const comment of [READY, pictured]) assert.deepEqual(blockWithTopComment(block('a'.repeat(room + 1)), comment), block('a'.repeat(room + 1)));
  const plain: APIMessageTopLevelComponent[] = [{ type: ComponentType.TextDisplay, content: 'lead' }];
  assert.equal(blockWithTopComment(plain, READY), plain);
});

test('one lookup is sent for a lone post that reports replies, and none otherwise', async () => {
  const asked: string[] = [], lookup = async (id: string) => { asked.push(id); return COMMENT; };
  assert.deepEqual(await findTopComment({ tweet: tweet() }, { lookupXReply: lookup, lookupBlueskyReply: never }), READY);
  assert.deepEqual(await findTopComment({ bluesky: bluesky() }, { lookupXReply: never, lookupBlueskyReply: lookup }), READY);
  assert.deepEqual(asked, ['20', 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/abc']);
  // The lookup never rejects, so a call is counted rather than thrown.
  asked.length = 0;
  const sources = { lookupXReply: lookup, lookupBlueskyReply: lookup };
  for (const post of [{}, { tweet: tweet({ replies: 0 }) }, { tweet: tweet({ replies: undefined }) }, { tweet: tweet({ sensitivity: 'sensitive' }) },
    { tweet: tweet({ url: 'https://x.com/a' }) }, { bluesky: bluesky({ replyCount: 0 }) }, { linkedIn: null }]) {
    assert.equal(await findTopComment(post, sources), null, JSON.stringify(post));
  }
  assert.deepEqual(asked, []);
  assert.match((await findTopComment({ linkedIn: { name: 'Lin', text: 'Hi', likes: 2 } }, sources))!.text, /Top comment · \*\*Lin\*\* · 2 likes\n> Hi$/);
  assert.equal(await findTopComment({ tweet: tweet() }, { lookupXReply: async () => { throw new Error('offline'); } }), null);
  assert.equal(await findTopComment({ tweet: tweet() }, {}), null);
});

test('a slow comment is given up after 1.5 seconds and a cancelled delivery never waits', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let settled: ShownComment | null | undefined;
  const waiting = topCommentInTime(new Promise<ShownComment>(() => {})).then(value => { settled = value; });
  t.mock.timers.tick(1_499); await Promise.resolve(); await Promise.resolve(); assert.equal(settled, undefined);
  t.mock.timers.tick(1); await waiting; assert.equal(settled, null);
  assert.equal(await topCommentInTime(Promise.resolve(READY)), READY); assert.equal(await topCommentInTime(undefined), null);
  assert.equal(await topCommentInTime(Promise.resolve(READY), AbortSignal.abort()), null);
});

for (const [replies, shown] of [[true, true], [false, false], [undefined, false]] as const) test(`automatic LinkedIn card shows its comment only with the setting on: ${replies}`, async () => {
  const url = golden.ld['@id'], post = parseLinkedInPost([golden.ld], url)!;
  const edits: { components?: { components?: { content?: string }[] }[]; allowedMentions?: { parse?: string[] } }[] = [], sends: unknown[] = [];
  const card = botMessage({ embeds: formatLinkedInPost(post).map(embed => ({ ...embed, toJSON: () => embed })), edit: async (payload: typeof edits[number]) => { edits.push(payload); return card; } });
  const source = repostSource({ content: url, channel: sendableChannel({ send: async (payload: unknown) => { sends.push(payload); return card; } }) });
  await createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error() {} }, undefined, {
    platforms: ['articles'], serverPreferences: () => replies === undefined ? {} : { replies }, rememberRepost: async () => true,
    lookupArticle: async raw => ({ source: raw, url, title: 'LinkedIn post', publisher: 'LinkedIn', linkedIn: post, topComment: { name: 'Lin', text: 'Well said', likes: 2 } }),
    verifyPreview: async (_message, expected) => ({ ok: true, missing: [], videoMetadata: false, attributed: [...expected] }),
  })(source as unknown as Message);
  assert.doesNotMatch(JSON.stringify(sends), /Top comment/);
  const [text, comment] = [edits.at(-1)!.components![0].components!.at(0)!.content!, edits.at(-1)!.components![0].components!.at(-1)!.content!];
  assert.equal(edits.length, 1); assert.match(text, /^\*\*.+\*\* \[Post\]\(</); assert.deepEqual(edits[0].allowedMentions!.parse, []);
  assert.equal(comment === '-# 💬 Top comment · **Lin** · 2 likes\n> Well said', shown);
});
