import type { APIEmbed } from 'discord.js';
import { boundedEscapedText, boundedPlainText } from './BoundedText';

/** Operator-managed instance and media origins; never discover hosts from a status. */
const INSTANCES: Readonly<Record<string, string>> = Object.freeze({
  'mastodon.social': 'files.mastodon.social',
  'hachyderm.io': 'media.hachyderm.io',
});
const HANDLE = /^[A-Za-z0-9_]{1,30}$/;
const ID = /^\d{1,20}$/;
export interface MastodonLink { host: string; handle: string; id: string; url: string }
export interface MastodonPost {
  url: string;
  author: { name: string; handle: string };
  text: string;
  image?: string;
  imageCount: number;
  counts: { replies: number; reposts: number; likes: number };
  publishedAt?: string;
}

export const isMastodonHost = (host: string): boolean => Object.hasOwn(INSTANCES, host);

/** Only exact HTTPS origins and the two documented status path shapes. */
export function parseMastodonUrl(raw: string): MastodonLink | null {
  if (raw.length > 500 || /[\\\s\u0000-\u001f\u007f]/.test(raw)) return null;
  const parts = /^https:\/\/([^/?#]+)([^?#]*)(?:\?[^#]*)?(?:#.*)?$/i.exec(raw);
  if (!parts) return null;
  try {
    const url = new URL(raw);
    if (parts[1].toLowerCase() !== url.hostname || parts[2] !== url.pathname || !isMastodonHost(url.hostname)) return null;
    const post = /^\/(?:@([A-Za-z0-9_]{1,30})\/|users\/([A-Za-z0-9_]{1,30})\/statuses\/)(\d{1,20})\/?$/.exec(url.pathname);
    if (!post) return null;
    const handle = post[1] ?? post[2];
    return { host: url.hostname, handle, id: post[3], url: `https://${url.hostname}/@${handle}/${post[3]}` };
  } catch { return null; }
}

function imageUrl(value: unknown, host: string): string | null {
  if (typeof value !== 'string' || value.length > 1024 || !isMastodonHost(host)) return null;
  // Static image paths only, on this instance's CDN. No remote_url, queries or normalized dot segments.
  const match = /^https:\/\/([^/]+)\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.(?:jpe?g|png|webp)$/i.exec(value);
  return match && match[1] === INSTANCES[host] ? value : null;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

function statusText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 100_000) return null;
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p\b[^>]*>/gi, '\n\n').replace(/<[^>]{0,2000}>/g, '')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, entity: string) => {
      if (entity[0] !== '#') return named[entity.toLowerCase()] ?? whole;
      const point = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : ' ';
    }).trim();
}

/** Fail closed on visibility, warnings and origin identity, including remote cached statuses and boosts. */
export function parseMastodonStatus(value: unknown, link: MastodonLink): MastodonPost | null {
  const requested = parseMastodonUrl(link.url), status = record(value), account = record(status.account);
  const canonical = typeof status.url === 'string' ? parseMastodonUrl(status.url) : null;
  if (!requested || requested.host !== link.host || requested.id !== link.id || requested.handle !== link.handle ||
      !ID.test(link.id) || status.id !== link.id || status.visibility !== 'public' || status.sensitive !== false ||
      status.spoiler_text !== '' || status.reblog !== null ||
      typeof account.acct !== 'string' || !HANDLE.test(account.acct) || account.acct !== link.handle ||
      !canonical || canonical.host !== link.host || canonical.id !== link.id || canonical.handle !== account.acct) return null;
  const text = statusText(status.content), media = status.media_attachments ?? [];
  if (text === null || !Array.isArray(media) || media.length > 20) return null;
  const images = media.map(record).filter(item => item.type === 'image').map(item => imageUrl(item.url, link.host))
    .filter((image): image is string => image !== null);
  if (!text && !images.length) return null;
  const name = typeof account.display_name === 'string' && account.display_name.length <= 256 ? account.display_name.trim() : '';
  const date = status.created_at;
  const publishedAt = typeof date === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(date) && Number.isFinite(Date.parse(date))
    ? new Date(date).toISOString() : undefined;
  return { url: canonical.url, author: { name: name || account.acct, handle: account.acct }, text,
    ...(images.length ? { image: images[0] } : {}), imageCount: images.length,
    counts: { replies: count(status.replies_count), reposts: count(status.reblogs_count), likes: count(status.favourites_count) },
    ...(publishedAt ? { publishedAt } : {}) };
}

/** No mentions, Markdown or injected links survive into authored text. */
function literal(value: string, limit: number): string {
  const clean = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    .replace(/(?:https?:\/\/|www\.|\bdiscord\.gg\/|\bdiscord(?:app)?\.com\/invite\/)\S+/gi, '[link]')
    .replace(/[ \t]+/g, ' ').trim();
  return boundedEscapedText(clean.replace(/[\\`*_{}\[\]()<>~|#+\-]/g, '\\$&').replace(/@/g, '@\u200b'), limit, true);
}

/** Embed author names do not render Markdown; remove controls/links/mentions without stray backslashes. */
function authorName(value: string, limit: number): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    .replace(/(?:https?:\/\/|www\.|\bdiscord\.gg\/|\bdiscord(?:app)?\.com\/invite\/)\S+/gi, '[link]')
    .replace(/\s+/g, ' ').trim().replace(/@/g, '@\u200b');
  return boundedPlainText(clean, limit);
}

/** One confirmable card; additional approved images remain on the original post. */
export function formatMastodonPost(post: MastodonPost): APIEmbed[] {
  const link = parseMastodonUrl(post?.url ?? '');
  if (!link || link.url !== post.url || !HANDLE.test(post.author?.handle ?? '') || link.handle !== post.author.handle ||
      typeof post.author.name !== 'string' || typeof post.text !== 'string' ||
      (post.image !== undefined && imageUrl(post.image, link.host) !== post.image)) return [];
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  const counts = post.counts;
  const footer = [`Mastodon · ${link.host}`, `${compact.format(count(counts?.replies))} replies`,
    `${compact.format(count(counts?.reposts))} boosts`, `${compact.format(count(counts?.likes))} favourites`,
    post.imageCount > 1 ? `First of ${post.imageCount} images` : ''].filter(Boolean).join(' · ');
  const name = authorName(post.author.name, 160);
  return [{ title: 'Mastodon post', url: post.url, author: { name: `${name} (@\u200b${post.author.handle}@\u200b${link.host})`,
    url: `https://${link.host}/@${post.author.handle}` }, footer: { text: footer },
    ...(post.text ? { description: literal(post.text, 4096) } : {}), ...(post.image ? { image: { url: post.image } } : {}),
    ...(post.publishedAt && Number.isFinite(Date.parse(post.publishedAt)) ? { timestamp: new Date(post.publishedAt).toISOString() } : {}) }];
}
