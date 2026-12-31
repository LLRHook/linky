import { formatPixivPost, parsePixivUrl, type PixivPost } from './Pixiv';
import type { ArticleSource } from './DeliveryContext';
import { formatMastodonPost, isMastodonHost, parseMastodonStatus, parseMastodonUrl, type MastodonPost } from './Mastodon';
import { formatLeetifyMatch, LEETIFY_API_HOST, parseLeetifyMatch, parseLeetifyUrl, type LeetifyMatch } from './Leetify';
import { lineText, plainLine, postText } from './PostText';
import { parseLinkedInComments } from './LinkedInComments';
import type { TopComment } from './TopComment';
import { lookup as lookupDns } from 'node:dns/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { RequestOptions } from 'node:https';
import { isIP } from 'node:net';
import type { APIEmbed } from 'discord.js';
import { mapLinks, visibleLink } from './LinkTokens';
import { cancelRegionalResponse, connectHttps, isPublicIpv4, regionalAbortable } from './RegionalHttp';
import { formatLinkedInPost, isLinkedInPostUrl, linkedInVideoName, parseLinkedInPost, type LinkedInPost } from './LinkedIn';
import { formatPdfSize, isPdf, parsePdf, type PdfDocument } from './PdfPreview';
import { RETIRED_PROVIDERS, SOCIAL_PROVIDERS } from './SocialProviders';
import { classifyTruthSocialStatus, formatTruthSocialPost, parseTruthArchiveFeed, parseTruthSocialPage, parseTruthSocialUrl,
  TRUTH_ARCHIVE, TRUTH_SOCIAL_HOST, truthSocialFileName, type TruthSocialFile, type TruthSocialLink,
  type TruthSocialPost } from './TruthSocial';

export interface ArticlePreview {
  pixiv?: PixivPost;
  source: string;
  url: string;
  title: string;
  publisher: string;
  description?: string;
  image?: string;
  publishedAt?: string;
  /** A blocked publisher's readable link label, not a publisher-supplied headline. */
  titleFromUrl?: true;
  /** A blocked publisher's metadata came from this news index's entry for the exact article URL. */
  indexedBy?: 'Bing News';
  /** A public PDF: facts read from the document itself. */
  pdf?: PdfDocument;
  /** Truth Social serves no per-post page metadata; its public status API supplies an authored post card. */
  truthSocial?: TruthSocialPost;
  /** Only verified public, local statuses on the fixed Mastodon instance list. */
  mastodon?: MastodonPost;
  /** Leetify serves every match page with the same generic metadata; its public API supplies the scoreboard. */
  leetify?: LeetifyMatch;
  /** LinkedIn's page metadata names a generic logo; the post's JSON-LD supplies an authored card and its video. */
  linkedIn?: LinkedInPost;
  /** LinkedIn only: the most liked comment on the post's own page. */
  topComment?: TopComment;
}
export interface ArticleLookupOptions {
  resolve4?: (hostname: string) => Promise<string[]>;
  connect?: (options: RequestOptions, signal: AbortSignal) => Promise<Response>;
  now?: () => number;
  timeoutMs?: number;
  /** Wait before revisiting a Truth Social page that served its placeholder. */
  pageRetryMs?: number;
  /** Operator relay for Truth Social's status API when its bot protection blocks this host (see docs/truth-social-relay.md). */
  truthSocialRelay?: TruthSocialRelay;
  /** The Leetify API key a server may use, or none outside a server; without one, match links are left alone. */
  leetifyKey?: (guildId: string | null) => string | undefined;
  /** How long a post's video download may run after its metadata arrives (at most 15 seconds). */
  videoTimeoutMs?: number;
}
export interface TruthSocialRelay { hostname: string; token: string }

const MAX_BYTES = 512 * 1024;
// PDFs are read only to this prefix; linearized files keep their first page and catalogue near the start.
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const BING = 'www.bing.com', TELEGRAPH_HOSTS = ['telegraph.co.uk', 'www.telegraph.co.uk'];
// Uploaded Truth Social media: one post image, one avatar, and every cached copy together.
const MAX_IMAGE_BYTES = 8 * 1024 * 1024, MAX_AVATAR_BYTES = 1024 * 1024, MAX_CACHED_FILE_BYTES = 32 * 1024 * 1024;
// An uploaded LinkedIn video stays inside the per-message article upload budget (ArticlePosts).
const MAX_POST_VIDEO_BYTES = 15 * 1024 * 1024;
// Media downloads stop this long before the lookup deadline, so a slow download costs only its upload.
const MEDIA_MARGIN_MS = 250;
// Truth Social's bot protection rejects generic and bare product user agents but accepts this identified browser-style one
// from Node's HTTPS client, even on datacenter hosts; curl and fetch() clients with the same agent are rejected there.
const USER_AGENT = 'Mozilla/5.0 (compatible; Linky/1.0; +https://linkybot.dev/)';
// Discord's own domains; its invites, messages and gifts render first-party cards.
const DISCORD_HOSTS = ['discord.com', 'discordapp.com', 'discord.gg', 'discordapp.net', 'discord.media', 'discord.new',
  'discord.gift', 'discord.gifts', 'discord.co', 'discord.dev', 'discordstatus.com', 'discordcdn.com', 'discordsays.com', 'dis.gd'];
// Hosts Discord unfurls with a native GIF, video or audio player; an authored card would replace that player.
const NATIVE_MEDIA_HOSTS = ['tenor.com', 'giphy.com', 'gph.is', 'klipy.com', 'imgur.com', 'gfycat.com', 'streamable.com',
  'vimeo.com', 'medal.tv', 'spotify.com', 'spotify.link', 'soundcloud.com', 'music.apple.com'];
const EXCLUDED = new Set([
  'x.com', 'twitter.com', 't.co', 'twimg.com', 'instagram.com', 'cdninstagram.com', 'facebook.com', 'fb.com', 'fb.watch',
  'threads.com', 'threads.net', 'tiktok.com', 'tiktokv.com', 'bsky.app', 'bsky.social', 'reddit.com', 'redd.it', 'redditmedia.com',
  'twitch.tv', 'twitchcdn.net', 'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'ytimg.com',
  'pixiv.net', 'erome.com', 'erome.net', ...DISCORD_HOSTS, ...NATIVE_MEDIA_HOSTS,
  'kkclip.com', 'kkclips.com', 'ddinstagram.com', 'vxtiktok.com', 'fxtiktok.com', 'rxddit.com',
  ...[...SOCIAL_PROVIDERS, ...RETIRED_PROVIDERS].flatMap(provider => [...provider.hosts]),
]);
const LOCAL_SUFFIX = /\.(?:localhost|local|internal|lan|home|test|invalid|example|onion|arpa)$/i;
const SERVICE_PATH = /^\/(?:api|admin|login|logout|signin|signout|oauth|auth|account|wp-admin|wp-json|\.well-known)(?:\/|$)|^\/xmlrpc\.php$/i;

