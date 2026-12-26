import { findPixivLinks, parsePixivUrl } from './Pixiv';
import { boundedEscapedText } from './BoundedText';
import { AttachmentBuilder, ComponentType, type APIEmbed, type APIMessageTopLevelComponent } from 'discord.js';
import { findArticleLinks, formatArticlePreview, parseArticleUrl, type ArticleLookup } from './ArticlePreview';
import type { RewritePlatform } from './LinkConfiguration';
import { mapLinks, visibleLink } from './LinkTokens';
import { escapeAuthorText } from './MaskedLink';
import type { TopComment } from './TopComment';
import type { TruthSocialFile } from './TruthSocial';
import { messageHasUploadedMedia } from './UploadedMedia';

/**
 * `files` are uploaded with the message; images use `attachment://name`, and a single video can play inside a
 * Components V2 panel. `withoutFiles` is the card to show when the uploads cannot be attached.
 */
export interface PreparedArticle { partial?: boolean; retainSource?: boolean; topComment?: TopComment; source: string; embeds: APIEmbed[]; files?: TruthSocialFile[]; withoutFiles?: APIEmbed[] }

/** A card's uploaded video; Discord lists it as a message attachment, unlike images the card displays. */
export const isArticleVideo = (name: string | null | undefined): boolean =>
  typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,180}\.mp4$/.test(name);

// Uploaded card media per message, within Discord's ten files and well under its request size.
const MAX_ARTICLE_FILES = 6, MAX_ARTICLE_FILE_BYTES = 16 * 1024 * 1024;

export const ARTICLE_MIXED_GUIDANCE = 'Share articles separately from other links so every preview can appear. Your original message is unchanged.';

/** Independently gated authored sources, capped before any network request. */
export function findAuthoredLinks(content: string, platforms: readonly RewritePlatform[]): string[] {
  return [...platforms.includes('articles') ? findArticleLinks(content, 4) : [],
    ...platforms.includes('pixiv') ? findPixivLinks(content) : []];
}

/** Authored cards suppress native unfurls, including unsupported or disabled platform links. */
export function hasMixedArticleLinks(content: string, platforms: readonly RewritePlatform[]): boolean {
  const articles = platforms.includes('articles') && findArticleLinks(content, 1).length > 0;
  const pixiv = platforms.includes('pixiv') && findPixivLinks(content).length > 0;
  if (!articles && !pixiv) return false;
  let other = false;
  mapLinks(content, (url, position) => {
    if (!visibleLink(content, position)) return url;
    const authored = (articles && Boolean(parseArticleUrl(url))) || (pixiv && Boolean(parsePixivUrl(url)));
    if (!authored) other = true;
    return url;
  });
  return other;
}

/** Tracking aliases can share one card only when their publisher metadata agrees. */
export function articleEmbeds(posts: readonly PreparedArticle[]): APIEmbed[] {
  const cards = new Map<string, APIEmbed>();
  for (const post of posts) {
    if (parsePixivUrl(post.source)) {
      if (post.embeds.length < 1 || post.embeds.length > 4 || post.embeds.some(card => card.url !== post.source)) return [];
      for (const [index, card] of post.embeds.entries()) cards.set(`${post.source}#${index}`, card);
      continue;
    }
    if (post.embeds.length !== 1) return [];
    const card = post.embeds[0];
    if (!card.url || !parseArticleUrl(card.url)) return [];
    const existing = cards.get(card.url);
    if (existing && JSON.stringify(existing) !== JSON.stringify(card)) return [];
    cards.set(card.url, card);
  }
  return [...cards.values()];
}

const uploads = (posts: readonly PreparedArticle[]) => {
  const files = new Map<string, TruthSocialFile>();
  for (const post of posts) for (const file of post.files ?? []) files.set(file.name, file);
  return [...files.values()];
};

/** The cards' uploaded media, once per name. */
export function articleAttachments(posts: readonly PreparedArticle[]): AttachmentBuilder[] {
  return uploads(posts).map(file => new AttachmentBuilder(Buffer.from(file.data), { name: file.name }));
}

/** Cards that link their media's original addresses, for messages that cannot carry the uploads. */
export function withoutArticleFiles(posts: readonly PreparedArticle[]): PreparedArticle[] {
  return posts.map(post => {
    if (!post.files?.length) return post;
    if (post.withoutFiles) return { source: post.source, ...(post.topComment ? { topComment: post.topComment } : {}), embeds: post.withoutFiles };
    const original = (url?: string) => post.files!.find(file => url === `attachment://${file.name}`)?.url ?? url;
    return { source: post.source, ...(post.topComment ? { topComment: post.topComment } : {}), embeds: post.embeds.map(embed => ({ ...embed,
      ...(embed.author ? { author: { ...embed.author, ...(embed.author.icon_url ? { icon_url: original(embed.author.icon_url) } : {}) } } : {}),
      ...(embed.image ? { image: { ...embed.image, url: original(embed.image.url)! } } : {}) })) };
  });
}

