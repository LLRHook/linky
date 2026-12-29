import type { BlueskyLookup, BlueskyPost, BlueskyResult } from './BlueskyPost';
import { mapLinks, visibleLink } from './LinkTokens';
import { parseSocialUrl } from './SocialProviders';

export interface BlueskyDeliverySnapshot {
  /** Why nothing may be published: a known label, or a post that could not be checked. */
  blocked?: 'restricted' | 'unverified';
  /** Canonical source URLs of the posts behind that reason only. */
  blockedUrls: string[];
  /** The posts already read for this delivery; it never sends another request. */
  lookupBluesky: (postId: string) => Promise<BlueskyPost | null>;
}

// Leave headroom below the shared lookup's eight-flight capacity.
const LOOKUP_CONCURRENCY = 4;
/** A message with more posts is withheld without reading any of them. */
export const MAX_BLUESKY_POSTS = 10;
/** One limit for all of a delivery's posts; those not read by then are unverified. */
export const BLUESKY_CHECK_TIMEOUT = 20_000;
const MAX_NOTICE_URLS = 3;

/** Canonical source URLs of the visible Bluesky posts, by identity. */
function blueskySources(content: string): Map<string, string> {
  const sources = new Map<string, string>();
  mapLinks(content, (url, position) => {
    const source = parseSocialUrl(url);
    if (source?.platform === 'bluesky' && source.postId && visibleLink(content, position) && !sources.has(source.postId)) {
      // A fragment is not part of the identity, and its length has no limit.
      sources.set(source.postId, `https://bsky.app${source.path}`);
    }
    return url;
  });
  return sources;
}

export const hasBlueskyPosts = (content: string): boolean => blueskySources(content).size > 0;

/**
 * Read every visible Bluesky post once, before any media preparation, and again right before each publication. One post
 * that is restricted or cannot be verified blocks the whole delivery, so no fixer card can publish it; without a lookup
 * nothing is verified. A repeated check is answered by the shared lookup's cache while that is current.
 */
export async function prepareBlueskyDelivery(content: string, lookup: BlueskyLookup | undefined): Promise<BlueskyDeliverySnapshot> {
  const sources = blueskySources(content);
  const results = new Map<string, BlueskyResult>();
  const pending = [...sources.keys()];
  if (!lookup || pending.length > MAX_BLUESKY_POSTS) for (const id of pending.splice(0)) results.set(id, null);
  let cursor = 0, stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
  if (pending.length) {
    const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), BLUESKY_CHECK_TIMEOUT); });
    try {
      await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, pending.length) }, async () => {
        // One blocked post already decides the delivery.
        while (cursor < pending.length && !stopped) {
          const id = pending[cursor++];
          const result = await Promise.race([Promise.resolve().then(() => lookup!(id)).catch(() => null), deadline]) ?? null;
          results.set(id, result);
          if (!result || result === 'restricted') stopped = true;
        }
      }));
    } finally { clearTimeout(timer); }
  }
  const urls = (value: BlueskyResult) => [...results].filter(([, result]) => result === value).map(([id]) => sources.get(id)!);
  const restricted = urls('restricted'), unverified = urls(null);
  const blocked = restricted.length ? 'restricted' : unverified.length ? 'unverified' : undefined;
  return { ...(blocked ? { blocked } : {}), blockedUrls: restricted.length ? restricted : unverified,
    lookupBluesky: async id => {
      const result = blocked ? null : results.get(id);
      return result && typeof result !== 'string' ? result : null;
    } };
}

/** The quiet result of a withheld /fix: at most three canonical, suppressed links, always within one message. */
export function withheldBlueskyNotice({ blocked, blockedUrls }: BlueskyDeliverySnapshot): string {
  const more = blockedUrls.length - MAX_NOTICE_URLS;
  return [blocked === 'restricted'
    ? 'Linky withheld the preview because a Bluesky post, its author or a post it quotes has a content label. The original is unchanged.'
    : 'Linky withheld the preview because it could not check a Bluesky post for content labels. The original is unchanged; try again in a minute.',
  ...blockedUrls.slice(0, MAX_NOTICE_URLS).map(url => `<${url}>`), ...(more > 0 ? [`and ${more} more`] : [])].join('\n');
}
