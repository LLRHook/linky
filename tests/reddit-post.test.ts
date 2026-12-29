import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ComponentType, MessageFlags, PermissionFlagsBits, PermissionsBitField, type APIEmbed,
  type APIMessageTopLevelComponent, type ChatInputCommandInteraction, type Client, type Message, type MessageCreateOptions } from 'discord.js';
import { execute } from '../src/commands/fix';
import type { Config } from '../src/config';
import type { RewritePlatform } from '../src/services/LinkConfiguration';
import { createArticleLookup, type ArticleLookup, type ArticlePreview } from '../src/services/ArticlePreview';
import { inspectPreviews, type ExpectedPreview, type PublishedPreview } from '../src/services/PreviewRecovery';
import { createRedditTitleLookup, parseRedditCard, redditBlock, redditPanelComponents, redditText, REDDIT_ACCENT,
  type RedditTitleLookup } from '../src/services/RedditPost';
import { publishPostBlock } from '../src/services/PostBlock';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { botMessage, commandInteraction, createForbidden, repostSource, sendableChannel, TEST_CHANNEL_ID, TEST_USER_ID,
  type InteractionEvent } from './support/discord';

const PATH = '/r/CreditCards/comments/1yt3uix/amex_ceo_called_waffle_house_monkey_house_said/';
const SOURCE = `https://www.reddit.com${PATH}`, FIXED = `https://vxreddit.com${PATH}?legacy`;
const ARTICLE = 'https://www.dailymail.com/news/article-16392995/Amex-CEO-called-Waffle-House-monkey-house-said-Jews-cheap-referred-Indian-people-dot-heads-race-discrimination-lawsuit-alleges.html?ns_mchannel=rss&ns_campaign=1490&ito=social-twitter_mailonline';
const TITLE = "Amex CEO called Waffle House 'monkey house', said 'all Jews are cheap' and referred to Indian people as 'dot heads', race discrimination lawsuit alleges";
/** The card Discord stored for the reported post on 2026-12-26: shortened title, and a link whose target is cut off. */
const CARD: APIEmbed = {
  type: 'link' as APIEmbed['type'], url: FIXED, title: "Amex CEO called Waffle House 'monkey house', said 'all Jews are che...",
  description: `[${ARTICLE.replaceAll('_', '\\_')}](https://www.dailymail.com/news/article-16392995/Amex-CEO-called-Waffle-House-monkey-house-said-Jews...`,
  color: 16729344, author: { name: 'u/witness555 on r/CreditCards - ⬆️ 514 | 💬 118', url: 'https://www.reddit.com/comments/1yt3uix' },
  provider: { name: 'vxReddit', url: 'https://github.com/dylanpdx/vxReddit' },
};
const HEADING = `**u/witness555** in r/CreditCards [Post](<${SOURCE}>)\n### ${TITLE.replaceAll('-', '\\-')}`;
const BODY = `[dailymail.com](<${ARTICLE}>)`, STATS = '-# 514 upvotes · 118 comments';

const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());

type Component = { type: number; content?: string; items?: { media: { url: string } }[]; components?: Component[]; accent_color?: number; accessory?: { media?: { url: string } } };
const texts = (components: readonly unknown[]): string[] => (components as Component[]).flatMap(component =>
  component.type === ComponentType.TextDisplay ? [component.content!] : component.components ? texts(component.components) : []);
const shown = (card: APIEmbed | null) => ({ embeds: card ? [{ toJSON: () => card }] : [], fetch: forbidden.forbid('The shown card is read once') });
const fullTitle: RedditTitleLookup = async () => TITLE;

test('the reported card becomes a block with its full title and a working article link', async () => {
  const asked: string[][] = [];
  const block = await redditBlock(shown(CARD), SOURCE, 'Look', async (...args) => { asked.push(args); return TITLE; });
  assert.deepEqual(asked, [['r/CreditCards', '1yt3uix']]);
  assert.deepEqual(texts(block!), ['Look', `${HEADING}\n${BODY}`, STATS]);
  assert.equal((block![1] as Component).accent_color, REDDIT_ACCENT);
});

