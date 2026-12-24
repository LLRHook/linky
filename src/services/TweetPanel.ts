import { ComponentType, type APIMessageTopLevelComponent } from 'discord.js';
import { galleryItems, type MediaMessage } from './MediaWatch';
import { escapeAuthorText } from './MaskedLink';
import { mapLinks } from './LinkTokens';
import type { TweetMedia, TweetTranslation } from './TweetTranslation';
import { tweetSensitivity } from './TweetTranslation';

// Discord's limit for all text displays in one Components V2 message, and for one gallery.
export const MAX_COMPONENT_TEXT = 4000;
export const MAX_GALLERY_ITEMS = 10;
// Videos at or above 3 minutes (or non-MP4 HLS-only streams) may exceed Discord's media-proxy ceiling and are
// eligible for an honest pbs.twimg.com poster-thumbnail fallback block when inline playback cannot be confirmed.
export const LONG_VIDEO_SECONDS = 180;
const MEDIA_HOSTS: Record<TweetMedia['type'], string> = { photo: 'pbs.twimg.com', video: 'video.twimg.com', gif: 'video.twimg.com' };

function parts(tweet: TweetTranslation): TweetTranslation[] {
  return [tweet, ...(tweet.quote ? parts(tweet.quote) : [])];
}

function onHost(url: string, host: string): boolean {
  try {
    const address = new URL(url);
    return address.protocol === 'https:' && address.hostname === host && !address.port && !address.username && !address.password;
  } catch { return false; }
}

/** A gallery plays a video or GIF only from a file Discord can fetch; an HLS playlist is not one. */
const playable = (item: TweetMedia): boolean => item.type === 'photo' || /\.mp4$/i.test(new URL(item.url).pathname);

/**
 * Every photo and video of a post and its quotes, when all of it can be shown from X's own media hosts in one gallery.
 * Empty for a post without media, unless it holds something only the native card shows (an X Article or community note).
 * Null when any media-bearing part lacks its media list, uses another host or a non-MP4 video, or the set does not fit.
 */
export function tweetPanelMedia(tweet: TweetTranslation): TweetMedia[] | null {
  if (tweetSensitivity(tweet) === 'sensitive') return null;
  const media: TweetMedia[] = [];
  for (const part of parts(tweet)) {
    if (part.hasMedia && !part.media?.length) return null;
    for (const item of part.media ?? []) {
      if (!onHost(item.url, MEDIA_HOSTS[item.type]) || !playable(item)) return null;
      if (!media.some(existing => existing.url === item.url)) media.push(item);
    }
  }
  if (!media.length && parts(tweet).some(part => part.nativeOnly)) return null;
  return media.length <= MAX_GALLERY_ITEMS ? media : null;
}

/**
 * The sharer's own words around a lone post link, without that link; the block shows the post itself.
 * A masked link and punctuation ending at the link go with it; the words on either side keep one space.
 */
