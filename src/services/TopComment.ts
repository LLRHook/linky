import { ComponentType, type APIEmbed, type APIMessageTopLevelComponent } from 'discord.js';
import type { BlueskyPost } from './BlueskyPost';
import { sanitizeReplyText } from './ReplyText';
import { DIVIDER, MAX_COMPONENT_TEXT } from './TweetPanel';
import { tweetSensitivity, type TweetTranslation } from './TweetTranslation';

/** One public reply or comment, as its provider returned it; only `formatTopComment` makes it safe to show. */
export interface TopComment { name: string; handle?: string; text: string; likes?: number }
export type TopCommentLookup = (id: string) => Promise<TopComment | null>;
export interface TopCommentSources { lookupXReply?: TopCommentLookup; lookupBlueskyReply?: TopCommentLookup }

const MAX_TEXT = 200;
const MAX_NAME = 60;
const MAX_CONTENT = 2000;
const MAX_DESCRIPTION = 4096;
const MAX_EMBED = 6000;
/** The post is already published when this wait starts, so a slow provider only delays its Remove button. */
export const TOP_COMMENT_WAIT_MS = 1_500;
// A comment that was only addresses is empty once they are removed.
const LINKS_ONLY = /^(?:\\\[link\\\]\s*)+$/;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
// The two lines `formatTopComment` writes at the end of a message's text (a reply is only ever shown inside a block).
const SHOWN = /\n-# 💬 Top (?:reply|comment|YouTube comment) · [^\n]*\n> [^\n]*$/u;

/**
 * Two inert lines: who wrote it, then the comment. A reply has its own section of an X or Bluesky block, so it needs no
 * label, handle or quote bar. Null when nothing readable is left.
 */
export function formatTopComment(comment: TopComment, label: 'reply' | 'comment' | 'YouTube comment'): string | null {
  const text = sanitizeReplyText(comment.text, MAX_TEXT, true);
  const name = sanitizeReplyText(comment.name, MAX_NAME, true);
  if (!name || !text || LINKS_ONLY.test(text)) return null;
  if (label === 'reply') return `-# 💬 **${name}**${comment.likes ? ` · ♥ ${compact.format(comment.likes)}` : ''}\n${text}`;
  const likes = comment.likes ? ` · ${compact.format(comment.likes)} ${comment.likes === 1 ? 'like' : 'likes'}` : '';
  return `-# 💬 Top ${label} · **${name}**${likes}\n> ${text}`;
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

/** Add the comment under a divider at the end of a post block, or leave the block alone when it does not fit. */
export function blockWithTopComment(block: APIMessageTopLevelComponent[], comment: string): APIMessageTopLevelComponent[] {
  const index = block.findIndex(component => component.type === ComponentType.Container);
  const container = block[index];
  if (container?.type !== ComponentType.Container || textLength(block) + comment.length > MAX_COMPONENT_TEXT) return block;
  return block.map((component, position) => position === index ? { ...container,
    components: [...container.components, DIVIDER, { type: ComponentType.TextDisplay, content: comment }] } : component);
}

/**
 * Start the one reply lookup a published post may need. X and Bluesky are asked only for a lone post that reports
 * replies; a LinkedIn comment came with its page. Never rejects: the comment is optional.
 */
export async function findTopComment(post: { tweet?: TweetTranslation; bluesky?: BlueskyPost; linkedIn?: TopComment | null },
  { lookupXReply, lookupBlueskyReply }: TopCommentSources): Promise<string | null> {
  try {
    if (post.tweet) {
      const id = /\/status\/(\d{1,20})$/.exec(post.tweet.url ?? '')?.[1];
      if (!id || !lookupXReply || !((post.tweet.replies ?? 0) > 0) || tweetSensitivity(post.tweet) === 'sensitive') return null;
      const reply = await lookupXReply(id);
      return reply && formatTopComment(reply, 'reply');
    }
    if (post.bluesky) {
      const key = post.bluesky.url.split('/post/')[1];
      if (!key || !lookupBlueskyReply || !((post.bluesky.replyCount ?? 0) > 0)) return null;
      const reply = await lookupBlueskyReply(`${post.bluesky.author.did}/${key}`);
      return reply && formatTopComment(reply, 'reply');
    }
    return post.linkedIn ? formatTopComment(post.linkedIn, 'comment') : null;
  } catch { return null; }
}

/** The comment if it is ready within the wait; a slow lookup or a cancelled delivery publishes without it. */
export async function topCommentInTime(pending: Promise<string | null> | undefined, signal?: AbortSignal,
  waitMs = TOP_COMMENT_WAIT_MS): Promise<string | null> {
  if (!pending || signal?.aborted) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([pending, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitMs); })]);
  } finally { clearTimeout(timer); }
}
