import { record, count, labelled } from './JsonFields';
import { readBoundedJson } from './BoundedJson';
import { BLUESKY_APPVIEW, parseBlueskyAuthor, parseBlueskyPostUri, parsePostId } from './BlueskyPost';
import { blueskyActor } from './SocialProviders';
import type { TopComment, TopCommentLookup } from './TopComment';

const VIEW = 'app.bsky.feed.defs#threadViewPost';

/**
 * The most liked public direct reply by someone else, newest first on a tie. The anchor's identity is checked apart
 * from its embeds; hidden, labelled, blocked and unliked replies are never picked.
 */
export function parseBlueskyReplies(value: unknown, postId: string): TopComment | null {
  const requested = parsePostId(postId);
  if (!requested) return null;
  const thread = record(record(value).thread), post = record(thread.post), author = record(post.author);
  const anchor = parseBlueskyPostUri(post.uri), parsedAuthor = parseBlueskyAuthor(post.author);
  if (thread.$type !== VIEW || !anchor || anchor.rkey !== requested.rkey || anchor.actor !== author.did ||
      !anchor.actor.startsWith('did:') || (requested.actor.startsWith('did:') ? requested.actor !== author.did : requested.actor !== parsedAuthor?.handle) ||
      !parsedAuthor || labelled(post.labels) || labelled(author.labels) ||
      labelled(record(post.record).labels) || !Array.isArray(thread.replies)) return null;
  // AppView also returns the root gate at the top level when the anchor itself is a reply.
  const gates = [record(record(post.threadgate).record).hiddenReplies, record(record(record(value).threadgate).record).hiddenReplies];
  if (gates.some(hidden => hidden !== undefined && !Array.isArray(hidden))) return null;
  const hidden = new Set(gates.flatMap(value => Array.isArray(value) ? value : []));
  let best: { reply: TopComment; likes: number; time: number } | undefined;
  for (const value of thread.replies) {
    const entry = record(value), reply = record(entry.post), writer = record(reply.author), words = record(reply.record);
    const identity = parseBlueskyPostUri(reply.uri);
    const created = typeof words.createdAt === 'string' ? Date.parse(words.createdAt) : NaN;
    const indexed = typeof reply.indexedAt === 'string' ? Date.parse(reply.indexedAt) : NaN;
    // An author can date a reply in the future; the index time bounds it.
    const time = Math.min(created, Number.isFinite(indexed) ? indexed : created);
    if (entry.$type !== VIEW || !identity || identity.actor !== writer.did || !identity.actor.startsWith('did:') ||
        writer.did === author.did ||
        record(record(words.reply).parent).uri !== post.uri || hidden.has(reply.uri) ||
        labelled(reply.labels) || labelled(writer.labels) || labelled(words.labels) ||
        typeof writer.handle !== 'string' || blueskyActor(writer.handle) !== writer.handle || writer.handle === 'handle.invalid' ||
        typeof words.text !== 'string' || !words.text.trim() || words.text.length > 100_000 ||
        !count(reply.likeCount) || reply.likeCount < 1 || !Number.isFinite(time) || time < 0) continue;
    if (best && (reply.likeCount < best.likes || reply.likeCount === best.likes && time <= best.time)) continue;
    best = { likes: reply.likeCount, time, reply: {
      name: typeof writer.displayName === 'string' && writer.displayName.trim() ? writer.displayName.slice(0, 256) : writer.handle,
      handle: writer.handle, text: words.text.slice(0, 501), likes: reply.likeCount } };
  }
  return best?.reply ?? null;
}

/** One bounded anonymous public request, coalesced and cached independently of post previews. */
export function createBlueskyReplies(fetchJson: typeof fetch = fetch, now = Date.now): TopCommentLookup {
  const cache = new Map<string, { until: number; reply: TopComment | null }>();
  const pending = new Map<string, Promise<TopComment | null>>();
  return async postId => {
    const identity = parsePostId(postId);
    if (!identity) return null;
    const hit = cache.get(postId);
    if (hit && hit.until > now()) return hit.reply;
    const waiting = pending.get(postId);
    if (waiting) return waiting;
    if (pending.size >= 8) return null;
    const promise = (async () => {
      let reply: TopComment | null = null, answered = false;
      try {
        const signal = AbortSignal.timeout(5_000);
        const uri = `at://${identity.actor}/app.bsky.feed.post/${identity.rkey}`;
        const response = await fetchJson(`${BLUESKY_APPVIEW}/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=1&parentHeight=0`,
          { signal, redirect: 'error', credentials: 'omit' });
        if (response.ok && !response.redirected) {
          reply = parseBlueskyReplies(await readBoundedJson(response, 1024 * 1024, signal), postId);
          answered = true;
        } else await response.body?.cancel();
      } catch { /* Optional enrichment abstains; a very large thread exceeds the byte limit. */ }
      cache.delete(postId);
      if (cache.size >= 100) cache.delete(cache.keys().next().value!);
      cache.set(postId, { until: now() + (answered ? 300_000 : 30_000), reply });
      return reply;
    })();
    pending.set(postId, promise);
    try { return await promise; } finally { pending.delete(postId); }
  };
}
