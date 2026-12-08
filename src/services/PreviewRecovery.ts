import { setTimeout as delay } from 'node:timers/promises';
import type { APIEmbed } from 'discord.js';
import { parsePixivUrl } from './Pixiv';
import { mapLinks, visibleLink } from './LinkTokens';
import { getProviderCandidates, parseSocialUrl, parseProviderUrl, type SocialPlatform, type ProviderCandidate } from './SocialProviders';
import { parseYouTubeUrl } from './YouTube';
import { parseYouTubeCommunityUrl, type PreparedCommunityPost } from './YouTubeCommunity';
import { parseArticleUrl } from './ArticlePreview';
import type { PreparedArticle } from './ArticlePosts';
import type { XSensitivity } from './TweetTranslation';

export interface ExpectedPreview {
  source: string;
  url: string;
  platform: SocialPlatform | 'youtube' | 'articles' | 'pixiv';
  providerId: string;
  /** Source labels survive provider changes; a positive label can never confirm a replacement. */
  sensitivity?: XSensitivity;
  /** A trusted metadata lookup identified this post as a video. */
  requireVideo?: boolean;
  /** Linky hides this post's caption; the media embed must not show it. */
  captionFree?: boolean;
  /** Exact bot-authored card payloads from a verified public metadata lookup. */
  explicitEmbeds?: readonly APIEmbed[];
}

export interface PreviewResult {
  ok: boolean;
  /** Watcher saw an embed on this message, even if it failed identity or disappeared later. */
  previewObserved?: boolean;
  /** Watcher or inspector saw an embed that is not a recognised provider error card for an expected post. */
  nonErrorPreviewObserved?: boolean;
  missing: ExpectedPreview[];
  /** Every unresolved native post has a recognised error card in this snapshot. Never confirmation. */
  providerError?: boolean;
  /** Discord supplied video metadata; this does not establish client playback. */
  videoMetadata: boolean;
  /** Only matching embeds whose URL identifies the attempted provider. Canonical source URLs remain unattributed. */
  attributed?: ExpectedPreview[];
  /** Catalogue names from useful matched embeds, or canonical/unattributed; log-only, never persisted. */
  matchedProviders?: string[];
}

export function expectedPreviews(original: string, rendered: string, communityPosts: readonly PreparedCommunityPost[] = [],
  articles: readonly PreparedArticle[] = []): ExpectedPreview[] {
  const expectations = new Map<string, ExpectedPreview>();
  const renderedPosts = new Map<string, Omit<ExpectedPreview, 'source'>>();
  mapLinks(rendered, (url, position) => {
    if (!visibleLink(rendered, position)) return url;
    const provider = parseProviderUrl(url), identity = provider && previewIdentity(url);
    if (identity) renderedPosts.set(identity, { url, platform: provider.platform, providerId: provider.providerId });
    return url;
  });
  mapLinks(original, (url, position) => {
    if (!visibleLink(original, position)) return url;
    const social = parseSocialUrl(url);
    const youtube = parseYouTubeUrl(url);
    const community = parseYouTubeCommunityUrl(url);
    if (social) {
      const identity = previewIdentity(social.sourceUrl), renderedPost = identity && renderedPosts.get(identity);
      if (renderedPost) expectations.set(social.sourceUrl, { source: social.sourceUrl, ...renderedPost });
    } else if (youtube && rendered.includes(youtube.url)) {
      expectations.set(youtube.url, { source: youtube.url, url: youtube.url, platform: 'youtube', providerId: 'youtube' });
    } else if (community) {
      const prepared = communityPosts.find(post => post.source === community.url);
      if (prepared?.embeds.length) expectations.set(community.url, { source: community.url, url: community.url,
        platform: 'youtube', providerId: 'youtube-community', explicitEmbeds: prepared.embeds });
    } else {
      const pixiv = parsePixivUrl(url);
      const source = pixiv?.url ?? parseArticleUrl(url), prepared = source && articles.find(article => article.source === source);
      if (source && prepared && prepared.embeds.length >= 1 && prepared.embeds[0].url) expectations.set(source, { source,
        url: prepared.embeds[0].url, platform: pixiv ? 'pixiv' : 'articles', providerId: pixiv ? 'pixiv' : 'article-metadata', explicitEmbeds: prepared.embeds });
    }
    return url;
  });
  return [...expectations.values()];
}