export function panelLead(content: string): string {
  const link = '\u0000';
  return mapLinks(content.replaceAll(link, ''), () => link)
    .replace(/\[[^\]\n]*\]\(\u0000\)/g, link)
    .replace(/\u0000[.,!?;:]+(?=\s|$)/g, link)
    .replace(/^[ \t]*\u0000[ \t]*|[ \t]*\u0000[ \t]*$/gm, '')
    .replace(/[ \t]*\u0000[ \t]*/g, ' ')
    .split('\n').map(line => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function heading(part: TweetTranslation, quoted: boolean): string {
  const name = `**${escapeAuthorText(Array.from(part.author.name).slice(0, 100).join(''))}**`;
  const target = part.url ? `(<${part.url}>)` : '';
  const handle = part.author.handle ? `@${escapeAuthorText(part.author.handle)}` : '';
  const author = `${name}${handle ? ` ${handle}` : ''}`;
  const linked = target ? `${author} [Post]${target}` : author;
  return quoted ? `Quoting ${linked}` : linked;
}

function partText(part: TweetTranslation, quoted: boolean): string {
  const parent = !quoted && part.replyingTo ? [`-# Replying to @${escapeAuthorText(part.replyingTo)}`] : [];
  const lines = [heading(part, quoted), ...parent, ...(part.text ? part.text.split('\n') : [])];
  if (part.language && part.language !== 'English') lines.push(`-# Translated from ${part.language}`);
  return quoted ? lines.map(line => `> ${line}`).join('\n') : lines.join('\n');
}

const compactCount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const statCount = (value: number, singular: string, plural: string): string =>
  `${compactCount.format(value)} ${value === 1 ? singular : plural}`;

/** Compact engagement counts for an X post (likes, reposts, replies, views), or null when none were reported. */
export function formatTweetStatCounts(tweet: TweetTranslation): string | null {
  const counts = [
    tweet.likes !== undefined ? statCount(tweet.likes, 'like', 'likes') : '',
    tweet.reposts !== undefined ? statCount(tweet.reposts, 'repost', 'reposts') : '',
    tweet.replies !== undefined ? statCount(tweet.replies, 'reply', 'replies') : '',
    tweet.views !== undefined ? statCount(tweet.views, 'view', 'views') : '',
  ].filter(Boolean);
  return counts.length ? counts.join(' · ') : null;
}

/** Subtext footer line with engagement counts and post date for a Components V2 X post block. */
export function formatTweetStats(tweet: TweetTranslation): string | null {
  const counts = formatTweetStatCounts(tweet);
  const date = tweet.createdAt !== undefined ? `<t:${tweet.createdAt}:d>` : '';
  const parts = [counts ?? '', date].filter(Boolean);
  return parts.length ? `-# ${parts.join(' · ')}` : null;
}

/**
 * One post as a single Components V2 block: an optional lead line (the sharer credit), then a container holding the
 * author, the post text, each quoted post's text (translated parts labelled), any photos and videos, and engagement stats.
 * Null when the media cannot be shown from X's hosts or the text does not fit.
 */
export function tweetPanelComponents(tweet: TweetTranslation, lead: string,
  controls: APIMessageTopLevelComponent[] = []): APIMessageTopLevelComponent[] | null {
  const media = tweetPanelMedia(tweet);
  if (!media) return null;
  const [post, ...quotes] = parts(tweet);
  const body = partText(post, false);
  const quoted = quotes.map(part => partText(part, true));
  const coreLength = lead.length + body.length + quoted.reduce((total, text) => total + text.length, 0);
  if (coreLength > MAX_COMPONENT_TEXT) return null;
  const rawStats = formatTweetStats(post);
  const stats = rawStats && coreLength + rawStats.length <= MAX_COMPONENT_TEXT ? rawStats : null;
  const text = { type: ComponentType.TextDisplay as const, content: body };
  const icon = post.author.icon_url && onHost(post.author.icon_url, 'pbs.twimg.com') ? post.author.icon_url : undefined;
  return [
    ...(lead ? [{ type: ComponentType.TextDisplay as const, content: lead }] : []),
    { type: ComponentType.Container, accent_color: 0x637dff, components: [
      icon ? { type: ComponentType.Section, components: [text],
        accessory: { type: ComponentType.Thumbnail, media: { url: icon } } } : text,
      ...quoted.map(content => ({ type: ComponentType.TextDisplay as const, content })),
      ...(media.length ? [{ type: ComponentType.MediaGallery as const, items: media.map(item => ({ media: { url: item.url },
        description: item.type === 'photo' ? 'Photo from the post.' : 'Video from the post.' })) }] : []),
      ...(stats ? [{ type: ComponentType.TextDisplay as const, content: stats }] : []),
    ] },
    ...controls,
  ];
}

export function formatVideoDuration(seconds: number): string {
  const total = Math.max(1, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

export interface PosterFallbackPanel {
  components: APIMessageTopLevelComponent[];
  media: TweetMedia[];
}

const isLongOrUnplayableVideo = (item: TweetMedia): boolean =>
  item.type === 'video' && ((item.duration ?? 0) >= LONG_VIDEO_SECONDS || !playable(item));

/**
 * Fallback Components V2 block for a post whose long (>= 3 min) or non-MP4 X video cannot play inline in Discord:
 * renders the post text and pbs.twimg.com poster thumbnails with an explicit duration note pointing to Original post.
 * Null for sensitive posts, short playable videos, off-host media, or when any video lacks a pbs.twimg.com thumbnail.
 */
export function tweetPanelPosterFallback(
  tweet: TweetTranslation,
  lead: string,
  controls: APIMessageTopLevelComponent[] = [],
): PosterFallbackPanel | null {
  if (tweetSensitivity(tweet) === 'sensitive') return null;
  const allParts = parts(tweet);
  let hasEligibleVideo = false;
  let videoCount = 0;
  let longestDuration: number | undefined;
  const gallery: { item: TweetMedia; description: string }[] = [];
  for (const part of allParts) {
    if (part.hasMedia && !part.media?.length) return null;
    for (const item of part.media ?? []) {
      if (item.type === 'photo') {
        if (!onHost(item.url, 'pbs.twimg.com')) return null;
        if (!gallery.some(existing => existing.item.url === item.url)) {
          gallery.push({ item: { type: 'photo', url: item.url }, description: 'Photo from the post.' });
        }
        continue;
      }
      if (!onHost(item.url, 'video.twimg.com')) return null;
      if (isLongOrUnplayableVideo(item)) hasEligibleVideo = true;
      if (item.type === 'video') {
        videoCount++;
        if (item.duration !== undefined && (longestDuration === undefined || item.duration > longestDuration)) {
          longestDuration = item.duration;
        }
      }
      if (!item.thumbnailUrl || !onHost(item.thumbnailUrl, 'pbs.twimg.com')) return null;
      if (!gallery.some(existing => existing.item.url === item.thumbnailUrl)) {
        gallery.push({
          item: { type: 'photo', url: item.thumbnailUrl },
          description: item.type === 'gif' ? 'GIF thumbnail from the post.' : 'Video thumbnail from the post.',
        });
      }
    }
  }
  if (!hasEligibleVideo || !gallery.length || gallery.length > MAX_GALLERY_ITEMS) return null;
  const note = videoCount > 1
    ? longestDuration !== undefined
      ? `-# Videos (up to ${formatVideoDuration(longestDuration)}) could not play inline in Discord. Showing thumbnails; use Original post to watch.`
      : '-# Videos could not play inline in Discord. Showing thumbnails; use Original post to watch.'
    : longestDuration !== undefined
      ? `-# Video (${formatVideoDuration(longestDuration)}) could not play inline in Discord. Showing thumbnail; use Original post to watch.`
      : '-# Video could not play inline in Discord. Showing thumbnail; use Original post to watch.';
  const [post, ...quotes] = allParts;
  const body = partText(post, false);
  const quoted = quotes.map(part => partText(part, true));
  const coreLength = lead.length + body.length + quoted.reduce((total, text) => total + text.length, 0) + note.length;
  if (coreLength > MAX_COMPONENT_TEXT) {
    return null;
  }
  const rawStats = formatTweetStats(post);
  const stats = rawStats && coreLength + rawStats.length <= MAX_COMPONENT_TEXT ? rawStats : null;
  const text = { type: ComponentType.TextDisplay as const, content: body };
  const icon = post.author.icon_url && onHost(post.author.icon_url, 'pbs.twimg.com') ? post.author.icon_url : undefined;
  return {
    media: gallery.map(entry => entry.item),
    components: [
      ...(lead ? [{ type: ComponentType.TextDisplay as const, content: lead }] : []),
      {
        type: ComponentType.Container,
        accent_color: 0x637dff,
        components: [
          icon
            ? { type: ComponentType.Section, components: [text],
              accessory: { type: ComponentType.Thumbnail, media: { url: icon } } }
            : text,
          ...quoted.map(content => ({ type: ComponentType.TextDisplay as const, content })),
          { type: ComponentType.TextDisplay as const, content: note },
          {
            type: ComponentType.MediaGallery,
            items: gallery.map(entry => ({ media: { url: entry.item.url }, description: entry.description })),
          },
          ...(stats ? [{ type: ComponentType.TextDisplay as const, content: stats }] : []),
        ],
      },
      ...controls,
    ],
  };
}

type PanelItem = Pick<TweetMedia, 'type' | 'url'>;
const contentKind = (item: PanelItem): string => item.type === 'photo' ? 'image/' : 'video/';

function itemReady(shown: Record<string, unknown>, expected: PanelItem): boolean {
  if (shown.url !== expected.url || typeof shown.proxy_url !== 'string' || !shown.proxy_url) return false;
  if (shown.loading_state !== undefined && shown.loading_state !== 2) return false;
  const type = typeof shown.content_type === 'string' ? shown.content_type.toLowerCase() : '';
  return type.startsWith(contentKind(expected));
}

/** Discord has fetched every gallery item of a post block: each has a proxy address and the expected kind of content. */
export function panelMediaReady(value: MediaMessage, media: readonly PanelItem[]): boolean {
  const items = galleryItems(value.components);
  return media.length > 0 && media.every(expected => items.some(item => item?.media && itemReady(item.media, expected)));
}

/** Discord marked at least one expected gallery item as failed to load (loading state 3). */
export function panelMediaFailed(value: MediaMessage, media: readonly PanelItem[]): boolean {
  if (!media.length) return false;
  const items = galleryItems(value.components);
  return media.some(expected => items.find(item => item?.media?.url === expected.url)?.media?.loading_state === 3);
}

// Discord's media proxy hosts. A gallery item's proxy address is requested only on these.
const MEDIA_PROXY_HOST = /^(?:images-ext-\d{1,2}|media)\.discordapp\.net$/;
export const MEDIA_PROBE_TIMEOUT = 5_000;

function proxyAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && MEDIA_PROXY_HOST.test(url.hostname) && !url.port && !url.username && !url.password
      ? url.href : null;
  } catch { return null; }
}

/**
 * Discord's media proxy serves every gallery item of a post block as its kind of content. Discord can take minutes to
 * mark an external item loaded, while its proxy serves the item within a second (BUG-1795462081), so an item not yet
 * marked is checked with one HEAD request to its Discord proxy address (5 s, no redirects). An item Discord marked not
 * found (loading state 3), a missing item and an address on any other host fail without a request.
 */
export async function panelMediaServed(value: MediaMessage, media: readonly PanelItem[],
  probe: typeof fetch): Promise<boolean> {
  if (!media.length) return false;
  const items = galleryItems(value.components);
  const checks: Promise<boolean>[] = [];
  for (const expected of media) {
    const shown = items.find(item => item?.media?.url === expected.url)?.media;
    if (!shown || shown.loading_state === 3) return false;
    if (itemReady(shown, expected)) continue;
    const address = proxyAddress(shown.proxy_url);
    if (!address) return false;
    checks.push(probe(address, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(MEDIA_PROBE_TIMEOUT) })
      .then(response => {
        void response.body?.cancel().catch(() => {});
        return response.ok && (response.headers.get('content-type') ?? '').toLowerCase().startsWith(contentKind(expected));
      })
      .catch(() => false));
  }
  return (await Promise.all(checks)).every(Boolean);
}
