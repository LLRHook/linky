import { ComponentType, type APIEmbed, type APIMessageTopLevelComponent } from 'discord.js';
import type { BlueskyPost } from './BlueskyPost';
import { sanitizeReplyText } from './ReplyText';
import { MAX_COMPONENT_TEXT } from './TweetPanel';
import { tweetSensitivity, type TweetMedia, type TweetTranslation } from './TweetTranslation';

/** A photo or GIF of a comment, at the address Discord loads. */
export interface CommentMedia { type: Exclude<TweetMedia['type'], 'video'>; url: string }
/** One public reply or comment, as its provider returned it; only `formatTopComment` makes it safe to show. */
export interface TopComment { name: string; handle?: string; text: string; likes?: number; media?: CommentMedia[]; language?: string }
/** A comment ready to show: its inert lines, and the photos and GIFs that go under them in a post block. */
export interface ShownComment { text: string; media: CommentMedia[] }
export interface TopCommentLookupOptions {
  translate?: boolean;
  /** Called once the untranslated reply is known and translation is still pending, so an expired outer wait keeps it. */
  onOriginal?: (comment: TopComment) => void;
}
export type TopCommentLookup = (id: string, options?: TopCommentLookupOptions) => Promise<TopComment | null>;
export interface TopCommentSources { lookupXReply?: TopCommentLookup; lookupBlueskyReply?: TopCommentLookup; translateTweets?: boolean }
export type PendingTopComment = Promise<ShownComment | null> & { fallback?: () => ShownComment | null };

const MAX_TEXT = 200;
const MAX_NAME = 60;
const MAX_LANGUAGE = 40;
const MAX_CONTENT = 2000;
const MAX_DESCRIPTION = 4096;
const MAX_EMBED = 6000;
/** The post is already published when this wait starts, so a slow provider only delays its Remove button. */
export const TOP_COMMENT_WAIT_MS = 1_500;
/** Extra wait when a lone X post may also fetch a cold reply translation from FxTwitter. */
export const TOP_COMMENT_TRANSLATED_WAIT_MS = 4_000;
// A comment that was only addresses is empty once they are removed.
const LINKS_ONLY = /^(?:\\\[link\\\]\s*)+$/;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
// The two lines `formatTopComment` writes, at the end of a message.
const SHOWN = /\n-# 💬 Top (?:reply|comment|YouTube comment) · [^\n]*\n> [^\n]*$/u;

/** Whether comment prose still carries readable words after sanitization and URL removal. */
export function hasReadableCommentText(value: string): boolean {
  const text = sanitizeReplyText(value, MAX_TEXT, true);
  return Boolean(text && !LINKS_ONLY.test(text));
}

/** Two inert lines: who wrote it, then the comment; only the first for a comment of only photos or GIFs. Null when nothing is left to show. */
export function formatTopComment(comment: TopComment, label: 'reply' | 'comment' | 'YouTube comment'): string | null {
  const text = sanitizeReplyText(comment.text, MAX_TEXT, true);
  const name = sanitizeReplyText(comment.name, MAX_NAME, true);
  const readable = text && !LINKS_ONLY.test(text);
  if (!name || !readable && !comment.media?.length) return null;
  const handle = comment.handle ? ` ${sanitizeReplyText(`@${comment.handle}`, MAX_NAME, true)}` : '';
  const likes = comment.likes ? ` · ${compact.format(comment.likes)} ${comment.likes === 1 ? 'like' : 'likes'}` : '';
  const rawLanguage = readable && comment.language ? sanitizeReplyText(comment.language, MAX_LANGUAGE, true) : '';
  const language = rawLanguage && rawLanguage.toLowerCase() !== 'english' && !LINKS_ONLY.test(rawLanguage)
    ? ` · Translated from ${rawLanguage}` : '';
  return `-# 💬 Top ${label} · **${name}**${handle}${likes}${language}${readable ? `\n> ${text}` : ''}`;
}

function shown(comment: TopComment | null, label: 'reply' | 'comment'): ShownComment | null {
  const text = comment && formatTopComment(comment, label);
  return text ? { text, media: comment.media ?? [] } : null;
}

