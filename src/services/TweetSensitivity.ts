import { mapLinks, visibleLink } from './LinkTokens';
import { parseSocialUrl } from './SocialProviders';
import type { ExpectedPreview } from './PreviewRecovery';
import { mergeSensitivity, tweetSensitivity, type TweetLookup, type TweetStatusLookup,
  type TweetTranslation, type XSensitivity } from './TweetTranslation';

export interface TweetSources {
  lookupTweetStatus?: TweetStatusLookup;
  lookupTweet?: TweetLookup;
  translateTweet?: (id: string) => Promise<TweetTranslation | null>;
}

export interface TweetDeliverySnapshot {
  blocked: boolean;
  sensitivity: ReadonlyMap<string, XSensitivity>;
  sourceUrls: string[];
  lookupTweet?: (id: string) => Promise<TweetTranslation | null>;
  translateTweet?: (id: string) => Promise<TweetTranslation | null>;
}

// Leave headroom below the shared status adapter's eight-flight capacity.
const STATUS_CONCURRENCY = 4;

/**
 * Resolve labels before any publication or media preparation, for all visible X posts (including multi-link and
 * untranslated deliveries). Each adapter is read once; these snapshots also supply the panel and captions. A positive
 * result is sticky for this delivery, and cannot be lost to an unsupported panel or a later native fallback.
 */
export async function prepareTweetDelivery(content: string, sources: TweetSources, translate: boolean,
  previous?: TweetDeliverySnapshot): Promise<TweetDeliverySnapshot> {
  const ids = new Set<string>();
  const sourceUrls = new Set<string>(previous?.sourceUrls);
  mapLinks(content, (url, position) => {
    const source = parseSocialUrl(url);
    if (source?.platform === 'x' && source.statusId && visibleLink(content, position)) {
      ids.add(source.statusId);
      sourceUrls.add(source.sourceUrl);
    }
    return url;
  });
  const posts = new Map<string, TweetTranslation | null>();
  const translations = new Map<string, TweetTranslation | null>();
  // Extend the original delivery decision without re-reading or downgrading any checked ID.
  const sensitivity = new Map<string, XSensitivity>(previous?.sensitivity);
  const pendingIds = [...ids].filter(id => !sensitivity.has(id));
  let cursor = 0;
  const check = async (id: string) => {
    if (sources.lookupTweetStatus) {
      const status = await sources.lookupTweetStatus(id, { translate }).catch(() => null);
      posts.set(id, status?.post ?? null);
      translations.set(id, status?.translation ?? null);
      sensitivity.set(id, mergeSensitivity(status?.sensitivity ?? 'unknown', tweetSensitivity(status?.post ?? null),
        tweetSensitivity(status?.translation ?? null)));
    } else {
      const post = await sources.lookupTweet?.(id, { translate }).catch(() => null) ?? null;
      const translation = translate ? await sources.translateTweet?.(id).catch(() => null) ?? null : null;
      posts.set(id, post);
      translations.set(id, translation);
      sensitivity.set(id, mergeSensitivity(tweetSensitivity(post), tweetSensitivity(translation)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(STATUS_CONCURRENCY, pendingIds.length) }, async () => {
    while (cursor < pendingIds.length) await check(pendingIds[cursor++]);
  }));
  const blocked = previous?.blocked === true || [...sensitivity.values()].includes('sensitive');
  return {
    blocked, sensitivity, sourceUrls: [...sourceUrls],
    lookupTweet: sources.lookupTweetStatus || sources.lookupTweet || previous?.lookupTweet
      ? async (id: string) => {
        if (blocked) return null;
        return posts.has(id) ? posts.get(id) ?? null : await previous?.lookupTweet?.(id) ?? null;
      } : undefined,
    translateTweet: translate && (sources.lookupTweetStatus || sources.translateTweet || previous?.translateTweet)
      ? async (id: string) => {
        if (blocked) return null;
        return translations.has(id) ? translations.get(id) ?? null : await previous?.translateTweet?.(id) ?? null;
      } : undefined,
  };
}

/** Only canonical supported source URLs, already validated by the caller, are included in this quiet result. */
export function sensitiveTweetNotice(sources: readonly string[]): string {
  return 'Linky withheld the preview because the post is marked sensitive by its source provider. The original is unchanged.\n' +
    sources.map(source => `<${source}>`).join('\n');
}

export function withTweetSensitivity(expected: ExpectedPreview[], labels: ReadonlyMap<string, XSensitivity>): ExpectedPreview[] {
  return expected.map(item => {
    const source = parseSocialUrl(item.source);
    return source?.platform === 'x' ? { ...item, sensitivity: labels.get(source.statusId ?? '') ?? 'unknown' } : item;
  });
}
