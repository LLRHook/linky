import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ComponentType, MessageFlags, PermissionFlagsBits, PermissionsBitField, type APIEmbed,
  type APIMessageTopLevelComponent, type ChatInputCommandInteraction, type Message, type MessageCreateOptions } from 'discord.js';
import { execute } from '../src/commands/fix';
import type { Config } from '../src/config';
import { inspectPreviews, type ExpectedPreview, type PublishedPreview } from '../src/services/PreviewRecovery';
import { createRedditTitleLookup, parseRedditCard, redditBlock, redditPanelComponents, redditText, REDDIT_ACCENT,
  type RedditTitleLookup } from '../src/services/RedditPost';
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
const HEADING = `**u/witness555** in r/CreditCards\n### ${TITLE.replaceAll('-', '\\-')}`;
const BODY = `[dailymail.com](<${ARTICLE}>)`, STATS = '-# 514 upvotes · 118 comments';

const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());

type Component = { type: number; content?: string; components?: Component[]; accent_color?: number; accessory?: { media?: { url: string } } };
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
    ['**u/\\[deleted\\]** in r/ask\\_reddit\n### What is your \\*favourite\\* card?', '-# 1 upvote · 1 comment']);
  assert.deepEqual(post({ title: 'RE: A post', description: 'Agreed', author: { name: 'u/a on u/b - ⬆️ 12345' } }),
    ['**u/a** in u/b\n### RE: A post\nAgreed', '-# 12.3K upvotes']);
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

type Edit = { flags?: number; content?: string | null; embeds?: unknown[]; components?: unknown[] };
const verifyPreview = async (message: PublishedPreview, expected: readonly ExpectedPreview[]) =>
  inspectPreviews(message.embeds.map(embed => embed.toJSON()), expected);

async function automatic({ content = `Look ${SOURCE}`, card = CARD, mode = 'replace' as 'replace' | 'reply', refuse = undefined as unknown } = {}) {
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
    platforms: ['reddit'], lookupRedditTitle: fullTitle, rememberRepost: async () => true, verifyPreview, serverPreferences: () => ({ mode }),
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

test('media posts and messages with a second link keep the native card and its controls', async () => {
  for (const options of [{ card: { ...CARD, image: { url: 'https://i.redd.it/a.jpeg' } } }, { content: `${SOURCE} https://example.com/` }]) {
    const f = await automatic(options);
    assert.deepEqual(f.events, ['send', 'delete original', 'controls']);
    assert.match(JSON.stringify(f.edits[0]), /linky:remove/);
    assert.doesNotMatch(JSON.stringify(f.edits[0]), /linky:shared-by/, 'the credit line above already names the sharer');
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
for (const kind of ['text', 'picture', 'refused'] as const) test(`/fix of a Reddit ${kind} post ends with the right card`, async () => {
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
  }) as unknown as ChatInputCommandInteraction, config, { lookupRedditTitle: fullTitle, verifyPreview });
  const edits = events.filter(event => event.name === 'edit').map(event => event.payload!);
  assert.equal(edits[0].content, FIXED);
  assert.equal(edits.length, kind === 'picture' ? 1 : 2);
  if (kind === 'picture') return;
  assert.equal(edits[1].flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(texts(edits[1].components!), [`${HEADING}\n${BODY}`, STATS]);
  assert.match(JSON.stringify(edits[1]), /linky:remove-manual/);
});
