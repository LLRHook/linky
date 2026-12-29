import assert from 'node:assert/strict';
import test from 'node:test';
import { ComponentType, MessageFlags, type APIEmbed, type Message, type MessageCreateOptions, type MessageEditOptions } from 'discord.js';
import { formatArticlePreview, type ArticlePreview } from '../src/services/ArticlePreview';
import { formatMastodonPost } from '../src/services/Mastodon';
import { formatPixivPost } from '../src/services/Pixiv';
import { cardBlocks } from '../src/services/PostBlock';
import { findReplyContext } from '../src/services/ReplyContext';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { formatTruthSocialPost } from '../src/services/TruthSocial';
import { formatYouTubeCommunityPost } from '../src/services/YouTubeCommunity';
import { photo, source as PIXIV } from './fixtures/pixiv';
import { botMessage, loadedComponents, repostSource, sendableChannel, TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID, TEST_USER_ID } from './support/discord';

const ARTICLE = 'https://publisher.example.com/news/story', PICTURE = 'https://images.example.com/hero.jpg';
const article = (source = ARTICLE, more: Partial<ArticlePreview> = {}): ArticlePreview => ({ source, url: source, title: 'A *public* article',
  publisher: 'Example @here', description: 'An excerpt.', image: PICTURE, publishedAt: '2026-11-10T12:00:00Z', ...more });

interface Part { type: number; content?: string; accessory?: { media: { url: string } }; components?: Part[]; items?: { media: { url: string } }[]; accent_color?: number }
/** Each container as its texts and picture addresses, in order. */
const read = (components: unknown): (string | string[])[][] => (components as Part[]).filter(part => part.type === ComponentType.Container)
  .map(part => part.components!.map(item => item.type === ComponentType.MediaGallery ? item.items!.map(shown => shown.media.url)
    : item.type === ComponentType.Section ? item.components![0].content! : item.content!));
const only = (cards: APIEmbed[]) => { const block = cardBlocks(cards, ''); assert(block); const [first, ...rest] = read(block); assert.equal(rest.length, 0); return first; };

test('an article opens with its publisher and link, then headline, text, picture, site and date', () => {
  assert.deepEqual(only(formatArticlePreview(article())), [
    `**Example @\u200bhere** [Article](<${ARTICLE}>)\n### A \\*public\\* article\nAn excerpt.`, [PICTURE],
    '-# publisher.example.com · <t:1794312000:d>']);
});

test('a guessed title, a borrowed headline and a document keep saying where the title came from', () => {
  assert.equal(only(formatArticlePreview(article(ARTICLE, { titleFromUrl: true, image: undefined, publishedAt: undefined }))).at(-1),
    '-# publisher.example.com · Title from URL');
  const pdf = only(formatArticlePreview(article(ARTICLE, { image: undefined, publishedAt: undefined,
    pdf: { titleSource: 'file name', pages: 2 } as ArticlePreview['pdf'] })));
  assert.deepEqual(pdf, [`**publisher.example.com** [PDF](<${ARTICLE}>)\n### A \\*public\\* article\n2 pages`, '-# publisher.example.com · Title from file name']);
});