export function previewIdentity(raw: string): string | null {
  const community = parseYouTubeCommunityUrl(raw);
  if (community) return `youtube-community:${community.id}`;
  const video = parseYouTubeUrl(raw);
  if (video) return `youtube:${video.id}`;
  const source = parseSocialUrl(raw) ?? parseProviderUrl(raw);
  if (!source) return null;
  const path = source.path.replace(/\/$/, '');
  // Instagram canonicalizes /reels/ to /reel/; usernames can change on TikTok.
  const id = source.postId ?? source.statusId ?? (source.platform === 'instagram' || /\/(?:video|photo)\/\d+$/.test(path)
    ? path.split('/').at(-1) : path);
  return `${source.platform}:${id}`;
}

function providerErrorCard(embed: APIEmbed, expected: ExpectedPreview): boolean {
  const title = embed.title?.trim() ?? '', description = embed.description?.trim() ?? '';
  const errorTitle = /^(?:error(?:\s+\d+)?|not found|temporarily unavailable|(?:tweet|post|video) (?:not found|unavailable|deleted)|something went wrong)$/i;
  const errorText = /^(?:sorry,? (?:that |this )?(?:post|tweet) (?:doesn.t exist|could not be found)|this (?:tweet|post|video) (?:is (?:unavailable|private)|has been deleted)|could not (?:find|load) (?:this |the )?(?:tweet|post|video)|try again later)/i;
  // The service's branded scan-error card is not the requested post, even with a logo/video.
  const scanError = expected.platform === 'x' && /^vxTwitter\s*\/\s*fixvx$/i.test(title) &&
    /^failed to scan your link!(?:\s|$)/i.test(description);
  return errorTitle.test(title) || errorText.test(description) || scanError;
}

/**
 * Discord's component link preview (embed type `components`) has no video, image or thumbnail field.
 * Its one Container lists display components; a Media Gallery item gains a proxy URL and content type
 * only once Discord has fetched it. https://docs.discord.com/developers/link-previews/component-embeds
 */
function componentPreview(embed: APIEmbed): { image: boolean; video: boolean; text: boolean } | null {
  const card = embed as { type?: unknown; components?: unknown };
  if (card.type !== 'components' || !Array.isArray(card.components) || card.components.length !== 1) return null;
  const container = card.components[0] as { type?: unknown; components?: unknown } | null;
  if (!container || typeof container !== 'object' || container.type !== 17 || !Array.isArray(container.components)) return null;
  // Discord allows 40 components and 10 gallery items in one preview.
  const children = (container.components as unknown[]).slice(0, 40)
    .filter((child): child is { type?: unknown; items?: unknown; content?: unknown } => Boolean(child && typeof child === 'object'));
  const fetched = children.filter(child => child.type === 12)
    .flatMap(gallery => Array.isArray(gallery.items) ? (gallery.items as unknown[]).slice(0, 10) : [])
    .map(item => (item as { media?: unknown } | null)?.media as { proxy_url?: unknown; content_type?: unknown; loading_state?: unknown } | null | undefined)
    .flatMap(media => media && typeof media === 'object' && typeof media.proxy_url === 'string' && media.proxy_url &&
      typeof media.content_type === 'string' && (media.loading_state === undefined || media.loading_state === 2)
      ? [media.content_type.toLowerCase()] : []);
  return {
    image: fetched.some(type => type.startsWith('image/')),
    video: fetched.some(type => type.startsWith('video/')),
    // The author line sits in a Section; post text is a Text Display placed directly in the Container.
    text: children.some(child => child.type === 10 && typeof child.content === 'string' && Boolean(child.content.trim())),
  };
}

/** Video metadata from either embed format; this never establishes client playback. */
function hasVideo(embed: APIEmbed): boolean {
  return Boolean(embed.video?.url || componentPreview(embed)?.video);
}

function samePost(embed: APIEmbed, expected: ExpectedPreview): boolean {
  if (!embed.url) return false;
  const observed = previewIdentity(embed.url);
  return observed !== null && observed === previewIdentity(expected.url);
}