const PHOTO = 'https://i.dailymail.com/1s/2026/12/24/15/photo.jpg', PAGE = ARTICLE.split('?')[0];
const NEWS: ArticlePreview = { source: ARTICLE, url: PAGE, title: 'Amex CEO accused of making racist remarks', publisher: 'Daily Mail',
  description: 'The *chief executive* is accused by @everyone.', image: PHOTO };
const QUOTE = `> **Daily Mail** [Article](<${PAGE}>)\n> **Amex CEO accused of making racist remarks**\n> The \\*chief executive\\* is accused by @\u200beveryone.`;
const news = (change: Partial<ArticlePreview> = {}): ArticleLookup => async () => ({ ...NEWS, ...change });
const pictures = (block: readonly unknown[] | null) => (block as Component[]).flatMap(part => part.components ?? [])
  .flatMap(part => part.type === ComponentType.MediaGallery ? part.items!.map(item => item.media.url) : []);

test('a link post shows the linked article with its picture instead of the bare address', async () => {
  const asked: string[] = [];
  const block = await redditBlock(shown(CARD), SOURCE, 'Look', fullTitle, async url => { asked.push(url); return NEWS; });
  assert.deepEqual(asked, [ARTICLE]);
  assert.deepEqual(texts(block!), ['Look', HEADING, QUOTE, STATS]);
  assert.deepEqual(pictures(block), [PHOTO]);
  assert.deepEqual((block![1] as Component).components!.map(part => part.type),
    [ComponentType.TextDisplay, ComponentType.TextDisplay, ComponentType.MediaGallery, ComponentType.TextDisplay]);
});

test('the poster\'s own words stay, a repeated headline shows once, and Reddit\'s thumbnail yields only to a real picture', async () => {
  const thumbnail = { url: 'https://external-preview.redd.it/x.jpeg' };
  const card = { ...CARD, title: 'A short title', description: `${ARTICLE}\n\nMy take\n\nMore`, thumbnail };
  const block = await redditBlock(shown(card), SOURCE, '', undefined, news({ title: 'A Short Title!', description: undefined }));
  assert.deepEqual(texts(block!), [`**u/witness555** in r/CreditCards [Post](<${SOURCE}>)\n### A short title\nMy take\n\nMore`, `> **Daily Mail** [Article](<${PAGE}>)`, STATS]);
  assert.doesNotMatch(JSON.stringify(block), /external-preview/);
  const plain = await redditBlock(shown(card), SOURCE, '', undefined, news({ image: undefined }));
  assert.match(JSON.stringify(plain), /external-preview/);
  assert.deepEqual(pictures(plain), []);
});

test('an unreadable page, a guessed title or a page with its own layout keeps the address', async () => {
  const special = { titleFromUrl: true, pdf: {}, pixiv: {}, truthSocial: {}, mastodon: {}, leetify: {}, linkedIn: {} };
  for (const lookup of [undefined, async () => null, async () => { throw new Error('offline'); },
    ...Object.entries(special).map(([name, value]) => news({ [name]: value } as Partial<ArticlePreview>))] as (ArticleLookup | undefined)[]) {
    assert.deepEqual(texts((await redditBlock(shown(CARD), SOURCE, '', fullTitle, lookup))!), [`${HEADING}\n${BODY}`, STATS]);
  }
});

test('only a post that starts with a bare address is looked up', async () => {
  for (const description of ['My cat', `See ${ARTICLE}`, `[this guide](${ARTICLE})`, `${ARTICLE} is wrong`])
    assert(await redditBlock(shown({ ...CARD, title: 'A short title', description }), SOURCE, '', undefined, forbidden.forbid(`No lookup for ${description}`)));
});

test('a publisher whose page head passes the size limit still gives its headline and picture', async () => {
  const head = `<meta property="og:type" content="article"><meta property="og:title" content="A story"><meta property="og:image" content="${PHOTO}">`;
  const lookup = createArticleLookup({ resolve4: async () => ['93.184.216.34'],
    connect: async () => new Response(`<html><head>${head}<style>${'x'.repeat(700 * 1024)}</style></head><body></body></html>`, { headers: { 'content-type': 'text/html' } }) });
  const block = await redditBlock(shown(CARD), SOURCE, '', fullTitle, lookup);
  assert.match(texts(block!)[1], /\*\*A story\*\*/);
  assert.deepEqual(pictures(block), [PHOTO]);
});

