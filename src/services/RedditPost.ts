import { ComponentType, type APIEmbed, type APIMessageTopLevelComponent, type Client, type Message } from 'discord.js';
import type { ArticleLookup, ArticlePreview } from './ArticlePreview';
import { readBoundedJson } from './BoundedJson';
import { boundedPlainText } from './BoundedText';
import { record } from './JsonFields';
import { escapeAuthorText, escapePlainText, inlineLink } from './MaskedLink';
import { galleryItems, watchMessageMedia, type MediaMessage } from './MediaWatch';
import type { PublishedPreview } from './PreviewRecovery';
import { parseProviderUrl, parseSocialUrl } from './SocialProviders';
import { MAX_COMPONENT_TEXT, panelMediaFailed, panelMediaReady, panelMediaServed } from './TweetPanel';

/** The full title of the post with this community (`r/name` or `u/name`) and id, or null. */
export type RedditTitleLookup = (community: string, postId: string) => Promise<string | null>;

// Reddit's brand orange, which vxReddit's own card also uses.
export const REDDIT_ACCENT = 0xff4500;
const TITLE_TIMEOUT = 3_000, ARTICLE_TIMEOUT = 5_000, PICTURE_TIMEOUT = 10_000, MAX_TITLE_BYTES = 32 * 1024, MAX_TITLE = 300;
const COMMUNITY = /^[ru]\/[A-Za-z0-9_.-]{1,64}$/;

// vxReddit's stats line: https://github.com/dylanpdx/vxReddit/blob/main/utils.py
const STATS = /^u\/([A-Za-z0-9_-]{1,64}|\[deleted\]) on ([ru]\/[A-Za-z0-9_.-]{1,64}) - ⬆\ufe0f? (-?\d{1,9})(?: \| 💬 (\d{1,9}))?$/u;
/** Discord ends a shortened title or description with three dots. */
const CUT = /(?:\.{3}|…)$/;
// A Markdown link (its target may be cut off at the end of the text), or a bare address.
const LINK = /\[((?:\\.|[^\[\]\\\n]){1,2000})\]\((https?:\/\/(?:\\.|\([^\s()\u0001]*\)|[^\s()\\\u0001])+)(?:\)|$)|https?:\/\/[^\s<>\[\]()`\u0001]+/gi;

const unescaped = (text: string): string => text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** The site's name as the link, or as plain text when the address is cut off or unusable. */
function siteLink(raw: string, cut: boolean, label?: string): string {
  try {
    const url = new URL(raw), site = url.hostname.replace(/^www\./, '');
    if (url.username || url.password) return escapeAuthorText(label ?? raw);
    return cut ? escapeAuthorText(label ?? `${site}…`) : inlineLink(label ?? site, url.href.replace(/[<>]/g, encodeURIComponent));
  } catch { return escapeAuthorText(label ?? raw); }
}

/** Reddit Markdown as literal prose: its links work, spoilers stay hidden, quotes and list items keep their shape. */
export function redditText(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n').replace(/&(?:#x200b|nbsp);/gi, ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    // An unclosed spoiler was cut off, so everything after its marker stays hidden.
    .replace(/>!([\s\S]*?)(?:!<|$)/g, '\u0001$1\u0001')
    .replace(/(?<!\\)(\*{1,3}|~~)(?=\S)([^*~\n]+?)(?<=[^\s\\])\1/g, '$2')
    .replace(/^#{1,6} +/gm, '').replace(/^ {0,3}[*+-] +/gm, '• ').trim();
  const prose = (part: string): string => escapePlainText(unescaped(part));
  let result = '', cursor = 0;
  for (const match of text.matchAll(LINK)) {
    const end = match.index + match[0].length;
    result += prose(text.slice(cursor, match.index));
    if (match[1] !== undefined) {
      const label = unescaped(match[1]).trim(), target = unescaped(match[2]), cut = !match[0].endsWith(')') || end === text.length && CUT.test(target);
      // Many posts label a link with its own address, which survives when Discord cuts off the target.
      const address = /^https?:\/\/\S+$/i.test(label);
      const whole = !cut ? target : address && label.startsWith(target.replace(CUT, '')) ? label : '';
      result += siteLink(whole || target, !whole, address ? undefined : label);
      cursor = end;
    } else {
      const cut = end === text.length && CUT.test(match[0]), address = cut ? match[0] : match[0].replace(/[.,!?;:*]+$/, '');
      result += siteLink(unescaped(address.replace(CUT, '')), cut);
      cursor = match.index + (cut ? match[0].length : address.length);
    }
  }
  result += prose(text.slice(cursor));
  return result.replace(/^\\> ?/gm, '> ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replaceAll('\u0001', '||').trim();
}

/** What vxReddit's card said about one text or link post. */
export interface RedditPost {
  id: string; author: string; community: string; title: string; text: string;
  upvotes: number; comments?: number;
  /** Reddit's small picture of the page a link post points to. */
  thumbnail?: string;
  /** What the page a link post points to says about itself. */
  article?: ArticlePreview;
}

function linkThumbnail(raw: string): boolean {
  try {
    const { protocol, hostname } = new URL(raw);
    return protocol === 'https:' && (hostname === 'external-preview.redd.it' || hostname.endsWith('.thumbs.redditmedia.com'));
  } catch { return false; }
}

/**
 * Read a text or link post from the vxReddit card Discord attached. Null for another post, an unknown layout, or a post
 * with its own picture or video, whose native card shows that media larger.
 */
export function parseRedditCard(embed: APIEmbed, source: string): RedditPost | null {
  const requested = parseSocialUrl(source), shown = embed.url ? parseProviderUrl(embed.url) ?? parseSocialUrl(embed.url) : null;
  const stats = STATS.exec(embed.author?.name?.trim() ?? '');
  if (requested?.platform !== 'reddit' || !requested.postId || shown?.platform !== 'reddit' || shown.postId !== requested.postId ||
      !stats || !embed.title?.trim() || embed.video || embed.image) return null;
  const thumbnail = embed.thumbnail?.url, description = embed.description?.trim() ?? '';
  // Only a link post pairs Reddit's link thumbnail with its address as the first text.
  if (thumbnail && !(linkThumbnail(thumbnail) && /^https?:\/\//i.test(description))) return null;
  // Without body text vxReddit puts the post's title in the description, under its own name.
  const titleOnly = embed.title.trim() === 'vxReddit';
  const title = titleOnly ? description : embed.title.trim();
  if (!title) return null;
  return { id: requested.postId, author: stats[1], community: stats[2], title, text: titleOnly ? '' : description,
    upvotes: Number(stats[3]), ...(stats[4] !== undefined ? { comments: Number(stats[4]) } : {}), ...(thumbnail ? { thumbnail } : {}) };
}

/** Reddit's public oEmbed endpoint gives the whole title. Only the post's community and id are sent. */
export function createRedditTitleLookup(fetchJson: typeof fetch = fetch): RedditTitleLookup {
  return async (community, postId) => {
    if (!COMMUNITY.test(community) || !/^[a-z0-9]{1,13}$/.test(postId)) return null;
    try {
      const signal = AbortSignal.timeout(TITLE_TIMEOUT);
      const post = `https://www.reddit.com/${community.replace(/^u\//, 'user/')}/comments/${postId}/`;
      const response = await fetchJson(`https://www.reddit.com/oembed?url=${encodeURIComponent(post)}`, {
        signal, redirect: 'error', credentials: 'omit',
        headers: { Accept: 'application/json', 'User-Agent': 'LinkyBot/1.0 (+https://linkybot.dev)' },
      });
      if (!response.ok) { void response.body?.cancel().catch(() => {}); return null; }
      const { title } = record(await readBoundedJson(response, MAX_TITLE_BYTES, signal));
      return typeof title === 'string' && title.length <= MAX_TITLE * 2 ? title.replace(/\s+/g, ' ').trim() || null : null;
    } catch { return null; }
  };
}

