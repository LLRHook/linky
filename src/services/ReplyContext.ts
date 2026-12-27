import { ComponentType, MessageFlags, type APIMessageTopLevelComponent, type Message } from 'discord.js';
import { BLUESKY_ACCENT } from './BlueskyPanel';
import { DISCORD_ID } from './LinkConfiguration';
import { mapLinks } from './LinkTokens';
import { contentWithoutTopComment } from './TopComment';
import { X_ACCENT } from './TweetPanel';
import { REDDIT_ACCENT } from './RedditPost';
import type { RepostRecord } from './RepostRegistry';

const LOOKUP_TIMEOUT_MS = 1_500;
const MAX_EXCERPT_LENGTH = 160;
const UNAVAILABLE = 'Original message unavailable.';
/** The line above a repost that is itself a reply. */
const ANSWERED = /^> \*\*Reply(?: to <@[1-9]\d{16,19}>)?\*\*\r?\n-# \*[^\r\n]*\*(?:\r?\n|$)/;
/** The credit line of reposts made before every credit moved to the button. */
const REPOST_CREDIT = /^> \*\*Shared by <@([1-9]\d{16,19})>\*\*( \(reply(?: to [^\r\n]+)?\))?\r?\n/;

/** The greyed-out credit button: this prefix, then the sharer's user id. */
export const SHARER_CUSTOM_ID = 'linky:shared-by:';