/** Add the comment at the end of a lone card's text, or null when it does not fit. */
export function cardWithTopComment(card: APIEmbed, comment: string): APIEmbed | null {
  const description = card.description ? `${card.description}\n\n${comment}` : comment;
  const total = description.length + (card.title?.length ?? 0) + (card.author?.name.length ?? 0) + (card.footer?.text.length ?? 0) +
    (card.fields ?? []).reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  return description.length <= MAX_DESCRIPTION && total <= MAX_EMBED ? { ...card, description } : null;
}

/**
 * Add a YouTube comment under the message text, or leave that text alone when it does not fit. Discord draws every
 * preview below the text, so only a post that must keep Discord's own player uses this.
 */
export function contentWithTopComment(content: string, comment: string): string {
  const next = `${content}\n${comment}`;
  return next.length <= MAX_CONTENT ? next : content;
}

/** The message text without the comment Linky added to it. */
export const contentWithoutTopComment = (content: string): string => content.replace(SHOWN, '');

function textLength(components: readonly unknown[]): number {
  return components.reduce<number>((total, value) => {
    const node = value as { type?: number; content?: string; components?: unknown[] };
    return total + (node.type === ComponentType.TextDisplay ? node.content?.length ?? 0 : 0) + textLength(node.components ?? []);
  }, 0);
}

/** Add the comment, then its photos and GIFs, at the end of a post block, or leave the block alone when its text does not fit. */
export function blockWithTopComment(block: APIMessageTopLevelComponent[], { text, media }: ShownComment): APIMessageTopLevelComponent[] {
  const index = block.findIndex(component => component.type === ComponentType.Container);
  const container = block[index];
  if (container?.type !== ComponentType.Container || textLength(block) + text.length > MAX_COMPONENT_TEXT) return block;
  return block.map((component, position) => position === index ? { ...container,
    components: [...container.components, { type: ComponentType.TextDisplay, content: text },
      ...(media.length ? [{ type: ComponentType.MediaGallery as const,
        items: media.map(({ type, url }) => ({ media: { url }, description: `${type === 'gif' ? 'GIF' : 'Photo'} from the top reply.` })) }] : [])] } : component);
}

/**
 * Start the one reply lookup a published post may need. X and Bluesky are asked only for a lone post that reports
 * replies; a LinkedIn comment came with its page. Never rejects: the comment is optional.
 */
export function findTopComment(post: { tweet?: TweetTranslation; bluesky?: BlueskyPost; linkedIn?: TopComment | null },
  { lookupXReply, lookupBlueskyReply, translateTweets }: TopCommentSources): PendingTopComment {
  let fallback: ShownComment | null = null;
  let settled = false;
  const promise = (async (): Promise<ShownComment | null> => {
    try {
      if (post.tweet) {
        const id = /\/status\/(\d{1,20})$/.exec(post.tweet.url ?? '')?.[1];
        if (!id || !lookupXReply || !((post.tweet.replies ?? 0) > 0) || tweetSensitivity(post.tweet) === 'sensitive') return null;
        return shown(await lookupXReply(id, translateTweets ? {
          translate: true,
          onOriginal: comment => { fallback = shown(comment, 'reply'); },
        } : undefined), 'reply');
      }
      if (post.bluesky) {
        const key = post.bluesky.url.split('/post/')[1];
        if (!key || !lookupBlueskyReply || !((post.bluesky.replyCount ?? 0) > 0)) return null;
        return shown(await lookupBlueskyReply(`${post.bluesky.author.did}/${key}`), 'reply');
      }
      return shown(post.linkedIn ?? null, 'comment');
    } catch { return null; } finally { settled = true; }
  })();
  return Object.assign(promise, { fallback: () => settled ? null : fallback });
}

/** The comment if it is ready within the wait; a slow translation falls back to its untranslated reply, and cancellation never waits. */
export async function topCommentInTime(pending: PendingTopComment | undefined, signal?: AbortSignal,
  waitMs = TOP_COMMENT_WAIT_MS): Promise<ShownComment | null> {
  if (!pending || signal?.aborted) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<ShownComment | null>(resolve => {
        timer = setTimeout(() => resolve(pending.fallback?.() ?? null), waitMs);
        if (signal) {
          onAbort = () => resolve(null);
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}