test('social posts share the X author line: name, handle and Post, without a title that only names the site', () => {
  const truth = 'https://truthsocial.com/@test/123456789';
  const post = { url: truth, author: { name: 'A *Name*', handle: 'test' }, text: 'Hello', video: false, mediaCount: 0, via: 'page' as const };
  assert.deepEqual(only(formatTruthSocialPost(post)), [`**A \\*Name\\*** @\u200btest [Post](<${truth}>)\nHello`, '-# Truth Social']);
  assert.match(String(only(formatTruthSocialPost({ ...post, repostedBy: 'Someone' }))[0]), /\n### ReTruthed by Someone\nHello$/, 'a title with information stays');

  const toot = 'https://mastodon.social/@ada/116081447576381423';
  assert.deepEqual(only(formatMastodonPost({ url: toot, author: { name: 'Ada', handle: 'ada' }, text: 'Hi', imageCount: 0,
    counts: { replies: 1, reposts: 2, likes: 3 } } as Parameters<typeof formatMastodonPost>[0])),
  [`**Ada** @\u200bada@\u200bmastodon.social [Post](<${toot}>)\nHi`, '-# Mastodon · mastodon.social · 1 replies · 2 boosts · 3 favourites']);

  const url = 'https://www.youtube.com/post/Ugkxvw3nKUJFYnzgAx5YBGKZ5wuaHdkelGlO', images = ['https://yt3.ggpht.com/a=s1080', 'https://yt3.ggpht.com/b=s500'];
  assert.deepEqual(only(formatYouTubeCommunityPost({ id: 'Ugkxvw3nKUJFYnzgAx5YBGKZ5wuaHdkelGlO', url, text: 'News', images,
    author: { name: 'Channel', url: 'https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ' } })), [`**Channel** [Post](<${url}>)\nNews`, images]);
});

test('an avatar Discord cannot load leaves the text on its own', () => {
  const [card] = formatArticlePreview(article());
  const first = (icon_url: string) => (cardBlocks([{ ...card, author: { ...card.author!, icon_url } }], '') as Part[])[0].components![0];
  assert.equal(first('https://static-assets-1.truthsocial.com/b.jpg').type, ComponentType.TextDisplay);
  assert.equal(first('https://media.licdn.com/a.jpg').accessory?.media.url, 'https://media.licdn.com/a.jpg');
});

test('a gallery is one block with every picture in order', () => {
  const block = only(formatPixivPost({ url: PIXIV, artist: 'Artist', title: 'Work', caption: '', images: [photo(0), photo(1)], available: 5, ai: false } as Parameters<typeof formatPixivPost>[0]));
  assert.deepEqual(block, [`**Artist** [Post](<${PIXIV}>)\n### Work`, [photo(0), photo(1)], '-# Pixiv · Showing 2/5 images']);
});

test('a block that is incomplete or does not fit leaves the card alone', () => {
  const [card] = formatArticlePreview(article());
  assert.equal(cardBlocks([], ''), null);
  assert.equal(cardBlocks([{ ...card, url: undefined }], ''), null);
  assert.equal(cardBlocks([{ ...card, author: undefined }], ''), null);
  assert.equal(cardBlocks([{ ...card, url: 'https://example.com/a>b' }], ''), null);
  const size = (read(cardBlocks([card], '')!)[0].filter(part => typeof part === 'string') as string[]).join('').length;
  assert(cardBlocks([card], 'x'.repeat(4000 - size)));
  assert.equal(cardBlocks([card], 'x'.repeat(4001 - size)), null);
  assert.equal(cardBlocks(Array.from({ length: 11 }, () => ({ ...card })), ''), null, 'a gallery holds ten pictures');
});

type Edit = Omit<MessageEditOptions, 'components'> & { components: Part[] };
async function automatic({ content = `Look ${ARTICLE}`, lookup = async (source: string) => article(source), mode = 'replace', load = loadedComponents, refuse }: {
  content?: string; lookup?: (source: string) => Promise<ArticlePreview>; mode?: 'replace' | 'reply'; load?: typeof loadedComponents; refuse?: Error } = {}) {
  const events: string[] = [], sends: MessageCreateOptions[] = [], edits: Edit[] = [];
  const replacement = botMessage({ delete: async () => { events.push('delete repost'); },
    edit: async (payload: Edit) => {
      edits.push(payload); events.push(payload.flags ? 'block' : 'controls');
      if (payload.flags && refuse) throw refuse;
      return { ...replacement, components: load(payload.components) };
    } });
  const source = repostSource({ content, client: { user: { id: TEST_BOT_ID }, on() {}, off() {} },
    channel: sendableChannel({ send: async (payload: MessageCreateOptions) => {
      sends.push(payload); events.push('send');
      replacement.embeds = (payload.embeds ?? []).map(card => ({ toJSON: () => card as APIEmbed }));
      return replacement;
    } }), delete: async () => { events.push('delete original'); } });
  await createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error() {} }, undefined, { platforms: ['articles'],
    lookupArticle: lookup, rememberRepost: async () => true, serverPreferences: () => ({ mode }) })(source as unknown as Message);
  return { events, sends, edits };
}