test('a missing or different full title keeps the shortened one; a whole title is not looked up', async () => {
  for (const lookup of [undefined, async () => null, async () => 'Another post'] as (RedditTitleLookup | undefined)[]) {
    const block = await redditBlock(shown(CARD), SOURCE, '', lookup);
    assert.match(texts(block!)[0], /said 'all Jews are che\.\.\.\n/);
  }
  const whole = await redditBlock(shown({ ...CARD, title: 'A short title' }), SOURCE, '', forbidden.forbid('A whole title needs no lookup'));
  assert.match(texts(whole!)[0], /\n### A short title\n/);
});

test('a card Discord attached after the message was sent is read once more', async () => {
  const late = { embeds: [], fetch: async () => shown(CARD) };
  assert.equal(texts((await redditBlock(late, SOURCE, '', fullTitle))!)[0], `${HEADING}\n${BODY}`);
});

test('only the requested text or link post is redrawn; pictures, videos and unknown cards stay native', () => {
  const thumbnail = { url: 'https://external-preview.redd.it/x.jpeg?auto=webp&s=1' };
  assert.equal(parseRedditCard({ ...CARD, description: `${ARTICLE}\n\nMy take`, thumbnail }, SOURCE)?.thumbnail, thumbnail.url);
  for (const [name, card] of Object.entries<APIEmbed>({
    'another post': { ...CARD, url: 'https://vxreddit.com/r/CreditCards/comments/other1/' },
    'another site': { ...CARD, url: 'https://example.com/r/CreditCards/comments/1yt3uix/' },
    'a picture': { ...CARD, image: { url: 'https://i.redd.it/a.jpeg' } },
    'a picture shown as a thumbnail': { ...CARD, description: ARTICLE, thumbnail: { url: 'https://i.redd.it/a.jpeg' } },
    'a thumbnail without a link post': { ...CARD, description: 'My cat', thumbnail },
    'a video': { ...CARD, video: { url: 'https://vxreddit.com/redditvideo.mp4' } },
    'an unknown layout': { ...CARD, author: { name: 'vxReddit' } },
    'no title': { ...CARD, title: '' },
  })) assert.equal(parseRedditCard(card, SOURCE), null, name);
});

test('a post without body text, a deleted author, one vote and a comment card read correctly', () => {
  const post = (card: Partial<APIEmbed>) => texts(redditPanelComponents(parseRedditCard({ ...CARD, ...card }, SOURCE)!, '')!);
  assert.deepEqual(post({ title: 'vxReddit', description: 'What is your *favourite* card?', author: { name: 'u/[deleted] on r/ask_reddit - ⬆️ 1 | 💬 1' } }),
    [`**u/\\[deleted\\]** in r/ask\\_reddit [Post](<${SOURCE}>)\n### What is your \\*favourite\\* card?`, '-# 1 upvote · 1 comment']);
  assert.deepEqual(post({ title: 'RE: A post', description: 'Agreed', author: { name: 'u/a on u/b - ⬆️ 12345' } }),
    [`**u/a** in u/b [Post](<${SOURCE}>)\n### RE: A post\nAgreed`, '-# 12.3K upvotes']);
});

test('a link post shows its thumbnail beside the text, and text over the limit keeps the native card', () => {
  const thumbnail = { url: 'https://external-preview.redd.it/x.jpeg' };
  const post = parseRedditCard({ ...CARD, description: `${ARTICLE}\n\nMy take`, thumbnail }, SOURCE)!;
  const [container] = redditPanelComponents(post, '')! as Component[];
  assert.equal(container.components![0].accessory!.media!.url, thumbnail.url);
  assert.match(container.components![0].components![0].content!, /\n\[dailymail\.com\]\(<[^>]+>\)\n\nMy take$/);
  assert.equal(redditPanelComponents(post, 'x'.repeat(3_900)), null);
});

test('Reddit Markdown stays readable and cannot format, mention or link by accident', () => {
  for (const [raw, expected] of [
    ['**[Bold](https://a.com/x_(y))** and *it*, 2*3 = 6', '[Bold](<https://a.com/x_(y)>) and it, 2\\*3 = 6'],
    ['See https://www.a.com/b. [c](https://d.com) - e', 'See [a.com](<https://www.a.com/b>). [c](<https://d.com/>) \\- e'],
    ['>quote\n\n* one\n- two\n&#x200B;\n# Head', '> quote\n\n• one\n• two\n\nHead'],
    ['It was >!the [butler](https://a.com)!< then', 'It was ||the [butler](<https://a.com/>)|| then'],
    ['It was >!the but...', 'It was ||the but...||'],
    ['read [this guide](https://a.com/very/lo...', 'read this guide'],
    ['read https://a.com/very/lo...', 'read a.com…'],
    ['snake\\_case <@123> || `x`', 'snake\\_case \\<@123\\> \\|\\| \\`x\\`'],
    ['[x](javascript:alert) https://u:p@evil.com/', '\\[x\\]\\(javascript:alert\\) `https://u:p@\u200bevil.com/`'],
  ]) assert.equal(redditText(raw), expected, raw);
});

test('the title lookup sends only the community and id to Reddit, and fails closed', async () => {
  const calls: [string, RequestInit][] = [];
  const lookup = (body: unknown, status = 200) => createRedditTitleLookup((async (url: string, init: RequestInit) => {
    calls.push([url, init]); return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch);
  assert.equal(await lookup({ title: ` ${TITLE}\n` })('r/CreditCards', '1yt3uix'), TITLE);
  assert.equal(calls[0][0], 'https://www.reddit.com/oembed?url=https%3A%2F%2Fwww.reddit.com%2Fr%2FCreditCards%2Fcomments%2F1yt3uix%2F');
  assert.equal(calls[0][1].redirect, 'error'); assert.equal(calls[0][1].credentials, 'omit');
  await lookup({ title: 'x' })('u/someone', 'abc');
  assert.match(calls[1][0], /%2Fuser%2Fsomeone%2Fcomments%2Fabc%2F$/);
  for (const [body, status] of [['no', 404], ['not json', 200], [{ title: 7 }, 200], [{}, 200], [{ title: 'x'.repeat(601) }, 200], ['x'.repeat(40_000), 200]] as const) {
    assert.equal(await lookup(body, status)('r/a', 'abc'), null);
  }
  const sent = calls.length;
  for (const [community, id] of [['r/a/../b', 'abc'], ['a', 'abc'], ['r/a', 'a/b']]) assert.equal(await lookup({ title: 'x' })(community, id), null);
  assert.equal(calls.length, sent, 'an unexpected community or id is never sent');
});

type Loaded = { proxy_url?: string; loading_state?: number; content_type?: string };
async function published({ loaded = {} as Loaded, served = 200, refuse = [] as unknown[], block = undefined as APIMessageTopLevelComponent[] | undefined } = {}) {
  const sent: APIMessageTopLevelComponent[][] = [], probed: string[] = [];
  const client = { user: { id: '1491240385031311470' }, on() {}, off() {} } as unknown as Client;
  const outcome = await publishPostBlock(block ?? (await redditBlock(shown(CARD), SOURCE, '', fullTitle, news()))!, async part => {
    sent.push(part);
    const error = refuse[sent.length - 1];
    if (error) throw error;
    const live = part.map(item => JSON.parse(JSON.stringify(item), (key, value) => key === 'media' ? { ...value, ...loaded } : value) as object);
    const message = botMessage({ components: live.map(item => ({ toJSON: () => item })) });
    return message as unknown as Message;
  }, { client, channelId: TEST_CHANNEL_ID, probeMedia: (async (url: string) => {
    probed.push(url); return new Response(null, { status: served, headers: { 'content-type': 'image/jpeg' } });
  }) as unknown as typeof fetch }).then(() => 'published', (error: Error) => error.message);
  return { outcome, shown: sent.map(part => pictures(part).length), texts: sent.map(part => texts(part)), probed };
}

test('a picture Discord can show stays; one it cannot load or refuses is taken out and the article stays', async () => {
  const proxy_url = 'https://images-ext-1.discordapp.net/external/x/photo.jpg';
  assert.deepEqual((await published({ loaded: { proxy_url, loading_state: 2, content_type: 'image/jpeg' } })).shown, [1]);
  const served = await published({ loaded: { proxy_url, loading_state: 1 } });
  assert.deepEqual([served.shown, served.probed], [[1], [proxy_url]]);
  const failed = await published({ loaded: { proxy_url, loading_state: 3 } });
  assert.deepEqual(failed.shown, [1, 0]);
  assert.deepEqual(failed.texts[1], [HEADING, QUOTE, STATS]);
  const refused = await published({ refuse: [Object.assign(new Error('Invalid Form Body'), { status: 400 })] });
  assert.deepEqual([refused.outcome, refused.shown], ['published', [1, 0]]);
});

test('an unclear failure sends nothing more, a failed tidy-up is ignored, and a block without a picture is not checked', async () => {
  const unclear = await published({ refuse: [new Error('socket closed')] });
  assert.deepEqual([unclear.outcome, unclear.shown], ['socket closed', [1]]);
  const removed = await published({ loaded: { loading_state: 3 }, refuse: [undefined, new Error('Unknown Message')] });
  assert.deepEqual([removed.outcome, removed.shown], ['published', [1, 0]]);
  const plain = await published({ block: (await redditBlock(shown(CARD), SOURCE, '', fullTitle))! });
  assert.deepEqual([plain.shown, plain.probed], [[0], []]);
});

type Edit = { flags?: number; content?: string | null; embeds?: unknown[]; components?: unknown[] };
const verifyPreview = async (message: PublishedPreview, expected: readonly ExpectedPreview[]) =>
  inspectPreviews(message.embeds.map(embed => embed.toJSON()), expected);

async function automatic({ content = `Look ${SOURCE}`, card = CARD, mode = 'replace' as 'replace' | 'reply', refuse = undefined as unknown,
  platforms = ['reddit'] as RewritePlatform[], lookupArticle = undefined as ArticleLookup | undefined } = {}) {
  const events: string[] = [], sends: MessageCreateOptions[] = [], edits: Edit[] = [], logs: unknown[][] = [];
  const replacement = botMessage({ embeds: [{ toJSON: () => card }],
    edit: async (payload: Edit) => {
      edits.push(payload); events.push(payload.flags ? 'block' : 'controls');
      if (payload.flags && refuse) throw refuse;
      return replacement;
    },
    delete: async () => { events.push('delete repost'); } });
  const source = repostSource({ content, client: { user: { id: '1491240385031311470' } }, guild: { members: { me: { id: '1491240385031311470' } }, premiumTier: 0 },
    channel: sendableChannel({ send: async (payload: MessageCreateOptions) => { sends.push(payload); events.push('send'); return replacement; } }),
    delete: async () => { events.push('delete original'); } });
  const log = (...args: unknown[]) => { logs.push(args); };
  await createLinkRepostHandler([TEST_CHANNEL_ID], { info: log, warn: log, error: log }, undefined, {
    platforms, lookupArticle, lookupRedditTitle: fullTitle, rememberRepost: async () => true, verifyPreview, serverPreferences: () => ({ mode }),
  })(source as unknown as Message);
  return { events, sends, edits, logs };
}

for (const mode of ['replace', 'reply'] as const) test(`an automatic ${mode} checks the native card, then redraws a text post with the credit beside Remove`, async () => {
  const f = await automatic({ mode });
  assert.deepEqual(f.events, ['send', ...(mode === 'replace' ? ['delete original'] : []), 'block']);
  assert.match(String(f.sends[0].content), /vxreddit\.com/);
  const [edit] = f.edits;
  assert.equal(edit.flags, MessageFlags.IsComponentsV2); assert.equal(edit.content, null); assert.deepEqual(edit.embeds, []);
  assert.deepEqual(texts(edit.components!), ['Look', `${HEADING}\n${BODY}`, STATS]);
  assert.match(JSON.stringify(edit), /"label":"Remove"[^}]*\},\{[^}]*"label":"Shared by sharer"/);
  assert.doesNotMatch(JSON.stringify(edit), /vxreddit/);
});

test('the article appears only while articles are on', async () => {
  const lookupArticle = news({ image: undefined });
  assert.deepEqual(texts((await automatic({ lookupArticle, platforms: ['reddit', 'articles'] })).edits[0].components!), ['Look', HEADING, QUOTE, STATS]);
  const off = await automatic({ lookupArticle: forbidden.forbid('Articles are off') });
  assert.deepEqual(texts(off.edits[0].components!), ['Look', `${HEADING}\n${BODY}`, STATS]);
});

test('media posts and messages with a second link keep the native card and its controls', async () => {
  for (const options of [{ card: { ...CARD, image: { url: 'https://i.redd.it/a.jpeg' } } }, { content: `${SOURCE} https://example.com/` }]) {
    const f = await automatic(options);
    assert.deepEqual(f.events, ['send', 'delete original', 'controls']);
    assert.match(JSON.stringify(f.edits[0]), /linky:remove/);
    assert.match(JSON.stringify(f.edits[0]), /"label":"Remove"[^}]*\},\{[^}]*"label":"Shared by sharer"/, 'credited in the same place as a block');
  }
});

