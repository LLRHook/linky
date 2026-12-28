import { record, count } from './JsonFields';
import { readBoundedJson } from './BoundedJson';
import { X_HANDLE } from './SocialProviders';
import { gifAddress, onHost } from './TweetPanel';
import type { CommentMedia, TopComment, TopCommentLookup } from './TopComment';

const id = (value: unknown): value is string => typeof value === 'string' && /^\d{1,20}$/.test(value);
// X puts the handles a reply answers in front of its words; a reply of only photos or a GIF holds nothing else.
const ADDRESSEES = /^(?:@[A-Za-z0-9_]{1,15}(?:\s+|$))+/;
const MAX_MEDIA = 4;

/** A reply's photos and GIFs from X's own media hosts, in order; a video is left out. */
function replyMedia(value: unknown): CommentMedia[] {
  const all = record(value).all, media: CommentMedia[] = [];
  for (const { type, url: address } of (Array.isArray(all) ? all : []).map(record)) {
    if (typeof address !== 'string' || type !== 'photo' && type !== 'gif') continue;
    const url = type === 'gif' ? gifAddress(address) : onHost(address, 'pbs.twimg.com') ? address : undefined;
    if (url && !media.some(item => item.url === url)) media.push({ type, url });
  }
  return media.slice(0, MAX_MEDIA);
}

/** The most liked direct reply by someone else, newest first on a tie. Unliked and sensitive replies are never picked. */
export function parseXReplies(value: unknown, statusId: string): TopComment | null {
  const body = record(value), status = record(body.status);
  if (status.id !== statusId || !Array.isArray(body.replies)) return null;
  const poster = String(record(status.author).screen_name ?? '').toLowerCase();
  let best: { reply: TopComment; likes: number; time: number } | undefined;
  for (const value of body.replies) {
    const reply = record(value), author = record(reply.author), parent = record(reply.replying_to);
    if (!id(reply.id) || parent.status !== statusId || reply.possibly_sensitive === true ||
        typeof reply.text !== 'string' || reply.text.length > 100_000 ||
        typeof author.name !== 'string' || !author.name.trim() ||
        typeof author.screen_name !== 'string' || !X_HANDLE.test(author.screen_name) ||
        author.screen_name.toLowerCase() === poster ||
        !count(reply.likes) || reply.likes < 1 || !count(reply.created_timestamp)) continue;
    const text = reply.text.replace(ADDRESSEES, '').trim(), media = replyMedia(reply.media);
    if (!text && !media.length || best && (reply.likes < best.likes || reply.likes === best.likes && reply.created_timestamp <= best.time)) continue;
    best = { likes: reply.likes, time: reply.created_timestamp,
      reply: { name: author.name.slice(0, 256), handle: author.screen_name, text: text.slice(0, 501), likes: reply.likes,
        ...(media.length ? { media } : {}) } };
  }
  return best?.reply ?? null;
}

/** Fixed public host only, no cursor, credentials or redirect; bounded memory and concurrent work. */
export function createXReplies(fetchJson: typeof fetch = fetch, now = Date.now): TopCommentLookup {
  const cache = new Map<string, { until: number; reply: TopComment | null }>();
  const pending = new Map<string, Promise<TopComment | null>>();
  return async statusId => {
    if (!id(statusId)) return null;
    const hit = cache.get(statusId);
    if (hit && hit.until > now()) return hit.reply;
    const waiting = pending.get(statusId);
    if (waiting) return waiting;
    if (pending.size >= 8) return null;
    const promise = (async () => {
      let reply: TopComment | null = null, answered = false;
      try {
        const signal = AbortSignal.timeout(5_000);
        const response = await fetchJson(`https://api.fxtwitter.com/2/conversation/${statusId}`,
          { redirect: 'error', credentials: 'omit', signal });
        if (response.ok && !response.redirected) {
          reply = parseXReplies(await readBoundedJson(response, 256 * 1024, signal), statusId);
          answered = true;
        } else await response.body?.cancel();
      } catch { /* Optional enrichment abstains on provider failure. */ }
      cache.delete(statusId);
      if (cache.size >= 100) cache.delete(cache.keys().next().value!);
      cache.set(statusId, { until: now() + (answered ? 300_000 : 30_000), reply });
      return reply;
    })();
    pending.set(statusId, promise);
    try { return await promise; } finally { pending.delete(statusId); }
  };
}