/** Inspect raw authority before URL normalizes credentials, ports, IPs or dot segments. */
function publicUrl(raw: string): URL | null {
  if (!raw || raw.length > 2048 || /[\\\s\u0000-\u001f\u007f]/.test(raw)) return null;
  const parts = /^https:\/\/([^/?#]+)([^?#]*)(?:\?[^#]*)?(?:#.*)?$/i.exec(raw);
  if (!parts) return null;
  try {
    const url = new URL(raw), host = url.hostname;
    if (parts[1].toLowerCase() !== host || (parts[2] || '/') !== url.pathname || isIP(host) ||
        host.length > 253 || LOCAL_SUFFIX.test(host) ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host)) return null;
    return url;
  } catch { return null; }
}

/** Existing social/provider domains never bypass their platform settings through articles. */
export function parseArticleUrl(raw: string): string | null {
  if (raw.length > 500) return null;
  const url = publicUrl(raw);
  if (!url || [...EXCLUDED].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)) ||
      SERVICE_PATH.test(url.pathname)) return null;
  url.hash = '';
  return url.href;
}

export function findArticleLinks(content: string, limit = 3): string[] {
  if (/(?:^|\s)!nolinky(?=\s|$)/i.test(content)) return [];
  const links = new Set<string>();
  const maximum = Number.isFinite(limit) ? Math.max(1, Math.min(4, Math.floor(limit))) : 3;
  mapLinks(content, (raw, position) => {
    const link = links.size < maximum && visibleLink(content, position) && parseArticleUrl(raw);
    if (link) links.add(link);
    return raw;
  });
  return [...links];
}

function entities(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®' };
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, entity: string) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? whole;
    const point = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : ' ';
  });
}