test('a refused redraw keeps the native card with Remove; an unclear failure sends nothing more', async () => {
  const refused = await automatic({ refuse: Object.assign(new Error('Invalid Form Body'), { status: 400 }) });
  assert.deepEqual(refused.events, ['send', 'delete original', 'block', 'controls']);
  assert.match(JSON.stringify(refused.edits[1]), /linky:remove/);
  const unclear = await automatic({ refuse: new Error('socket closed') });
  assert.deepEqual(unclear.events, ['send', 'delete original', 'block']);
  assert(unclear.logs.some(entry => /no further deletion/.test(String(entry[1]))));
});

const config: Config = { discordToken: '', channelIds: [], serverIds: [], rewritePlatforms: ['reddit'], translateTweets: false, settingsPath: 'unused' };
for (const kind of ['text', 'article', 'picture', 'refused'] as const) test(`/fix of a Reddit ${kind} post ends with the right card`, async () => {
  const events: InteractionEvent<Edit>[] = [];
  const card = kind === 'picture' ? { ...CARD, image: { url: 'https://i.redd.it/a.jpeg' } } : CARD;
  const response = botMessage({ channelId: 'channel', components: [] as APIMessageTopLevelComponent[], embeds: [{ toJSON: () => card }] });
  await execute(commandInteraction(events, {
    isChatInputCommand: () => true, guildId: 'guild', channelId: 'channel', user: { id: TEST_USER_ID }, client: { user: { id: response.author.id } },
    channel: { isThread: () => false }, appPermissions: new PermissionsBitField(PermissionFlagsBits.AttachFiles),
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.SendMessages), attachmentSizeLimit: 10 * 1024 * 1024,
    options: { getString: () => SOURCE }, fetchReply: async () => response,
    editReply: async (payload: Edit) => {
      events.push({ name: 'edit', payload });
      if (payload.flags && kind === 'refused') throw Object.assign(new Error('Invalid Form Body'), { status: 400 });
      return response;
    },
  }) as unknown as ChatInputCommandInteraction, kind === 'article' ? { ...config, rewritePlatforms: ['reddit', 'articles'] } : config,
  { lookupRedditTitle: fullTitle, verifyPreview, lookupArticle: kind === 'article' ? news({ image: undefined }) : forbidden.forbid('Articles are off') });
  const edits = events.filter(event => event.name === 'edit').map(event => event.payload!);
  assert.equal(edits[0].content, FIXED);
  assert.equal(edits.length, kind === 'picture' ? 1 : 2);
  if (kind === 'picture') return;
  assert.equal(edits[1].flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(texts(edits[1].components!), kind === 'article' ? [HEADING, QUOTE, STATS] : [`${HEADING}\n${BODY}`, STATS]);
  assert.match(JSON.stringify(edits[1]), /linky:remove-manual/);
});