/** Uploads stay within the per-message budget, and only where the channel allows attachments. */
export function fitArticleFiles(posts: readonly PreparedArticle[], canAttach: boolean, maxBytes = MAX_ARTICLE_FILE_BYTES): PreparedArticle[] {
  const files = uploads(posts);
  return canAttach && files.length <= MAX_ARTICLE_FILES &&
    files.reduce((total, file) => total + file.data.byteLength, 0) <= Math.min(MAX_ARTICLE_FILE_BYTES, maxBytes) ? [...posts] : withoutArticleFiles(posts);
}

/** Publish the whole requested set or leave the source intact. */
export async function prepareArticlePosts(sources: readonly string[], lookup?: ArticleLookup,
  signal?: AbortSignal, guildId?: string | null): Promise<PreparedArticle[] | null> {
  if (!sources.length) return [];
  if (!lookup || sources.length > 3 || signal?.aborted) return null;
  const posts = await Promise.all(sources.map(source => lookup(source, signal, guildId).catch(() => null)));
  if (signal?.aborted || posts.some((post, index) => !post || post.source !== sources[index])) return null;
  const prepared = posts.map((post, index): PreparedArticle => {
    const embeds = formatArticlePreview(post!), shown = JSON.stringify(embeds);
    const uploads = [...post!.truthSocial?.files ?? [], ...post!.linkedIn?.files ?? []];
    const files = uploads.filter(file => isArticleVideo(file.name) || shown.includes(JSON.stringify(`attachment://${file.name}`)));
    // Without its upload, a video card shows the poster and links the MP4 instead.
    const withoutFiles = uploads.length ? formatArticlePreview({ ...post!,
      ...(post!.linkedIn ? { linkedIn: { ...post!.linkedIn!, files: [] } } : {}),
      ...(post!.truthSocial ? { truthSocial: { ...post!.truthSocial!, files: [] } } : {}) }) : [];
    return { source: sources[index], embeds, ...(post!.pixiv ? { retainSource: true, partial: post!.pixiv.images.length < post!.pixiv.available } : {}), ...(post!.topComment ? { topComment: post!.topComment } : {}), ...(files.length ? { files } : {}), ...(withoutFiles.length ? { withoutFiles } : {}) };
  });
  return articleEmbeds(prepared).length ? prepared : null;
}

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

// Discord's limit for all text displays in one Components V2 message.
const MAX_COMPONENT_TEXT = 4000;

/**
 * One article card with its uploaded video, as a single Components V2 block: the shared-by line, then a container
 * holding the card's author, title and text, the playable video, and its counts and time. Null when the set is not
 * exactly one card with one uploaded video and its optional avatar, or the text would not fit; the embed card and
 * attachment are used then.
 */
export function articleVideoComponents(posts: readonly PreparedArticle[], content: string,
  controls: APIMessageTopLevelComponent[] = []): APIMessageTopLevelComponent[] | null {
  const cards = articleEmbeds(posts), files = uploads(posts);
  const videos = files.filter(file => isArticleVideo(file.name));
  if (cards.length !== 1 || videos.length !== 1) return null;
  const card = cards[0];
  // Auxiliary uploads must be used by the card's thumbnail, never left loose beside the block.
  if (files.some(file => file !== videos[0] && card.author?.icon_url !== `attachment://${file.name}`)) return null;
  if (!card.url || !card.title || card.image || !card.footer?.text) return null;
  const author = card.author?.name ? inert(card.author.name, 200) : '';
  const byline = author ? `-# ${card.author!.url ? `${author} [Profile](<${card.author!.url}>)` : author}\n` : '';
  const heading = `${byline}### ${card.title.replace(/\s+/g, ' ').trim()} [Post](<${card.url}>)${card.description ? `\n${card.description}` : ''}`;
  const time = card.timestamp && Number.isFinite(Date.parse(card.timestamp)) ? ` · <t:${Math.floor(Date.parse(card.timestamp) / 1000)}:f>` : '';
  const footer = `-# ${card.footer.text}${time}`;
  if (content.length + heading.length + footer.length > MAX_COMPONENT_TEXT) return null;
  const text = { type: ComponentType.TextDisplay as const, content: heading };
  return [
    // Discord rejects an empty text component.
    ...(content ? [{ type: ComponentType.TextDisplay as const, content }] : []),
    { type: ComponentType.Container, ...(card.color !== undefined ? { accent_color: card.color } : {}), components: [
      card.author?.icon_url ? { type: ComponentType.Section, components: [text],
        accessory: { type: ComponentType.Thumbnail, media: { url: card.author.icon_url } } } : text,
      { type: ComponentType.MediaGallery, items: [{ media: { url: `attachment://${videos[0].name}` }, description: 'Video from the linked post.' }] },
      { type: ComponentType.TextDisplay, content: footer },
    ] },
    ...controls,
  ];
}

/** The published block shows the uploaded video, at its Discord CDN address or as the requested attachment. */
export function messageHasArticleVideo(components: readonly { toJSON(): unknown }[], posts: readonly PreparedArticle[]): boolean {
  const [file] = uploads(posts).filter(file => isArticleVideo(file.name));
  return Boolean(file && messageHasUploadedMedia(components, file.name));
}