/** The address a link post points to, and any words the poster added under it. */
function linkedPage(body: string): { url: string; words: string } | null {
  const match = /^\[([^\]\n]+)\]\(<(https:\/\/[^>\s]+)>\)(?:\n+([\s\S]+))?$/.exec(body);
  return match && body.startsWith(siteLink(match[2], false)) ? { url: match[2], words: match[3] ?? '' } : null;
}

/** Pages with their own card layout, uploads or only a guessed title keep the plain link. */
const isPlainArticle = (page: ArticlePreview): boolean => !page.titleFromUrl && !page.pdf && !page.pixiv && !page.truthSocial &&
  !page.mastodon && !page.leetify && !page.linkedIn;

const letters = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The linked page inside the post's block: Discord cannot nest a card, so a quote bar sets it apart. */
function articleQuote({ url, title, publisher, description }: ArticlePreview, postTitle: string): string {
  const plain = (text: string, limit: number) => escapeAuthorText(boundedPlainText(text.replace(/\s+/g, ' ').trim(), limit));
  return [inlineLink(boundedPlainText(publisher, 100), url),
    // Many posts repeat the headline as their title; it is not shown twice.
    ...(letters(title) === letters(postTitle) ? [] : [`**${plain(title, 256)}**`]),
    ...(description ? [plain(description, 300)] : [])].map(line => `> ${line}`).join('\n');
}