function matches(embed: APIEmbed, expected: ExpectedPreview): boolean {
  if (expected.sensitivity === 'sensitive') return false;
  if (expected.explicitEmbeds || !samePost(embed, expected)) return false;
  const card = componentPreview(embed);
  if (expected.captionFree && (card ? card.text : embed.description?.trim())) return false;
  if (providerErrorCard(embed, expected)) return false;
  const media = hasVideo(embed) || Boolean(embed.image?.url || embed.thumbnail?.url || card?.image);
  const source = parseSocialUrl(expected.source);
  const videoPost = expected.requireVideo || expected.platform === 'youtube' || expected.platform === 'twitch' ||
    expected.platform === 'facebook' ||
    (source?.platform === 'x' && /\/video\/[1-4]\/?$/.test(source.path)) ||
    (source?.platform === 'instagram' && /^\/reels?\//.test(source.path)) ||
    (source?.platform === 'tiktok' && /\/video\//.test(source.path));
  if (videoPost) return hasVideo(embed);
  return media || (['x', 'bluesky', 'reddit'].includes(expected.platform) &&
    Boolean(embed.description?.trim() && (embed.title?.trim() || embed.author?.name?.trim())));
}

function matchesExpectation(embeds: readonly APIEmbed[], expected: ExpectedPreview): boolean {
  if (expected.sensitivity === 'sensitive') return false;
  if (!expected.explicitEmbeds) return embeds.some(embed => matches(embed, expected));
  if (expected.platform === 'pixiv') return matchesPixiv(embeds, expected);
  if (expected.platform === 'articles') return matchesArticle(embeds, expected);
  const source = parseYouTubeCommunityUrl(expected.source), cards = expected.explicitEmbeds;
  if (!source || expected.url !== source.url || expected.providerId !== 'youtube-community' ||
      cards.length < 1 || cards.length > 10) return false;
  const observed = embeds.filter(embed => embed.url && previewIdentity(embed.url) === `youtube-community:${source.id}`);
  return observed.length === cards.length && cards.every((card, index) => {
    const actual = observed[index];
    return card.url === source.url && actual.url === card.url && (!actual.type || actual.type === 'rich') &&
      actual.title === card.title && actual.description === card.description &&
      actual.author?.name === card.author?.name && actual.author?.url === card.author?.url &&
      actual.image?.url === card.image?.url && !actual.video && !actual.thumbnail && !actual.fields?.length;
  });
}

/** Discord may normalize an embed timestamp while retaining the same instant. */
function sameTimestamp(actual: string | undefined, expected: string | undefined): boolean {
  if (actual === expected) return true;
  return Boolean(actual && expected && Number.isFinite(Date.parse(expected)) && Date.parse(actual) === Date.parse(expected));
}

/** An `attachment://name` card image becomes the message's own Discord CDN address for that upload. */
function sameMedia(actual: string | undefined, expected: string | undefined): boolean {
  if (actual === expected) return true;
  const name = expected?.startsWith('attachment://') ? expected.slice('attachment://'.length) : '';
  if (!actual || !/^[a-z0-9-]{1,80}\.[a-z]{3,4}$/.test(name)) return false;
  try {
    const url = new URL(actual);
    return url.protocol === 'https:' && ['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname) &&
      !url.port && !/:\d+$/.test(actual.split('/')[2] ?? '') && !url.username && !url.password &&
      /^\/(?:ephemeral-attachments|attachments)\/\d{17,20}\/\d{17,20}\/[^/]+$/.test(url.pathname) && url.pathname.endsWith(`/${name}`);
  } catch { return false; }
}

function matchesPixiv(embeds: readonly APIEmbed[], expected: ExpectedPreview): boolean {
  const cards = expected.explicitEmbeds, link = parsePixivUrl(expected.source);
  if (!link || expected.url !== link.url || expected.providerId !== 'pixiv' || !cards?.length || cards.length > 4) return false;
  const observed = embeds.filter(embed => embed.url === link.url);
  return observed.length === cards.length && cards.every((card, index) => {
    const actual = observed[index];
    return card.url === link.url && !!card.image?.url && actual.url === card.url && (!actual.type || actual.type === 'rich') &&
      actual.title === card.title && actual.description === card.description && actual.image?.url === card.image.url &&
      actual.author?.name === card.author?.name && actual.author?.url === card.author?.url &&
      actual.footer?.text === card.footer?.text && !actual.video && !actual.thumbnail && !actual.fields?.length;
  });
}

function matchesArticle(embeds: readonly APIEmbed[], expected: ExpectedPreview): boolean {
  const cards = expected.explicitEmbeds;
  if (expected.providerId !== 'article-metadata' || !parseArticleUrl(expected.source) ||
      !parseArticleUrl(expected.url) || cards?.length !== 1) return false;
  const card = cards[0];
  if (card.url !== expected.url || !card.title?.trim()) return false;
  const observed = embeds.filter(embed => embed.url === expected.url);
  if (observed.length !== 1) return false;
  const actual = observed[0];
  return (!actual.type || actual.type === 'rich') && actual.title === card.title &&
    actual.description === card.description && actual.color === card.color &&
    actual.author?.name === card.author?.name && actual.author?.url === card.author?.url &&
    sameMedia(actual.author?.icon_url, card.author?.icon_url) && sameMedia(actual.image?.url, card.image?.url) &&
    actual.footer?.text === card.footer?.text && actual.footer?.icon_url === card.footer?.icon_url &&
    sameTimestamp(actual.timestamp, card.timestamp) && !actual.video && !actual.thumbnail &&
    !actual.fields?.length && !actual.provider;
}

export function inspectPreviews(embeds: readonly APIEmbed[], expected: readonly ExpectedPreview[]): PreviewResult {
  const missing = expected.filter(item => !matchesExpectation(embeds, item));
  const matchedProviders = expected.filter(item => !missing.includes(item)).map(item => {
    const embed = embeds.find(embed => matches(embed, item));
    if (!embed?.url) return 'unattributed';
    return parseProviderUrl(embed.url)?.providerId ??
      (parseSocialUrl(embed.url) || parseYouTubeUrl(embed.url) ? 'canonical' : 'unattributed');
  });
  const isExpectedErrorCard = (embed: APIEmbed) => missing.some(item =>
    samePost(embed, item) && providerErrorCard(embed, item) &&
    parseProviderUrl(embed.url!)?.providerId === item.providerId);
  const nonErrorPreviewObserved = embeds.some(embed => !isExpectedErrorCard(embed));
  return {
    ok: expected.length > 0 && missing.length === 0,
    missing,
    ...(matchedProviders.length ? { matchedProviders } : {}),
    ...(nonErrorPreviewObserved ? { nonErrorPreviewObserved: true } : {}),
    ...(missing.length > 0 && missing.every(item =>
      embeds.some(embed => samePost(embed, item) && providerErrorCard(embed, item) &&
        parseProviderUrl(embed.url!)?.providerId === item.providerId)) ? { providerError: true } : {}),
    videoMetadata: embeds.some(embed => hasVideo(embed) && expected.some(item => matches(embed, item))),
    attributed: expected.filter(item => embeds.some(embed => embed.type !== 'rich' && matches(embed, item) &&
      (parseProviderUrl(embed.url!)?.providerId === item.providerId || (item.providerId === 'youtube' && parseYouTubeUrl(embed.url!) !== null)))),
  };
}

/** What a preview check reads: the published embeds, and a fresh read of the same message. */
export interface PublishedPreview {
  embeds: readonly { toJSON(): APIEmbed }[];
  fetch(force?: boolean): Promise<{ readonly embeds: readonly { toJSON(): APIEmbed }[] }>;
}

/** Combine native media evidence with exact authored cards for both delivery entry points. */
export async function verifyPublishedPreviews(message: PublishedPreview, expected: readonly ExpectedPreview[], {
  verifyNative, contentVerified = false,
}: { verifyNative: (expected: readonly ExpectedPreview[]) => Promise<PreviewResult>; contentVerified?: boolean }): Promise<PreviewResult> {
  if (expected.some(item => item.sensitivity === 'sensitive')) return inspectPreviews([], expected);
  const native = expected.filter(item => !item.explicitEmbeds), explicit = expected.filter(item => item.explicitEmbeds);
  const observed = native.length ? await verifyNative(native)
    : { ok: explicit.length > 0 || contentVerified, missing: [], videoMetadata: false };
  const latest = explicit.length && native.length ? await message.fetch(true).catch(() => null) : message;
  const cards = explicit.length ? inspectPreviews(latest?.embeds.map(embed => embed.toJSON()) ?? [], explicit)
    : { ok: true, missing: [], videoMetadata: false };
  const matchedProviders = [...observed.matchedProviders ?? [], ...cards.matchedProviders ?? []];
  return { ...observed, ok: observed.ok && cards.ok, missing: [...observed.missing, ...cards.missing],
    ...(matchedProviders.length ? { matchedProviders } : {}) };
}

/** A bounded wait for Discord's asynchronously generated embeds, never a playback claim. */
export async function waitForPreviews(message: PublishedPreview, expected: readonly ExpectedPreview[],
  { intervals = [1_000, 2_000, 3_000], sleep = delay }: {
    intervals?: readonly number[]; sleep?: (ms: number) => Promise<unknown>;
  } = {}): Promise<PreviewResult> {
  if (expected.some(item => item.sensitivity === 'sensitive')) return inspectPreviews([], expected);
  let current: { readonly embeds: PublishedPreview['embeds'] } = message;
  let result = inspectPreviews(current.embeds.map(embed => embed.toJSON()), expected);
  for (const ms of intervals) {
    if (result.ok || result.providerError) break;
    await sleep(ms);
    current = await message.fetch(true);
    result = inspectPreviews(current.embeds.map(embed => embed.toJSON()), expected);
  }
  return result;
}

export function nextProviderContent(content: string, missing: readonly ExpectedPreview[], attempted: Set<string>,
  orderCandidates: (candidates: readonly ProviderCandidate[], item: ExpectedPreview) => readonly ProviderCandidate[] = candidates => candidates): string {
  let next = content;
  const blocked = new Set(missing.filter(item => item.sensitivity === 'sensitive').map(item => previewIdentity(item.source)));
  for (const item of missing) {
    if (blocked.has(previewIdentity(item.source))) {
      next = mapLinks(next, (url, position) => visibleLink(next, position) && previewIdentity(url) === previewIdentity(item.source) ? `<${item.source}>` : url);
      continue;
    }
    attempted.add(`${item.source}:${item.providerId}`);
    const candidates = getProviderCandidates(item.source, { captionFree: item.captionFree });
    const candidate = orderCandidates(candidates, item)
      .filter(candidate => candidates.some(known => known.providerId === candidate.providerId && known.url === candidate.url))
      .find(candidate => !attempted.has(`${item.source}:${candidate.providerId}`));
    if (!candidate) continue;
    attempted.add(`${item.source}:${candidate.providerId}`);
    next = mapLinks(next, url => url === item.url ? candidate.url : url);
  }
  return next;
}

/** Coarse process-local observations, containing no server IDs, links, or message text. */
export class PreviewHealth {
  private observations = new Map<string, { succeeded: number; failed: number; checkedAt: number; lastSucceeded: boolean }>();

  record(expected: readonly ExpectedPreview[], result: PreviewResult): void {
    for (const item of expected) {
      if (item.explicitEmbeds) continue;
      const old = this.observations.get(item.providerId) ?? { succeeded: 0, failed: 0, checkedAt: 0, lastSucceeded: false };
      const passed = !result.missing.some(missing => missing.source === item.source);
      if (passed && !(result.attributed ?? []).some(observed => observed.source === item.source && observed.providerId === item.providerId)) continue;
      this.observations.set(item.providerId, { succeeded: old.succeeded + Number(passed), failed: old.failed + Number(!passed),
        checkedAt: Date.now(), lastSucceeded: passed });
    }
  }

  describe(link: string): string {
    if (parseYouTubeCommunityUrl(link)) return 'YouTube community image and text posts use verified public post data and Linky-authored cards. No video playback or counts are inferred.';
    if (parseArticleUrl(link)) return 'Public articles use publisher metadata in Linky-authored cards. Blocked Telegraph links use Bing News’s entry for the exact article, or a card labelled Title from URL. Public PDFs get a document card that labels where its title came from. A confirmed card does not verify article content or availability.';
    const candidates = getProviderCandidates(link);
    if (!candidates.length && parseYouTubeUrl(link)) return 'YouTube uses its native video preview. Counts depend on the YouTube API.';
    return candidates.map(candidate => {
      const observation = this.observations.get(candidate.providerId);
      return !observation || Date.now() - observation.checkedAt > 15 * 60_000
        ? `${candidate.providerId}: no recent Discord preview observation.`
        : `${candidate.providerId}: the last Discord preview check ${observation.lastSucceeded ? 'passed' : 'failed; that post may be unavailable'}.`;
    }).join('\n') + '\nA preview check does not confirm video playback.';
  }
}
