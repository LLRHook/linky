import { ComponentType, type APIEmbed, type APIMessageTopLevelComponent, type Client, type Message } from 'discord.js';
import { boundedEscapedText } from './BoundedText';
import { escapeAuthorText } from './MaskedLink';
import { galleryItems, watchMessageMedia, type MediaMessage } from './MediaWatch';
import { MAX_COMPONENT_TEXT, panelMediaFailed, panelMediaReady, panelMediaServed } from './TweetPanel';

const PICTURE_TIMEOUT = 10_000, MAX_GALLERY_ITEMS = 10;

/** Markdown-inert text for a component's text display; author names are plain in embeds but rendered here. */
function inert(value: string, limit: number): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ').replace(/\s+/g, ' ').trim();
  const escaped = escapeAuthorText(clean);
  if (!escaped.includes('`')) return boundedEscapedText(escaped, limit, true, 1);
  if (escaped.length <= limit) return escaped;
  // Re-render the bounded source so truncation cannot leave an open code span.
  let prefix = '';
  for (const point of clean) {
    if (escapeAuthorText(prefix + point).length > limit - 1) break;
    prefix += point;
  }
  return escapeAuthorText(prefix.trimEnd()) + '…';
}

/** Titles that only name the site; the author line and its link already say what the post is. */
const GENERIC_TITLE = /^(?:Truth Social post|Mastodon post|LinkedIn (?:post|video)|YouTube community post|Pixiv artwork)$/;
/** How an article card's author names its site, and what the link beside it is called. */
const PUBLISHER = /^(Publisher|Site|Source|PDF document): (?=.)/;
const PLAIN_SOURCE = / · (Article|Anime|Manga) metadata$/;
/** Avatars Discord can load: an upload, or LinkedIn's own CDN. Truth Social's hosts refuse it, which would leave a broken tile. */
const AVATAR = /^(?:attachment:\/\/|https:\/\/media\.licdn\.com\/)/;

/** `**Name** @handle [Post](<address>)`, as on an X post. */
function authorLine(card: APIEmbed): string {
  // The card separates mentions with U+200B; escaping below does the same.
  const name = (card.author?.name ?? '').replace(/\u200b/g, '');
  const page = PUBLISHER.exec(name), person = page ? null : /^(.+) \((@[^\s()]+)\)$/.exec(name);
  const label = page ? page[1] === 'PDF document' ? 'PDF' : PLAIN_SOURCE.exec(card.footer?.text ?? '')?.[1] ?? 'Article'
    : name === 'Leetify' ? 'Match' : 'Post';
  return [`**${inert(person?.[1] ?? name.slice(page?.[0].length ?? 0), 200)}**`, ...(person ? [inert(person[2], 120)] : []),
    `[${label}](<${card.url}>)`].join(' ');
}

/**
 * Linky's own cards as the block an X or Reddit post gets: an optional lead, then one container per linked page with
 * the author line beside any avatar, title, text, pictures (or the given uploaded video) and a small line of counts and date. Embeds
 * that share an address are one page's gallery. Null when a card is incomplete or the set does not fit one message.
 */
export function cardBlocks(cards: readonly APIEmbed[], lead: string, video?: string): APIMessageTopLevelComponent[] | null {
  const pages = new Map<string, APIEmbed[]>();
  for (const card of cards) {
    if (!card.url || /[<>\s]/.test(card.url)) return null;
    const page = pages.get(card.url);
    if (page) page.push(card); else pages.set(card.url, [card]);
  }
  let length = lead.length;
  const display = (content: string) => { length += content.length; return { type: ComponentType.TextDisplay as const, content }; };
  const blocks: APIMessageTopLevelComponent[] = [];
  for (const page of pages.values()) {
    const [card] = page, pictures = page.flatMap(item => item.image ? [item.image.url] : []);
    if (!card.author?.name || pictures.length > MAX_GALLERY_ITEMS) return null;
    const title = card.title?.replace(/\s+/g, ' ').trim() ?? '';
    const time = card.timestamp ? Date.parse(card.timestamp) : NaN;
    const facts = [card.footer?.text.replace(PLAIN_SOURCE, '') ?? '', Number.isFinite(time) ? `<t:${Math.floor(time / 1000)}:d>` : '']
      .filter(Boolean).join(' · ');
    const items = video ? [{ media: { url: video }, description: 'Video from the linked post.' }]
      : pictures.map(url => ({ media: { url }, description: 'Picture from the linked page.' }));
    const text = display([authorLine(card), ...(title && !GENERIC_TITLE.test(title) ? [`### ${title}`] : []),
      ...(card.description ? [card.description] : [])].join('\n'));
    const icon = card.author.icon_url;
    blocks.push({ type: ComponentType.Container, ...(card.color !== undefined ? { accent_color: card.color } : {}), components: [
      icon && AVATAR.test(icon) ? { type: ComponentType.Section as const, components: [text],
        accessory: { type: ComponentType.Thumbnail as const, media: { url: icon } } } : text,
      ...(items.length ? [{ type: ComponentType.MediaGallery as const, items }] : []),
      ...(facts ? [display(`-# ${facts}`)] : []),
    ] });
  }
  if (!blocks.length || length > MAX_COMPONENT_TEXT) return null;
  // Discord rejects an empty text component.
  return [...(lead ? [{ type: ComponentType.TextDisplay as const, content: lead }] : []), ...blocks];
}

/** Discord answered that it did not accept the message, so what was there before still stands. */
export const isRefusal = (err: unknown): boolean => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
};

const uploaded = (url: string): boolean => url.startsWith('attachment://');

const withoutPicture = (block: readonly APIMessageTopLevelComponent[]): APIMessageTopLevelComponent[] => block.map(part =>
  part.type === ComponentType.Container ? { ...part, components: part.components.filter(item =>
    item.type !== ComponentType.MediaGallery || item.items.every(({ media }) => uploaded(media.url))) } : part);

/**
 * Publish the block, then make sure Discord can show its pictures: one it refuses or does not confirm would
 * leave a broken tile, so the block is published again without it. Rejects only when the block itself was not published.
 */
export async function publishPostBlock<T extends Message>(block: APIMessageTopLevelComponent[],
  publish: (block: APIMessageTopLevelComponent[]) => Promise<T>,
  { client, channelId, probeMedia, refetch }: { client: Client; channelId: string; probeMedia?: typeof fetch; refetch?: () => Promise<Message> }): Promise<void> {
  const media = galleryItems(block).map(item => ({ type: 'photo' as const, url: String(item.media?.url) }))
    // An uploaded file arrives with the message.
    .filter(item => !uploaded(item.url));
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