function metadataText(value: unknown, maximum = 4000): string {
  return typeof value === 'string' && value.length <= maximum ? entities(value)
    .replace(/<[^>]{0,500}>/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    .replace(/\s+/g, ' ').trim() : '';
}

function attributes(tag: string): Record<string, string> {
  const values: Record<string, string> = Object.create(null) as Record<string, string>;
  let cursor = tag.search(/\s/);
  if (cursor < 0) return values;
  while (cursor < tag.length) {
    while (cursor < tag.length && /[\s/]/.test(tag[cursor])) cursor++;
    const start = cursor;
    while (cursor < tag.length && !/[\s=<>"'`/]/.test(tag[cursor])) cursor++;
    if (start === cursor) { cursor++; continue; }
    const key = tag.slice(start, cursor).toLowerCase();
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor++;
    if (tag[cursor] !== '=') continue;
    cursor++;
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor++;
    const quote = tag[cursor] === '"' || tag[cursor] === "'" ? tag[cursor++] : undefined;
    const valueStart = cursor;
    while (cursor < tag.length && (quote ? tag[cursor] !== quote : !/[\s"'=<>`]/.test(tag[cursor]))) cursor++;
    const value = tag.slice(valueStart, cursor);
    if (!(key in values) && key.length <= 128 && value.length <= 8192) values[key] = entities(value);
    if (quote || cursor === valueStart) cursor++;
  }
  return values;
}

const ADULT_RATING_VALUE = /^(?:rta(?:-5042-1996-1400-1577-rta)?|adult(?:s)?(?:\s+(?:only|content|audiences?))?|mature(?:\s+(?:only|content|audiences?|1[78]\+))?|restricted(?:\s+to\s+adults)?|nsfw|explicit|xxx|x-rated|nc-17|r-?18\+?|18\+|21\+|over\s+18)$|\brta-5042-1996-1400-1577-rta\b/i;

function isAdultRatingValue(value: unknown): boolean {
  const normalized = metadataText(value, 8192).toLowerCase();
  return Boolean(normalized) && normalized.split(/[,;]/).some(part => ADULT_RATING_VALUE.test(part.trim()));
}

function isAdultMetaRating(key: string, content: string): boolean {
  if (key === 'rating' || key === 'content-rating' || key === 'age-rating') return isAdultRatingValue(content);
  const normalized = metadataText(content, 8192).toLowerCase();
  if (!normalized) return false;
  if (key === 'rta') return /^(?:rta(?:-5042-1996-1400-1577-rta)?|true|yes|1|adult|mature)$/i.test(normalized);
  if (key === 'og:restrictions:age') {
    const age = /^(\d{1,3})\+?$/.exec(normalized);
    return age ? Number(age[1]) >= 18 : isAdultRatingValue(normalized);
  }
  if (key === 'adult' || key === 'og:adult' || key === 'nsfw') return /^(?:true|yes|1)$/.test(normalized);
  return false;
}

type HeadMetadata = { meta: Map<string, string>; canonical?: string; title?: string; json: unknown[]; adultRated: boolean };
/** A small inert head scanner: comments, scripts and templates cannot masquerade as meta tags. */
function headMetadata(html: string): HeadMetadata {
  const result: HeadMetadata = { meta: new Map(), json: [], adultRated: false };
  const tagName = /\/?([a-z][a-z\d:-]*)/iy;
  let inHead = false, count = 0, cursor = 0;
  while (cursor < html.length && ++count <= 1000) {
    const start = html.indexOf('<', cursor);
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      if (end < 0) break;
      cursor = end + 3;
      continue;
    }
    tagName.lastIndex = start + 1;
    const match = tagName.exec(html);
    if (!match) { cursor = start + 1; continue; }
    if (!/[\s/>]/.test(html[tagName.lastIndex] ?? '') || tagName.lastIndex - start > 128) break;
    cursor = tagName.lastIndex;
    let quote = '';
    // A malicious unterminated tag is not searched again from each later '<'.
    // Bound each tag as well as the whole head, and consume every character once.
    while (cursor < html.length && cursor - start <= 16_384) {
      const char = html[cursor++];
      if (quote) { if (char === quote) quote = ''; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (cursor - start > 16_384 || html[cursor - 1] !== '>' || quote) break;
    const name = match[1].toLowerCase(), closing = html[start + 1] === '/';
    if (name === 'body' || name === 'head' && closing) break;
    if (name === 'head') { inHead = true; continue; }
    if (!inHead || closing) continue;
    const attrs = attributes(html.slice(start, cursor));
    if (['script', 'style', 'title', 'template', 'noscript'].includes(name)) {
      const end = new RegExp(`</${name}\\s*>`, 'gi');
      end.lastIndex = cursor;
      const ending = end.exec(html);
      if (!ending) break;
      const content = html.slice(cursor, ending.index);
      if (name === 'title' && !result.title) result.title = metadataText(content);
      if (name === 'script' && attrs.type?.toLowerCase() === 'application/ld+json' && content.length <= 128 * 1024 && result.json.length < 8) {
        try { result.json.push(JSON.parse(content) as unknown); } catch { /* Malformed metadata is not an article signal. */ }
      }
      cursor = end.lastIndex;
    } else if (name === 'meta') {
      if (attrs.content !== undefined) {
        const keys = [attrs.property, attrs.name, attrs['http-equiv']]
          .filter((value): value is string => Boolean(value))
          .map(value => value.toLowerCase());
        if (keys.some(key => isAdultMetaRating(key, attrs.content))) result.adultRated = true;
      }
      const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
      if (key && attrs.content !== undefined && !result.meta.has(key) && result.meta.size < 128) result.meta.set(key, attrs.content);
    } else if (name === 'link' && attrs.rel?.toLowerCase().split(/\s+/).includes('canonical') && !result.canonical) result.canonical = attrs.href;
  }
  return result;
}

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

function sameOriginUrl(value: unknown, current: URL): string | null {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const resolved = parseArticleUrl(resolveUrl(value, current));
    return resolved && new URL(resolved).origin === current.origin ? resolved : null;
  } catch { return null; }
}

function resolveUrl(value: string, current: URL): string {
  // Do not let URL erase a forbidden explicit :443 on absolute metadata/redirect URLs.
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  return new URL(value, current).href;
}

function structuredArticle(data: unknown[], current: URL, canonical: string): Record<string, unknown> | null {
  const normalize = (url: string) => { const value = new URL(url); return value.origin + value.pathname.replace(/\/$/, '') + value.search; };
  let visited = 0;
  const pending = data.map(value => ({ value, schema: false, depth: 0 }));
  while (pending.length) {
    if (++visited > 500) return null;
    const { value, schema, depth } = pending.shift()!;
    if (depth > 8) continue;
    if (Array.isArray(value)) {
      if (value.length > 100) continue;
      for (const item of value) pending.push({ value: item, schema, depth: depth + 1 });
      continue;
    }
    const item = object(value), context = item['@context'];
    const validContext = schema || typeof context === 'string' && /^https?:\/\/schema\.org\/?$/.test(context);
    if (!validContext) continue;
    if (Array.isArray(item['@graph'])) pending.push({ value: item['@graph'], schema: true, depth: depth + 1 });
    const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
    if (!types.some(type => ['Article', 'NewsArticle', 'BlogPosting'].includes(String(type))) || !metadataText(item.headline)) continue;
    const identity = item.url ?? object(item.mainEntityOfPage)['@id'] ?? item.mainEntityOfPage ?? item['@id'];
    const identityUrl = sameOriginUrl(identity, current);
    if (!identityUrl || ![normalize(current.href), normalize(canonical)].includes(normalize(identityUrl))) continue;
    return item;
  }
  return null;
}

function isAdultStructuredData(data: unknown[], current: URL, canonical: string): boolean {
  const normalize = (url: string) => { const value = new URL(url); return value.origin + value.pathname.replace(/\/$/, '') + value.search; };
  const allowed = [normalize(current.href), normalize(canonical)];
  let visited = 0;
  const pending = data.map(value => ({ value, schema: false, depth: 0 }));
  while (pending.length) {
    if (++visited > 500) return false;
    const { value, schema, depth } = pending.shift()!;
    if (depth > 8) continue;
    if (Array.isArray(value)) {
      if (value.length > 100) continue;
      for (const item of value) pending.push({ value: item, schema, depth: depth + 1 });
      continue;
    }
    const item = object(value), context = item['@context'];
    const validContext = schema || typeof context === 'string' && /^https?:\/\/schema\.org\/?$/.test(context);
    if (!validContext) continue;
    if (Array.isArray(item['@graph'])) pending.push({ value: item['@graph'], schema: true, depth: depth + 1 });
    const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
    if (!types.some(type => ['Article', 'NewsArticle', 'BlogPosting', 'WebPage', 'SocialMediaPosting', 'VideoObject'].includes(String(type)))) continue;
    const identity = item.url ?? object(item.mainEntityOfPage)['@id'] ??
      (typeof item.mainEntityOfPage === 'string' ? item.mainEntityOfPage : undefined) ?? item['@id'];
    if (identity !== undefined && identity !== null) {
      let resolved: string | null = null;
      if (typeof identity === 'string' && identity.length <= 2048 && !/[\\\s\u0000-\u001f\u007f]/.test(identity)) {
        try { resolved = parseArticleUrl(resolveUrl(identity, current)); } catch { resolved = null; }
      }
      if (!resolved || !allowed.includes(normalize(resolved))) continue;
    }
    const familyFriendly = item.isFamilyFriendly;
    if (familyFriendly === false || typeof familyFriendly === 'string' && /^(?:false|https?:\/\/schema\.org\/false)$/i.test(familyFriendly.trim())) {
      return true;
    }
    const ratings = Array.isArray(item.contentRating) ? item.contentRating.slice(0, 10) : [item.contentRating];
    if (ratings.some(isAdultRatingValue)) return true;
  }
  return false;
}

function imageUrl(value: unknown, current: URL): string | null {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = publicUrl(resolveUrl(value, current));
    if (!url || SERVICE_PATH.test(url.pathname) || !/\.(?:jpe?g|png|webp|gif|avif)(?:$|\/)/i.test(url.pathname)) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}

/** Catalogue identity excludes profiles, lists, subpages and lookalike hosts. */
function myAnimeListEntry(raw: string): string | null {
  const url = new URL(raw);
  if (!['myanimelist.net', 'www.myanimelist.net'].includes(url.hostname)) return null;
  const entry = /^\/(anime|manga)\/([1-9]\d{0,9})(?:\/[^/]+)?\/?$/.exec(url.pathname);
  return entry ? `${entry[1]}/${entry[2]}` : null;
}

/** Fixed labels for already validated article links. No domain, path or post identity leaves the parser. */
export function articleSource(source: string): ArticleSource | 'articles' {
  if (isLinkedInPostUrl(source)) return 'linkedin';
  if (parseTruthSocialUrl(source)) return 'truth-social';
  if (parseMastodonUrl(source)) return 'mastodon';
  if (parseLeetifyUrl(source)) return 'leetify';
  if (myAnimeListEntry(source)) return 'myanimelist';
  return new URL(source).pathname.toLowerCase().endsWith('.pdf') ? 'pdf-link' : 'articles';
}

/** Telegraph's dated editorial links can still have an honest link card when TollBit refuses metadata. */
function telegraphLinkPreview(source: string, current: URL): ArticlePreview | null {
  const original = new URL(source), hosts = TELEGRAPH_HOSTS;
  if (!hosts.includes(original.hostname) || !hosts.includes(current.hostname) ||
      original.pathname.replace(/\/$/, '') !== current.pathname.replace(/\/$/, '')) return null;
  const path = /^\/(?:[a-z][a-z0-9-]*\/){1,3}(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\/([a-z0-9]+(?:-[a-z0-9]+){2,})\/?$/.exec(current.pathname);
  if (!path || path[4].length > 200 || !/[a-z]/.test(path[4])) return null;
  const date = `${path[1]}-${path[2]}-${path[3]}`;
  if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return null;
  const title = path[4].replaceAll('-', ' ');
  return { source, url: current.href, title: title[0].toUpperCase() + title.slice(1), publisher: 'The Telegraph', titleFromUrl: true };
}

/** A Bing News thumbnail, the only image host a news-index card may name. */
function bingThumbnail(value: unknown): string | null {
  const match = typeof value === 'string' && /^https?:\/\/www\.bing\.com\/th\?id=([A-Za-z0-9._-]{1,160})&pid=News$/.exec(value.replace(/&amp;/g, '&'));
  return match ? `https://${BING}/th?id=${match[1]}&pid=News` : null;
}

/** Bing News search terms for a blocked Telegraph article: its slug words, limited to the publisher's site. */
function bingNewsPath(link: ArticlePreview): string {
  const slug = new URL(link.url).pathname.replace(/\/$/, '').split('/').at(-1)!;
  return `/news/search?q=${encodeURIComponent(`${slug.replaceAll('-', ' ')} site:telegraph.co.uk`)}&format=rss`;
}

/** The Bing News RSS item whose link names exactly this Telegraph article; any other match is ignored. */
function parseBingNewsFeed(xml: string, link: ArticlePreview): ArticlePreview | null {
  const wanted = new URL(link.url).pathname.replace(/\/$/, '');
  const tag = (item: string, name: string) => {
    const start = item.indexOf(`<${name}>`), end = start < 0 ? -1 : item.indexOf(`</${name}>`, start);
    const found = end < 0 || end - start > 4000 ? '' : item.slice(start + name.length + 2, end);
    return found.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1');
  };
  for (const [, item] of xml.slice(0, MAX_BYTES).matchAll(/<item>([\s\S]{0,20000}?)<\/item>/g)) {
    let target: URL;
    try {
      const href = new URL(entities(tag(item, 'link')));
      const named = href.hostname === BING && href.pathname === '/news/apiclick.aspx' ? href.searchParams.get('url') : href.href;
      const parsed = named && parseArticleUrl(named);
      if (!parsed) continue;
      target = new URL(parsed);
    } catch { continue; }
    if (!TELEGRAPH_HOSTS.includes(target.hostname) || target.pathname.replace(/\/$/, '') !== wanted) continue;
    const title = metadataText(tag(item, 'title'));
    if (!title) return null;
    const description = metadataText(tag(item, 'description'));
    const image = bingThumbnail(entities(tag(item, 'News:Image')));
    // Bing's pubDate is its indexing time (seven hours before the publisher's time for the reported article), so none is shown.
    return { source: link.source, url: link.url, title, publisher: link.publisher, indexedBy: 'Bing News',
      ...(description ? { description } : {}), ...(image ? { image } : {}) };
  }
  return null;
}

function parseMetadata(html: string, source: string, current: URL): ArticlePreview | null {
  const head = headMetadata(html), get = (key: string) => head.meta.get(key);
  if (head.adultRated) return null;
  const canonical = sameOriginUrl(head.canonical, current) ?? sameOriginUrl(get('og:url'), current) ?? current.href;
  if (isAdultStructuredData(head.json, current, canonical)) return null;
  const type = get('og:type')?.toLowerCase().trim();
  const entry = myAnimeListEntry(current.href);
  // MAL labels catalogue records video.tv_show/video.movie/books.book without providing a player.
  // Only a matching entry, declared URL and content type can use this exception.
  const catalogueType = entry?.startsWith('anime/')
    ? type === 'video.tv_show' || type === 'video.movie' : type === 'books.book';
  const catalogue = entry && catalogueType &&
    [source, canonical, sameOriginUrl(get('og:url'), current)].every(url => url && myAnimeListEntry(url) === entry) &&
    Boolean(metadataText(get('og:title')));
  // Discord already plays media pages natively; an Article JSON-LD (as on Tenor) must not replace that player.
  if ((!catalogue && /^(?:video|music)(?:\.|$)/.test(type ?? '')) || get('twitter:card')?.toLowerCase().trim() === 'player' ||
      ['og:video', 'og:video:url', 'og:video:secure_url', 'twitter:player:stream'].some(key => get(key))) return null;
  const article = structuredArticle(head.json, current, canonical);
  if (type !== 'article' && !article && !catalogue) return null;
  const title = metadataText(get('og:title')) || metadataText(article?.headline) || head.title;
  if (!title) return null;
  const publisher = metadataText(get('og:site_name'), 1000) || metadataText(object(article?.publisher).name, 1000) || current.hostname;
  const description = metadataText(get('og:description')) || metadataText(article?.description) || metadataText(get('description'));
  const jsonImage = Array.isArray(article?.image) ? article.image[0] : article?.image;
  const image = imageUrl(get('og:image:secure_url') ?? get('og:image') ?? object(jsonImage).url ?? jsonImage, current);
  const date = get('article:published_time') ?? article?.datePublished;
  const publishedAt = typeof date === 'string' && /^\d{4}-\d\d-\d\d(?:T[\d:.+-]+Z?)?$/.test(date) && Number.isFinite(Date.parse(date))
    ? new Date(date).toISOString() : undefined;
  return { source, url: canonical, title, publisher, ...(description ? { description } : {}), ...(image ? { image } : {}),
    ...(publishedAt ? { publishedAt } : {}) };
}

async function readBytes(response: Response, signal: AbortSignal, maxBytes: number): Promise<Uint8Array> {
  const declared = response.headers.get('content-length');
  if (!response.body || declared && (!/^\d{1,10}$/.test(declared) || Number(declared) > maxBytes)) throw new Error('article_body');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let bytes = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await regionalAbortable(reader.read(), signal);
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) throw new Error('article_body');
      chunks.push(part.value);
    }
    signal.throwIfAborted();
    const data = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
    return data;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

/** At most `maxBytes` of a body; a longer file is cut off rather than refused. `total` is its known full size. */
async function readPrefix(response: Response, signal: AbortSignal, maxBytes: number): Promise<{ data: Uint8Array; total?: number }> {
  if (!response.body) throw new Error('article_body');
  const declared = response.headers.get('content-length');
  const length = declared && /^\d{1,12}$/.test(declared) ? Number(declared) : undefined;
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let bytes = 0, complete = false;
  try {
    while (bytes < maxBytes) {
      signal.throwIfAborted();
      const part = await regionalAbortable(reader.read(), signal);
      if (part.done) { complete = true; break; }
      const piece = part.value.subarray(0, maxBytes - bytes);
      chunks.push(piece);
      bytes += piece.byteLength;
    }
    signal.throwIfAborted();
    const data = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
    const total = length !== undefined && length >= bytes ? length : complete ? bytes : undefined;
    return { data, ...(total !== undefined ? { total } : {}) };
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

async function readHead(response: Response, signal: AbortSignal, untilHead = true, maxBytes = MAX_BYTES): Promise<string> {
  if (!response.body) throw new Error('article_body');
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let html = '', bytes = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await regionalAbortable(reader.read(), signal);
      if (part.done) { html += decoder.decode(); break; }
      const room = maxBytes - bytes;
      bytes += part.value.byteLength;
      // Some publishers inline megabytes of styles after their metadata, so a long page is read up to the budget.
      if (bytes > maxBytes && !untilHead) throw new Error('article_body');
      html += decoder.decode(part.value.subarray(0, room), { stream: true });
      // Stop reading after metadata. An incidental boundary inside raw text may
      // conservatively skip a page; it can never include article-body prose.
      const end = untilHead && /<\/head\s*>|<body\b/i.exec(html);
      if (end) { html = html.slice(0, end.index + end[0].length); break; }
      if (bytes >= maxBytes) break;
    }
    signal.throwIfAborted();
    return html;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

/** Public, cookie-free preview lookup; each redirect has a newly validated, pinned address. */
export function createArticleLookup(options: ArticleLookupOptions = {}) {
  const dns = options.resolve4 ?? (async (hostname: string) =>
    (await lookupDns(hostname, { all: true, family: 4 })).map(answer => answer.address));
  const connect = options.connect ?? connectHttps, now = options.now ?? Date.now;
  const timeout = Math.max(1, Math.min(5000, options.timeoutMs ?? 5000));
  const pageRetry = Math.max(0, Math.min(2000, options.pageRetryMs ?? 1200));
  const videoTimeout = Math.max(1, Math.min(15_000, options.videoTimeoutMs ?? 15_000));
  type Pending = { promise: Promise<ArticlePreview | null>; controller: AbortController; subscribers: number };
  const pending = new Map<string, Pending>();
  const cache = new Map<string, { value: ArticlePreview | null; expires: number }>();
  const fileBytes = (value: ArticlePreview | null) => [...value?.truthSocial?.files ?? [], ...value?.linkedIn?.files ?? []]
    .reduce((total, file) => total + file.data.byteLength, 0);
  let cachedFileBytes = 0;
  const forget = (key: string) => {
    cachedFileBytes -= fileBytes(cache.get(key)?.value ?? null);
    cache.delete(key);
  };
  let windowStart = now(), requests = 0;
  async function publicAddresses(hostname: string, signal: AbortSignal): Promise<string[]> {
    const addresses = await regionalAbortable(dns(hostname), signal);
    if (!addresses.length || addresses.length > 32 || !addresses.every(isPublicIpv4)) throw new Error('article_dns');
    signal.throwIfAborted();
    return addresses;
  }
  /** One pinned, cookie-free GET on a fixed host; redirects and unexpected types are misses. */
  async function fetchText(hostname: string, path: string, accept: string, type: RegExp, signal: AbortSignal,
    maxBytes = MAX_BYTES, authorization?: string): Promise<string | null> {
    return fetchBody(hostname, path, accept, type, signal, response => readHead(response, signal, false, maxBytes), authorization);
  }
  /** A Truth Social image the card uploads; the address was validated against Truth Social's or the archive's media hosts. */
  async function fetchFile(url: string, id: string, kind: 'image' | 'avatar', signal: AbortSignal): Promise<TruthSocialFile | null> {
    const address = new URL(url);
    let name: string | null = null;
    const data = await fetchBody(address.hostname, address.pathname, 'image/jpeg, image/png, image/webp, image/gif',
      /^image\/(?:jpeg|png|webp|gif)(?:\s*;|$)/i, signal, response => {
        name = truthSocialFileName(id, kind, response.headers.get('content-type') ?? '');
        return readBytes(response, signal, kind === 'avatar' ? MAX_AVATAR_BYTES : MAX_IMAGE_BYTES);
      });
    return data?.byteLength && name ? { name, url, data } : null;
  }
  async function fetchBody<T>(hostname: string, path: string, accept: string, type: RegExp, signal: AbortSignal,
    read: (response: Response) => Promise<T>, authorization?: string): Promise<T | null> {
    const [address] = await publicAddresses(hostname, signal);
    const response = await regionalAbortable(connect({
      protocol: 'https:', hostname, servername: hostname, port: 443,
      method: 'GET', path, family: 4, agent: false, rejectUnauthorized: true, maxHeaderSize: 8192,
      headers: { accept, 'accept-encoding': 'identity', 'user-agent': USER_AGENT, ...(authorization ? { authorization } : {}) },
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions.all) callback(null, [{ address, family: 4 }]);
        else callback(null, address, 4);
      },
    }, signal), signal, cancelRegionalResponse);
    try {
      signal.throwIfAborted();
      if (response.status !== 200 || !type.test(response.headers.get('content-type') ?? '') ||
          ![null, 'identity'].includes(response.headers.get('content-encoding')?.toLowerCase() ?? null)) return null;
      return await read(response);
    } finally { cancelRegionalResponse(response); }
  }
  const attempt = async <T>(step: () => Promise<T | null>, signal: AbortSignal): Promise<T | null> => {
    try { return await step(); } catch { signal.throwIfAborted(); return null; }
  };
  // The archive feed is shared by every @realDonaldTrump lookup; one request serves a burst of links.
  let archiveFeed: { promise: Promise<string | null>; expires: number } | undefined;
  function readArchiveFeed(signal: AbortSignal): Promise<string | null> {
    if (!archiveFeed || archiveFeed.expires <= now()) {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeout);
      const entry = { promise: Promise.resolve<string | null>(null), expires: now() + 30_000 };
      entry.promise = fetchText(TRUTH_ARCHIVE.host, TRUTH_ARCHIVE.feed, 'application/rss+xml, application/xml',
        /^(?:application\/(?:rss\+)?xml|text\/xml)(?:\s*;|$)/i, controller.signal, 2 * 1024 * 1024)
        .catch(() => null).then(xml => { if (!xml && archiveFeed === entry) entry.expires = now() + 5_000; return xml; })
        .finally(() => clearTimeout(timer));
      archiveFeed = entry;
    }
    return regionalAbortable(archiveFeed.promise, signal);
  }
  const relay = options.truthSocialRelay;
  const statusJson = (hostname: string, path: string, signal: AbortSignal, authorization?: string) =>
    attempt(async () => {
      const json = await fetchText(hostname, path, 'application/json', /^application\/json(?:\s*;|$)/i, signal, MAX_BYTES, authorization);
      return json ? JSON.parse(json) as unknown : null;
    }, signal);
  /**
   * Truth Social's status API, then (when its bot protection blocks this host) the operator's relay for that
   * API, the @realDonaldTrump archive and Truth Social's own crawler metadata. Every source is public and
   * signed out.
   */
  async function requestTruthSocial(source: string, link: TruthSocialLink, signal: AbortSignal,
    deadline: number, extend: (ms: number) => void): Promise<ArticlePreview | null> {
    const direct = await statusJson(TRUTH_SOCIAL_HOST, `/api/v1/statuses/${link.id}`, signal);
    const directStatus = direct === null ? null : classifyTruthSocialStatus(direct, link);
    if (directStatus?.kind === 'restricted') return null;
    let post = directStatus?.kind === 'post' ? directStatus.post : null;
    if (!post && relay) {
      const relayed = await statusJson(relay.hostname, `/status/${link.id}`, signal, `Bearer ${relay.token}`);
      const relayStatus = relayed === null ? null : classifyTruthSocialStatus(relayed, link);
      if (relayStatus?.kind === 'restricted') return null;
      post = relayStatus?.kind === 'post' ? relayStatus.post : null;
    }
    post ??= await attempt(async () => {
      const xml = link.handle.toLowerCase() === TRUTH_ARCHIVE.handle ? await readArchiveFeed(signal) : null;
      return xml ? parseTruthArchiveFeed(xml, link) : null;
    }, signal) ?? await attempt(async () => {
      const author = attempt(async () => {
        const body = await fetchText(TRUTH_SOCIAL_HOST, `/api/oembed?url=${encodeURIComponent(link.url)}`, 'application/json',
          /^application\/json(?:\s*;|$)/i, signal);
        const data = object(body ? JSON.parse(body) as unknown : null);
        return typeof data.author_url === 'string' && data.author_url.toLowerCase() === `https://${TRUTH_SOCIAL_HOST}/@${link.handle}`.toLowerCase() &&
          typeof data.author_name === 'string' ? data.author_name : null;
      }, signal);
      author.catch(() => undefined);
      // The page renders post metadata only after a first visit warms it; that visit receives the placeholder.
      for (let visit = 0; visit < 2; visit++) {
        if (visit) await delay(pageRetry, undefined, { signal });
        const html = await fetchText(TRUTH_SOCIAL_HOST, `/@${link.handle}/${link.id}`, 'text/html', /^text\/html(?:\s*;|$)/i, signal);
        const head = html ? headMetadata(html) : null, get = (key: string) => head?.meta.get(key);
        if (head?.adultRated) return null;
        const meta = head && { url: get('og:url'), title: get('og:title'), description: get('og:description'), image: get('og:image') };
        if (meta && parseTruthSocialPage(meta, link)) return parseTruthSocialPage(meta, link, await author ?? undefined);
      }
      return null;
    }, signal);
    if (!post) return null;
    for (const asset of [post.image, post.author.avatar]) {
      if (!asset) continue;
      try { await publicAddresses(new URL(asset).hostname, signal); }
      catch { if (asset === post.image) delete post.image; else delete post.author.avatar; }
    }
    if (signal.aborted || !post.text && !post.image && !post.videoUrl) return null;
    const media = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadline - Date.now() - MEDIA_MARGIN_MS))]);
    const files = await Promise.all([[post.image, 'image'], [post.author.avatar, 'avatar']].map(([asset, kind]) =>
      asset ? attempt(() => fetchFile(asset, link.id, kind as 'image' | 'avatar', media), signal) : null));
    const uploads = files.filter((file): file is TruthSocialFile => file !== null);
    // The parser accepts only the known Truth Social and archive CDN shapes. Revalidate DNS and pin the
    // connection here too; redirects never leave fetchBody. Video gets its own bounded window after metadata.
    if (post.videoUrl) {
      const video = await fetchPostVideo(post.videoUrl, `truth-${link.id}.mp4`, signal, extend);
      if (video) uploads.push(video);
    }
    if (uploads.length) post.files = uploads;
    if (signal.aborted) return null;
    return { source, url: post.url, title: 'Truth Social post', publisher: 'Truth Social',
      ...(post.text ? { description: post.text } : {}), ...(post.image ? { image: post.image } : {}),
      ...(post.publishedAt ? { publishedAt: post.publishedAt } : {}), truthSocial: post };
  }
  async function fetchPostVideo(url: string, name: string, signal: AbortSignal,
    extend: (ms: number) => void): Promise<TruthSocialFile | null> {
    extend(videoTimeout);
    const video = new URL(url), media = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, videoTimeout - MEDIA_MARGIN_MS))]);
    const data = await attempt(() => fetchBody(video.hostname, video.pathname + video.search, 'video/mp4', /^video\/mp4(?:\s*;|$)/i, media,
      response => readBytes(response, media, MAX_POST_VIDEO_BYTES)), signal);
    return data && data.byteLength > 12 && new TextDecoder().decode(data.subarray(4, 8)) === 'ftyp' ? { name, url, data } : null;
  }
  /**
   * A LinkedIn post's card media stays on LinkedIn's CDN, which Discord's proxy reads; its MP4 is uploaded so
   * Discord plays it. The download has its own window after the page metadata, then the card links the MP4.
   */
  async function requestLinkedIn(source: string, post: LinkedInPost, signal: AbortSignal,
    extend: (ms: number) => void): Promise<ArticlePreview | null> {
    for (const asset of [post.image, post.author.avatar, post.video]) {
      if (!asset) continue;
      try { await publicAddresses(new URL(asset).hostname, signal); }
      catch {
        if (asset === post.video) return null;
        if (asset === post.image) delete post.image; else delete post.author.avatar;
      }
    }
    const name = linkedInVideoName(post);
    if (post.video && name) {
      const video = await fetchPostVideo(post.video, name, signal, extend);
      if (video) post.files = [video];
    }
    if (signal.aborted) return null;
    return { source, url: post.url, title: post.title ?? (post.video ? 'LinkedIn video' : 'LinkedIn post'), publisher: 'LinkedIn',
      ...(post.text ? { description: post.text } : {}), ...(post.image ? { image: post.image } : {}),
      ...(post.publishedAt ? { publishedAt: post.publishedAt } : {}), linkedIn: post };
  }
  async function request(source: string, controller: AbortController, leetifyKey?: string): Promise<ArticlePreview | null> {
    const { signal } = controller, deadline = Date.now() + timeout, seen = new Set<string>();
    let timer = setTimeout(() => controller.abort(), timeout);
    const extend = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), ms); };
    // LinkedIn share links carry the sharer's tracking parameters; the post page does not need them.
    const untracked = (url: URL) => { if (isLinkedInPostUrl(url.href)) url.search = ''; return url; };
    let current = untracked(new URL(source));
    try {
      if (isMastodonHost(current.hostname)) {
        const link = parseMastodonUrl(source);
        if (!link) return null;
        const post = parseMastodonStatus(await statusJson(link.host, `/api/v1/statuses/${link.id}`, signal), link);
        if (!post) return null;
        if (post.image) {
          try { await publicAddresses(new URL(post.image).hostname, signal); }
          catch { delete post.image; post.imageCount = 0; }
        }
        if (signal.aborted || !post.text && !post.image) return null;
        return { source, url: post.url, title: 'Mastodon post', publisher: `Mastodon · ${link.host}`, mastodon: post };
      }
      const leetify = parseLeetifyUrl(source);
      if (leetify) {
        if (!leetifyKey) return null;
        const match = parseLeetifyMatch(await statusJson(LEETIFY_API_HOST, `/v2/matches/${leetify.id}`, signal,
          `Bearer ${leetifyKey}`), leetify);
        return match && !signal.aborted ? { source, url: match.url, title: 'Leetify match', publisher: 'Leetify', leetify: match } : null;
      }
      const truthSocial = parseTruthSocialUrl(source);
      if (truthSocial) return await requestTruthSocial(source, truthSocial, signal, deadline, extend);
      for (let hop = 0; hop <= 3; hop++) {
        // A generic page redirect cannot enter a supported instance's metadata path.
        if (isMastodonHost(current.hostname)) return null;
        if (seen.has(current.href)) return null;
        seen.add(current.href);
        const [address] = await publicAddresses(current.hostname, signal);
        const response = await regionalAbortable(connect({
          protocol: 'https:', hostname: current.hostname, servername: current.hostname, port: 443,
          method: 'GET', path: current.pathname + current.search, family: 4, agent: false, rejectUnauthorized: true, maxHeaderSize: 8192,
          headers: { accept: 'text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.8', 'accept-encoding': 'identity',
            'user-agent': USER_AGENT },
          lookup: (_hostname, lookupOptions, callback) => {
            if (lookupOptions.all) callback(null, [{ address, family: 4 }]);
            else callback(null, address, 4);
          },
        }, signal), signal, cancelRegionalResponse);
        try {
          signal.throwIfAborted();
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            if (!location || /[\\\s\u0000-\u001f\u007f]/.test(location)) return null;
            const next = parseArticleUrl(resolveUrl(location, current));
            if (!next) return null;
            current = untracked(new URL(next));
            continue;
          }
          const type = response.headers.get('content-type') ?? '';
          // Some servers label PDFs generically; those must also name a .pdf file and start with a PDF header.
          const pdf = /^application\/(?:pdf|x-pdf)(?:\s*;|$)/i.test(type) ||
            /^(?:application\/octet-stream|binary\/octet-stream)(?:\s*;|$)/i.test(type) && /\.pdf$/i.test(current.pathname);
          if (!pdf && !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(type) ||
              ![null, 'identity'].includes(response.headers.get('content-encoding')?.toLowerCase() ?? null)) return null;
          if (response.status === 402 && !pdf) {
            const link = telegraphLinkPreview(source, current);
            // Read only the small refusal page; never treat a login, payment page or arbitrary error as article metadata.
            if (!link || !/\bvalid TollBit Token\b/i.test(await readHead(response, signal, false, 4096))) return null;
            // Bing News indexes the article; its entry for this exact URL supplies the real headline. The URL title remains the fallback.
            const index = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadline - Date.now() - MEDIA_MARGIN_MS))]);
            const indexed = await attempt(async () => {
              const xml = await fetchText(BING, bingNewsPath(link), 'application/rss+xml, application/xml',
                /^(?:application\/(?:rss\+)?xml|text\/xml)(?:\s*;|$)/i, index);
              return xml ? parseBingNewsFeed(xml, link) : null;
            }, signal);
            return signal.aborted ? null : indexed ?? link;
          }
          if (response.status !== 200) return null;
          if (pdf) {
            const { data, total } = await readPrefix(response, signal, MAX_PDF_BYTES);
            const document = isPdf(data) ? parsePdf(data, current, total) : null;
            return document && !signal.aborted ? { source, url: current.href, title: document.title, publisher: current.hostname, pdf: document } : null;
          }
          const html = await readHead(response, signal);
          if (isLinkedInPostUrl(current.href)) {
            const head = headMetadata(html);
            if (head.adultRated) return null;
            const post = parseLinkedInPost(head.json, head.meta.get('og:url'));
            if (post) {
              if (isAdultStructuredData(head.json, current, post.url)) return null;
              const topComment = parseLinkedInComments(head.json, head.meta.get('og:url'));
              const article = await requestLinkedIn(source, post, signal, extend);
              return article && topComment ? { ...article, topComment } : article;
            }
          }
          const article = parseMetadata(html, source, current);
          if (article?.image) {
            try { await publicAddresses(new URL(article.image).hostname, signal); }
            catch { delete article.image; }
          }
          return signal.aborted ? null : article;
        } finally { cancelRegionalResponse(response); }
      }
      return null;
    } catch { return null; }
    finally { clearTimeout(timer); }
  }
  async function wait(key: string, entry: Pending, signal?: AbortSignal): Promise<ArticlePreview | null> {
    entry.subscribers++;
    try { return structuredClone(await (signal ? regionalAbortable(entry.promise, signal) : entry.promise)); }
    catch { return null; }
    finally {
      entry.subscribers--;
      if (!entry.subscribers && pending.get(key) === entry) {
        pending.delete(key);
        entry.controller.abort();
      }
    }
  }
  return async (raw: string, signal?: AbortSignal, guildId: string | null = null): Promise<ArticlePreview | null> => {
    const source = parseArticleUrl(raw);
    if (!source || signal?.aborted) return null;
    const leetifyKey = parseLeetifyUrl(source) ? options.leetifyKey?.(guildId) : undefined;
    // One server's missing or refused key must not decide the result for another.
    const id = leetifyKey ? `${source} ${leetifyKey}` : source;
    for (const [key, entry] of cache) if (entry.expires <= now()) forget(key);
    const hit = cache.get(id);
    if (hit) return structuredClone(hit.value);
    const existing = pending.get(id);
    if (existing) return wait(id, existing, signal);
    if (now() - windowStart >= 60_000) { windowStart = now(); requests = 0; }
    if (pending.size >= 4 || requests >= 30) return null;
    requests++;
    const entry: Pending = { promise: Promise.resolve(null), controller: new AbortController(), subscribers: 0 };
    entry.promise = request(source, entry.controller, leetifyKey).then(value => {
      if (!entry.controller.signal.aborted) {
        forget(id);
        cache.set(id, { value, expires: now() + (value && !value.titleFromUrl ? 300_000 : 15_000) });
        cachedFileBytes += fileBytes(value);
        while (cache.size > 100 || cachedFileBytes > MAX_CACHED_FILE_BYTES) forget(cache.keys().next().value!);
      }
      return value;
    }).finally(() => { if (pending.get(id) === entry) pending.delete(id); });
    pending.set(id, entry);
    return wait(id, entry, signal);
  };
}