/** One text or link post as a Components V2 block. Null when its text does not fit. */
export function redditPanelComponents(post: RedditPost, lead: string): APIMessageTopLevelComponent[] | null {
  const { article } = post, text = redditText(post.text), body = article ? linkedPage(text)?.words : text;
  const content = `**u/${escapeAuthorText(post.author)}** in ${escapeAuthorText(post.community)}\n### ${escapeAuthorText(post.title.replace(/\s+/g, ' '))}${body ? `\n${body}` : ''}`;
  const stats = `-# ${count.format(post.upvotes)} ${Math.abs(post.upvotes) === 1 ? 'upvote' : 'upvotes'}` +
    (post.comments === undefined ? '' : ` · ${count.format(post.comments)} ${post.comments === 1 ? 'comment' : 'comments'}`);
  const quote = article ? articleQuote(article, post.title) : '';
  if (lead.length + content.length + quote.length + stats.length > MAX_COMPONENT_TEXT) return null;
  const display = (text: string) => ({ type: ComponentType.TextDisplay as const, content: text });
  return [
    ...(lead ? [display(lead)] : []),
    { type: ComponentType.Container, accent_color: REDDIT_ACCENT, components: [
      post.thumbnail && !article?.image ? { type: ComponentType.Section, components: [display(content)],
        accessory: { type: ComponentType.Thumbnail, media: { url: post.thumbnail } } } : display(content),
      ...(quote ? [display(quote)] : []),
      ...(article?.image ? [{ type: ComponentType.MediaGallery as const, items: [{ media: { url: article.image }, description: 'Picture from the linked page.' }] }] : []),
      display(stats),
    ] },
  ];
}

/**
 * The confirmed vxReddit card of a lone text or link post, redrawn as Linky's own block: Discord shows that card's
 * Markdown raw and cuts its title. Null, and never an error, whenever the native card should stay.
 */
export async function redditBlock(message: PublishedPreview, source: string, lead: string,
  lookupTitle?: RedditTitleLookup, lookupArticle?: ArticleLookup): Promise<APIMessageTopLevelComponent[] | null> {
  try {
    const read = (embeds: PublishedPreview['embeds']) => embeds.map(embed => parseRedditCard(embed.toJSON(), source)).find(Boolean);
    const post = read(message.embeds) ?? (message.embeds.length ? null : read((await message.fetch(true)).embeds));
    if (!post) return null;
    const page = lookupArticle ? linkedPage(redditText(post.text)) : null;
    const [full, article] = await Promise.all([
      CUT.test(post.title) && lookupTitle ? lookupTitle(post.community, post.id) : null,
      page ? lookupArticle!(page.url, AbortSignal.timeout(ARTICLE_TIMEOUT)).catch(() => null) : null,
    ]);
    if (article && isPlainArticle(article)) post.article = article;
    if (full) {
      // A comment's card starts with "RE:" and keeps its own shortened title.
      if (full.startsWith(post.title.replace(CUT, '').replace(/\s+/g, ' ').trimEnd())) post.title = full;
    }
    return redditPanelComponents(post, lead);
  } catch { return null; }
}

/** Discord answered that it did not accept the message, so what was there before still stands. */
export const isRefusal = (err: unknown): boolean => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
};

const withoutPicture = (block: readonly APIMessageTopLevelComponent[]): APIMessageTopLevelComponent[] => block.map(part =>
  part.type === ComponentType.Container ? { ...part, components: part.components.filter(item => item.type !== ComponentType.MediaGallery) } : part);

/**
 * Publish the block, then make sure Discord can show the article's picture: one it refuses or does not confirm would
 * leave a broken tile, so the block is published again without it. Rejects only when the block itself was not published.
 */
export async function publishRedditBlock<T extends Message>(block: APIMessageTopLevelComponent[],
  publish: (block: APIMessageTopLevelComponent[]) => Promise<T>,
  { client, channelId, probeMedia, refetch }: { client: Client; channelId: string; probeMedia?: typeof fetch; refetch?: () => Promise<Message> }): Promise<void> {
  const media = galleryItems(block).map(item => ({ type: 'photo' as const, url: String(item.media?.url) }));
  if (!media.length) { await publish(block); return; }
  const watcher = watchMessageMedia(client, channelId, value => panelMediaReady(value, media), { timeoutMs: PICTURE_TIMEOUT,
    failed: value => panelMediaFailed(value, media),
    ...(probeMedia ? { served: (value: MediaMessage) => panelMediaServed(value, media, probeMedia) } : {}) });
  try {
    let message: T;
    try { message = await publish(block); } catch (err) {
      if (!isRefusal(err)) throw err;
      await publish(withoutPicture(block));
      return;
    }
    // The block already stands, so a failure to tidy it, such as after Remove, changes nothing.
    if (!await watcher.verify(message, refetch)) await publish(withoutPicture(block)).catch(() => {});
  } finally { watcher.close(); }
}