/** A masked link whose address is already a placeholder. A preview may be cut off before the closing bracket. */
const MASKED_LINK = /\[((?:\[[^\[\]]*\]|[^\[\]])+)\]\(<?\[link\]>?(?:(?: "[^"]*")?\)|(?: "[^"]*)?(?=[.\u2026]*$))/g;
/** Link words with nothing to read: blanks, invisible characters or punctuation. */
const BLANK_LABEL = /^[\s\p{P}\p{Cf}\p{DI}\u2800]*$/u;

/** The first line of a post block: a bold name and a link to the shared page. */
const AUTHOR_LINE = /^\*\*.+\*\* .*\[[A-Za-z]+\]\(<https:[^<>\s]+>\)$/;
/** Only X, Bluesky and Reddit blocks use these colours; their first text is the author's line, then the post. */
const POST_ACCENTS: readonly unknown[] = [X_ACCENT, BLUESKY_ACCENT, REDDIT_ACCENT];

export interface ReplyContext {
  authorId?: string;
  excerpt: string;
}

function hideLinks(text: string): string {
  return mapLinks(text, () => '[link]').replace(/\bwww\.[^\s<>]+/gi, '[link]');
}

/** Keep quoted content on one line, without revealing spoilers or unfurling links. */
function excerptText(content: string): string {
  let visible = '', cursor = 0, spoiler = false;
  for (const match of content.matchAll(/\|\|/g)) {
    if ((content.slice(0, match.index).match(/\\*$/)?.[0].length ?? 0) % 2) continue;
    if (!spoiler) visible += content.slice(cursor, match.index) + '[spoiler]';
    spoiler = !spoiler;
    cursor = match.index + 2;
  }
  if (!spoiler) visible += content.slice(cursor);
  const words = hideLinks(visible)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(MASKED_LINK, (_, label: string) => BLANK_LABEL.test(label) ? '[link]' : label);
  // Without its brackets, text on both sides of a masked link can join into an address.
  return hideLinks(words);
}

function isLinksOnly(text: string): boolean {
  return text.includes('[link]') && /^[\s<>()\[\].,!?:;\u2026]*$/.test(text.replaceAll('[link]', ''));
}

export function formatReplyExcerpt(excerpt: string): string {
  // Providers escape punctuation for Discord; quote the displayed characters.
  const text = excerptText(excerpt.replace(/\\([()[\].,!?:;])/g, '$1')) || UNAVAILABLE;
  const characters = Array.from(text);
  const short = characters.length > MAX_EXCERPT_LENGTH
    ? characters.slice(0, MAX_EXCERPT_LENGTH - 1).join('').trimEnd() + '\u2026' : text;
  // Escape every marker, including unmatched runs that a Markdown parser might
  // otherwise combine with the surrounding italic delimiters.
  return `-# *${short.replace(/[\\`*_~|]/g, '\\$&')}*`;
}

interface BlockText { lead: string; post: string }

/** The person a Linky message credits on its button. */
function creditedSharer(parent: Message): string | undefined {
  return (parent.components ?? []).map(component => component.toJSON() as APIMessageTopLevelComponent)
    .flatMap(component => component.type === ComponentType.ActionRow ? component.components : [])
    .map(button => 'custom_id' in button && button.custom_id.startsWith(SHARER_CUSTOM_ID) ? button.custom_id.slice(SHARER_CUSTOM_ID.length) : '')
    .find(id => DISCORD_ID.test(id));
}

/** A Linky block has no message content: its credit, the sharer's words and the X or Bluesky post's own are in its components. */
function blockText(parent: Message): BlockText {
  const components = (parent.components ?? []).map(component => component.toJSON() as APIMessageTopLevelComponent);
  const lead = components[0]?.type === ComponentType.TextDisplay ? `${components[0].content}\n` : '';
  const container = components.find(component => component.type === ComponentType.Container);
  const first = container?.components[0];
  const text = first?.type === ComponentType.Section ? first.components[0] : first;
  const [author = '', ...lines] = text?.type === ComponentType.TextDisplay ? text.content.split('\n') : [];
  return { lead, post: POST_ACCENTS.includes(container?.accent_color) || AUTHOR_LINE.test(author) ? lines.filter(line => !line.startsWith('-# ')).map(line => line.replace(/^### /, '')).join('\n') : '' };
}

function parentExcerpt(parent: Message, credit: RegExpExecArray | null, block: BlockText | null, credited: boolean): string {
  let content = block?.lead ?? parent.content ?? '';
  if (credited) content = contentWithoutTopComment(content).replace(ANSWERED, '');
  if (credit) {
    content = contentWithoutTopComment(content.slice(credit[0].length));
    // Only the new reply layout generates this line; plain repost bodies may
    // legitimately start with subtext written by the person sharing the link.
    if (/^ \(reply(?: to <@[1-9]\d{16,19}>)?\)$/.test(credit[2] ?? '')) {
      content = content.replace(/^-# \*[^\r\n]*\*\r?\n/, '');
    }
    content = content.replace(/^> /gm, '');
  }
  const text = excerptText(content);
  if (text && !isLinksOnly(text)) return text;
  const post = excerptText(block?.post ?? '');
  if (post) return post;
  // Use only metadata already displayed on this message, never another lookup.
  const embeds = parent.flags?.has(MessageFlags.SuppressEmbeds) ? [] : parent.embeds ?? [];
  let linksOnly = Boolean(text);
  for (const value of embeds.flatMap(embed => [embed.description, embed.title])) {
    const preview = excerptText(value ?? '');
    if (preview && !isLinksOnly(preview)) return preview;
    if (preview) linksOnly = true;
  }
  return linksOnly ? 'Shared a link.' : parent.attachments?.size ? 'Shared an attachment.' : UNAVAILABLE;
}

/** Resolve the original sharer and a bounded excerpt from the referenced message. */
export async function findReplyContext(message: Message,
  findRepost?: (id: string) => RepostRecord | undefined): Promise<ReplyContext | undefined> {
  const { messageId, channelId = message.channelId, guildId = message.guildId } = message.reference ?? {};
  if (!messageId) return;
  const botId = message.client?.user?.id;
  const record = findRepost?.(messageId);
  const savedAuthor = record?.replacementId === messageId && record.channelId === channelId && record.guildId === guildId
    ? record.authorId : undefined;
  const knownAuthor = [savedAuthor, message.mentions?.repliedUser?.id]
    .find(id => id && id !== botId && DISCORD_ID.test(id));
  const fallback = { authorId: guildId === message.guildId ? knownAuthor : undefined, excerpt: UNAVAILABLE };
  // A reader here may not be able to read another channel, even when the bot can.
  if (guildId !== message.guildId || channelId !== message.channelId) return fallback;

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const parent = await Promise.race([
      message.fetchReference(),
      new Promise<undefined>(resolve => { timeout = setTimeout(() => resolve(undefined), LOOKUP_TIMEOUT_MS); }),
    ]);
    const authorId = parent?.author?.id;
    if (parent?.id !== messageId || parent.channelId !== channelId || parent.guildId !== guildId ||
        !authorId || !DISCORD_ID.test(authorId)) return fallback;
    // A human or webhook copying a credit line does not become its named author.
    const own = authorId === botId && !parent.webhookId;
    const block = own && parent.flags?.has(MessageFlags.IsComponentsV2) ? blockText(parent) : null;
    const credit = own ? REPOST_CREDIT.exec(block?.lead ?? parent.content) : null;
    // With a credit button, the first text is the sharer's own words, which may imitate a credit line.
    const credited = (own ? creditedSharer(parent) : undefined) ?? credit?.[1];
    return {
      authorId: knownAuthor ?? (authorId !== botId ? authorId : credited !== botId ? credited : undefined),
      excerpt: parentExcerpt(parent, credit, block, Boolean(own && creditedSharer(parent))),
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}