/** Attribute publisher metadata, name the index or document part a title came from, or label a readable URL when metadata was refused. */
export function formatArticlePreview(article: ArticlePreview): APIEmbed[] {
  if (article.pixiv) return parsePixivUrl(article.source)?.url === article.url && article.pixiv.url === article.url
    ? formatPixivPost(article.pixiv) : [];
  const source = parseArticleUrl(article.source), url = parseArticleUrl(article.url);
  if (!source || !url || typeof article.title !== 'string' || typeof article.publisher !== 'string') return [];
  if (isMastodonHost(new URL(source).hostname) || isMastodonHost(new URL(url).hostname)) {
    const requested = parseMastodonUrl(source), canonical = parseMastodonUrl(url);
    return requested && canonical && requested.host === canonical.host && requested.id === canonical.id &&
      requested.handle === canonical.handle && article.mastodon?.url === canonical.url ? formatMastodonPost(article.mastodon) : [];
  }
  // A match page renders only from the API's scoreboard for that match.
  const leetify = parseLeetifyUrl(source);
  if (leetify) return leetify.url === url && article.leetify?.url === url ? formatLeetifyMatch(article.leetify) : [];
  // A Truth Social permalink renders only from its verified status; its placeholder page metadata never does.
  if (parseTruthSocialUrl(source)) return article.truthSocial?.url === url ? formatTruthSocialPost(article.truthSocial) : [];
  if (article.linkedIn) return article.linkedIn.url === url ? formatLinkedInPost(article.linkedIn) : [];
  const title = lineText(metadataText(article.title), 256), publisher = plainLine(metadataText(article.publisher), 180);
  if (!title || !publisher) return [];
  const host = new URL(url).hostname;
  if (article.pdf) {
    const pdf = article.pdf, sources = { metadata: 'Title from document metadata', 'first page': 'Title from first page', 'file name': 'Title from file name' };
    if (!(pdf.titleSource in sources)) return [];
    const facts = [pdf.pages && Number.isInteger(pdf.pages) ? `${pdf.pages} page${pdf.pages === 1 ? '' : 's'}` : '',
      pdf.bytes && Number.isInteger(pdf.bytes) ? formatPdfSize(pdf.bytes) : ''].filter(Boolean).join(' · ');
    const author = typeof pdf.author === 'string' ? lineText(metadataText(pdf.author), 200) : '';
    const description = [author ? `By ${author}` : '', facts].filter(Boolean).join('\n');
    const created = pdf.createdAt && Number.isFinite(Date.parse(pdf.createdAt)) ? new Date(pdf.createdAt).toISOString() : undefined;
    return [{ title, url, author: { name: `PDF document: ${host}`, url: new URL(url).origin },
      footer: { text: `${host} · ${sources[pdf.titleSource]}` }, ...(description ? { description } : {}),
      ...(created ? { timestamp: created } : {}) }];
  }
  const description = typeof article.description === 'string' ? postText(metadataText(article.description), 300) : '';
  const indexed = article.indexedBy === 'Bing News';
  const image = article.image && (indexed ? bingThumbnail(article.image) : imageUrl(article.image, new URL(url)));
  const date = article.publishedAt && Number.isFinite(Date.parse(article.publishedAt)) ? new Date(article.publishedAt).toISOString() : undefined;
  const entry = myAnimeListEntry(url), catalogue = entry && myAnimeListEntry(source) === entry;
  const catalogueLabel = entry?.startsWith('anime/') ? 'Anime' : 'Manga';
  const label = catalogue ? catalogueLabel : 'Article';
  const attribution = catalogue ? 'Source' : article.titleFromUrl ? 'Site' : 'Publisher';
  return [{ title, url, author: { name: `${attribution}: ${publisher}`, url: new URL(url).origin },
    footer: { text: `${host} · ${article.titleFromUrl ? 'Title from URL' : indexed ? 'Headline via Bing News' : `${label} metadata`}` }, ...(description ? { description } : {}),
    ...(image ? { image: { url: image } } : {}), ...(date ? { timestamp: date } : {}) }];
}

export type ArticleLookup = (raw: string, signal?: AbortSignal, guildId?: string | null) => Promise<ArticlePreview | null>;
