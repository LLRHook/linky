import { linkedInPermalink, parseLinkedInPost } from './LinkedIn';
import { record } from './JsonFields';
import type { TopComment } from './TopComment';

/** The most liked usable comment on the post's public page; LinkedIn's own order decides a tie. */
export function parseLinkedInComments(json: readonly unknown[], ogUrl: string | undefined): TopComment | null {
  const post = parseLinkedInPost(json, ogUrl);
  if (!post) return null;
  const item = json.slice(0, 8).map(record).find(entry => typeof entry['@context'] === 'string' && /^https?:\/\/schema\.org\/?$/.test(entry['@context']) &&
    ['VideoObject', 'SocialMediaPosting'].includes(typeof entry['@type'] === 'string' ? entry['@type'] : '') && linkedInPermalink(entry['@id']) === post.url);
  if (!Array.isArray(item?.comment)) return null;
  let best: TopComment & { likes: number } | undefined;
  for (const value of item.comment) {
    const comment = record(value), author = record(item['@type'] === 'VideoObject' ? comment.creator : comment.author);
    const likes = (Array.isArray(comment.interactionStatistic) ? comment.interactionStatistic : [comment.interactionStatistic]).map(record)
      .find(entry => typeof entry.interactionType === 'string' && /^https?:\/\/schema\.org\/LikeAction$/.test(entry.interactionType))?.userInteractionCount;
    if (comment['@type'] !== 'Comment' || author['@type'] !== 'Person' || typeof author.name !== 'string' ||
        !author.name.trim() || author.name.length > 300 || typeof comment.text !== 'string' || !comment.text.trim() ||
        comment.text.length > 3000 || typeof likes !== 'number' || !Number.isSafeInteger(likes) || likes < 0) continue;
    if (!best || likes > best.likes) best = { name: author.name, text: comment.text.slice(0, 501), likes };
  }
  return best ?? null;
}
