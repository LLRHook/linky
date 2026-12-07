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

/**
 * Resolve labels before any publication or media preparation, for all visible X posts (including multi-link and
 * untranslated deliveries). Each adapter is read once; these snapshots also supply the panel and captions. A positive
 * result is sticky for this delivery, and cannot be lost to an unsupported panel or a later native fallback.
 */
export async function prepareTweetDelivery(content: string, sources: TweetSources, translate: boolean) {
  const ids = new Set<string>();
  const sourceUrls = new Set<string>();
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
  const sensitivity = new Map<string, XSensitivity>();
  await Promise.all([...ids].map(async id => {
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
  }));
  const blocked = [...sensitivity.values()].includes('sensitive');
  return {
    blocked, sensitivity, sourceUrls: [...sourceUrls],
    lookupTweet: sources.lookupTweetStatus || sources.lookupTweet
      ? async (id: string) => blocked ? null : posts.get(id) ?? null : undefined,
    translateTweet: translate && (sources.lookupTweetStatus || sources.translateTweet)
      ? async (id: string) => blocked ? null : translations.get(id) ?? null : undefined,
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