for (const mode of ['replace', 'reply'] as const) test(`an automatic ${mode} confirms the card, then shows it as a block with the credit beside Remove`, async () => {
  const f = await automatic({ mode });
  assert.deepEqual(f.events, ['send', ...(mode === 'replace' ? ['delete original'] : []), 'block']);
  const [edit] = f.edits;
  assert.equal(edit.flags, MessageFlags.IsComponentsV2); assert.equal(edit.content, null); assert.deepEqual(edit.embeds, []);
  assert.equal(edit.components[0].content, 'Look');
  assert.match(String(read(edit.components)[0][0]), /^\*\*Example @\u200bhere\*\* \[Article\]/);
  assert.match(JSON.stringify(edit.components), /"label":"Remove"[^}]*\},\{[^}]*"label":"Shared by sharer"/);
  assert.equal(edit.files, undefined, 'nothing was uploaded, so nothing is sent again');
});

test('several links make one block each; the addresses stay only among the sharer\'s own words', async () => {
  const other = `${ARTICLE}-2`;
  const bare = await automatic({ content: `${ARTICLE}\n${other}` });
  assert.deepEqual(bare.edits[0].components.slice(0, 2).map(part => part.type), [ComponentType.Container, ComponentType.Container]);
  const words = await automatic({ content: `${ARTICLE} is better than ${other}` });
  assert.equal(words.edits[0].components[0].content, `<${ARTICLE}> is better than <${other}>`);
  assert.equal(read(words.edits[0].components).length, 2);
});

test('a picture Discord cannot load is taken out of the block', async () => {
  const f = await automatic({ load: components => loadedComponents(components).map(part => ({ toJSON: () =>
    JSON.parse(JSON.stringify(part.toJSON()).replaceAll('"loading_state":2', '"loading_state":3')) })) });
  assert.deepEqual(f.events, ['send', 'delete original', 'block', 'block']);
  assert.deepEqual(read(f.edits[0].components)[0][1], [PICTURE]);
  assert.deepEqual(read(f.edits[1].components)[0].map(part => typeof part), ['string', 'string']);
});

test('a refused block keeps the card and adds its buttons', async () => {
  const f = await automatic({ refuse: Object.assign(new Error('Invalid Form Body'), { status: 400 }) });
  assert.deepEqual(f.events, ['send', 'delete original', 'block', 'block', 'controls']);
  assert.match(JSON.stringify(f.edits.at(-1)), /linky:remove/);
});

test('an uploaded picture goes up again with the block, with the avatar beside the text as on an X post', async () => {
  const url = 'https://truthsocial.com/@test/123456789', image = 'https://static-assets-1.truthsocial.com/a.jpg', avatar = 'https://static-assets-1.truthsocial.com/b.jpg';
  const f = await automatic({ content: url, lookup: async source => ({ source, url, title: 'Truth Social post', publisher: 'Truth Social',
    truthSocial: { url, author: { name: 'Name', handle: 'test', avatar }, text: 'Hello', image, video: false, mediaCount: 1, via: 'page',
      files: [{ name: 'truth-1.jpg', url: image, data: new Uint8Array([1]) }, { name: 'truth-1-avatar.jpg', url: avatar, data: new Uint8Array([2]) }] } }) });
  assert.deepEqual(f.events, ['send', 'delete original', 'block']);
  const names = (files: unknown) => (files as { name: string }[]).map(file => file.name);
  assert.deepEqual(names(f.sends[0].files), ['truth-1.jpg', 'truth-1-avatar.jpg']);
  assert.deepEqual(names(f.edits[0].files), ['truth-1.jpg', 'truth-1-avatar.jpg']);
  assert.deepEqual(f.edits[0].attachments, []);
  assert.deepEqual(read(f.edits[0].components)[0][1], ['attachment://truth-1.jpg']);
  assert.equal(f.edits[0].components[0].components![0].accessory?.media.url, 'attachment://truth-1-avatar.jpg');
});

test('a reply to a card block quotes the post, not its title line or footer', async () => {
  const parent = { ...botMessage({ id: '223456789012345678' }), guildId: TEST_GUILD_ID, webhookId: null, components: loadedComponents(cardBlocks(formatArticlePreview(article()), '')!),
    flags: { has: (flag: number) => flag === MessageFlags.IsComponentsV2 } };
  const source = repostSource({ channel: {}, client: { user: { id: TEST_BOT_ID } }, reference: { messageId: parent.id }, fetchReference: async () => parent });
  const context = await findReplyContext(source as unknown as Message, id => ({ guildId: TEST_GUILD_ID, channelId: TEST_CHANNEL_ID, sourceId: '1', replacementId: id, authorId: TEST_USER_ID, mode: 'replace' }));
  assert.equal(context?.excerpt, 'A \\*public\\* article An excerpt.');
});
