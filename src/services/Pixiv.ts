import { resolve4 } from 'node:dns/promises';
import type { RequestOptions } from 'node:https';
import type { APIEmbed } from 'discord.js';
import type { ArticleLookup, ArticlePreview } from './ArticlePreview';
import { boundedEscapedText, boundedPlainText } from './BoundedText';
import { mapLinks, strictHttpsUrl, visibleLink } from './LinkTokens';
import { cancelRegionalResponse, connectHttps, isPublicIpv4, regionalAbortable } from './RegionalHttp';

export const PIXIV_GALLERY_LIMIT = 4;
const MAX_BYTES = 512 * 1024;
export interface PixivLink { id: string; url: string }
export interface PixivPost { url: string; artist: string; title: string; caption: string; images: string[]; available: number; ai: boolean }
export type PixivOutcome = 'complete' | 'partial' | 'restricted' | 'unsupported' | 'unavailable' | 'failed';
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};

export function isPixivUrl(raw: string): boolean {
  try { const host = new URL(raw).hostname; return host === 'pixiv.net' || host.endsWith('.pixiv.net'); }
  catch { return false; }
}

/** No redirects or legacy/profile/novel routes: normalize only exact artwork permalinks. */
export function parsePixivUrl(raw: string): PixivLink | null {
  const url = strictHttpsUrl(raw);
  if (!url || !['pixiv.net', 'www.pixiv.net'].includes(url.hostname)) return null;
  const match = /^\/(?:[a-z]{2}\/)?artworks\/([1-9]\d{0,19})\/?$/.exec(url.pathname);
  return match ? { id: match[1], url: `https://www.pixiv.net/artworks/${match[1]}` } : null;
}

export function findPixivLinks(content: string): string[] {
  const links = new Set<string>();
  if (/(?:^|\s)!nolinky(?=\s|$)/i.test(content)) return [];
  mapLinks(content, (raw, position) => {
    const link = visibleLink(content, position) && parsePixivUrl(raw);
    if (link && links.size < 4) links.add(link.url);
    return raw;
  });
  return [...links];
}

/** Only static HTTPS image addresses on Pixiv's fixed CDN; Linky never downloads them. */
export function pixivImage(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  const url = strictHttpsUrl(value);
  return url?.hostname === 'i.pximg.net' && /^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/.test(url.pathname)
    && !url.search && !url.hash ? value : null;
}

/** Check metadata before requesting pages; an absent rating or visibility label is never eligible. */
export function pixivEligibility(value: unknown, id: string): PixivOutcome | null {
  const response = record(value), body = record(response.body);
  if (response.error !== false || !response.body || !['string', 'number'].includes(typeof body.illustId) || String(body.illustId) !== id) return 'unavailable';
  if (body.xRestrict !== 0 || body.restrict !== 0 || body.isUnlisted !== false) return 'restricted';
  if (body.illustType !== 0 && body.illustType !== 1) return 'unsupported';
  if (typeof body.pageCount !== 'number' || !Number.isSafeInteger(body.pageCount) || body.pageCount < 1 || body.pageCount > 1000) return 'failed';
  if (typeof body.userName !== 'string' || !body.userName.trim() || body.userName.length > 1000 ||
      typeof body.title !== 'string' || body.title.length > 10_000 ||
      typeof body.description !== 'string' || body.description.length > 100_000) return 'failed';
  return null;
}

export function parsePixivPost(metadata: unknown, pages: unknown, link: PixivLink): PixivPost | null {
  if (parsePixivUrl(link.url)?.id !== link.id || pixivEligibility(metadata, link.id)) return null;
  const body = record(record(metadata).body), response = record(pages);
  if (response.error !== false || !Array.isArray(response.body) || response.body.length !== body.pageCount) return null;
  const images = response.body.map(page => {
    const urls = record(record(page).urls);
    return pixivImage(urls.regular) ?? pixivImage(urls.small);
  });
  if (!images.length || images.some(image => !image) || new Set(images).size !== images.length) return null;
  return { url: link.url, artist: body.userName as string, title: body.title as string, caption: body.description as string,
    images: (images as string[]).slice(0, PIXIV_GALLERY_LIMIT), available: images.length, ai: body.aiType === 2 };
}

function plain(value: string, limit: number): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return boundedPlainText(value.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]{0,2000}>/g, ' ')
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (_, name: string) => entities[name.toLowerCase()])
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    .replace(/(?:https?:\/\/|www\.|\bdiscord\.gg\/)\S+/gi, '[link]').replace(/\s+/g, ' ').trim().replace(/@/g, '@\u200b'), limit);
}
const literal = (value: string, limit: number) => boundedEscapedText(plain(value, limit)
  .replace(/[\\`*_{}\[\]()<>~|#+\-]/g, '\\$&'), limit, true);

/** Four rich embeds sharing the canonical URL form Discord's image gallery. */
export function formatPixivPost(post: PixivPost): APIEmbed[] {
  if (!post || parsePixivUrl(post.url)?.url !== post.url || !Array.isArray(post.images) || !post.images.length ||
      post.images.length > PIXIV_GALLERY_LIMIT || post.images.some(image => !pixivImage(image)) ||
      !Number.isSafeInteger(post.available) || post.available < post.images.length || post.available > 1000 ||
      typeof post.artist !== 'string' || typeof post.title !== 'string' || typeof post.caption !== 'string') return [];
  const name = plain(post.artist, 200);
  if (!name) return [];
  const partial = post.images.length < post.available;
  return post.images.map((image, index) => ({ url: post.url, image: { url: image }, ...(index === 0 ? {
    title: literal(post.title, 256) || 'Pixiv artwork', author: { name, url: post.url },
    ...(post.caption ? { description: literal(post.caption, 2000) } : {}),
    footer: { text: ['Pixiv', partial ? `Showing ${post.images.length}/${post.available} images` : '', post.ai ? 'AI-generated' : '']
      .filter(Boolean).join(' \u00b7 ') },
  } : {}) }));
}

const DESCRIPTIONS: Record<PixivOutcome, string> = {
  complete: 'Public static artwork metadata verified; complete ordered gallery prepared. The source stays intact during this pilot.',
  partial: 'Partial gallery: only the first four images are shown, with a shown/available count. The source stays intact.',
  restricted: 'Restricted or unverified rating/visibility; no pages or media requested. The source stays intact.',
  unsupported: 'Unsupported artwork type (including ugoira); no pages or media requested. The source stays intact.',
  unavailable: 'Unavailable, deleted or mismatched artwork; no gallery delivered. The source stays intact.',
  failed: 'Pixiv request, page identity, image origin or delivery limits failed; no gallery delivered. The source stays intact.',
};
export interface PixivLookupOptions {
  resolve4?: (host: string) => Promise<string[]>;
  connect?: (options: RequestOptions, signal: AbortSignal) => Promise<Response>;
  timeoutMs?: number;
  now?: () => number;
}

/** Cookie-free first-party JSON only: pinned DNS, zero redirects, bounded bytes, admission and time. */
export function createPixivLookup(options: PixivLookupOptions = {}) {
  const now = options.now ?? Date.now;
  const cache = new Map<string, { expires: number; value: ArticlePreview | null; outcome: PixivOutcome }>();
  let active = 0, requests = 0, windowStart = now();
  const lookup: ArticleLookup = async (raw, outerSignal) => {
    const link = parsePixivUrl(raw);
    if (!link || outerSignal?.aborted) return null;
    for (const [url, entry] of cache) if (entry.expires <= now()) cache.delete(url);
    const hit = cache.get(link.url);
    if (hit) return structuredClone(hit.value);
    if (now() - windowStart >= 60_000) { windowStart = now(); requests = 0; }
    if (active >= 4 || requests >= 30) return null;
    active++; requests++;
    const signal = AbortSignal.any([AbortSignal.timeout(Math.max(1, Math.min(options.timeoutMs ?? 5000, 5000))),
      ...(outerSignal ? [outerSignal] : [])]);
    let outcome: PixivOutcome = 'failed', value: ArticlePreview | null = null;
    const json = async (path: string): Promise<unknown> => {
      const addresses = await regionalAbortable((options.resolve4 ?? resolve4)('www.pixiv.net'), signal);
      if (!addresses.length || addresses.length > 32 || !addresses.every(isPublicIpv4)) throw Error('pixiv_dns');
      const response = await regionalAbortable((options.connect ?? connectHttps)({
        protocol: 'https:', hostname: 'www.pixiv.net', servername: 'www.pixiv.net', port: 443,
        method: 'GET', path, family: 4, agent: false, rejectUnauthorized: true, maxHeaderSize: 8192,
        headers: { accept: 'application/json', 'accept-encoding': 'identity',
          'user-agent': 'Mozilla/5.0 (compatible; Linky/1.0; +https://linkybot.dev/)' },
        lookup: (_host, settings, callback) => {
          if (settings.all) callback(null, [{ address: addresses[0], family: 4 }]);
          else callback(null, addresses[0], 4);
        },
      }, signal), signal, cancelRegionalResponse);
      try {
        if (response.status === 404) { outcome = 'unavailable'; return null; }
        if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
            ![null, 'identity'].includes(response.headers.get('content-encoding')) || !response.body ||
            Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw Error('pixiv_headers');
        const reader = response.body.getReader();
        try {
          const chunks: Uint8Array[] = []; let bytes = 0;
          while (true) {
            const next = await regionalAbortable(reader.read(), signal);
            if (next.done) break;
            bytes += next.value.byteLength;
            if (bytes > MAX_BYTES) throw Error('pixiv_bytes');
            chunks.push(next.value);
          }
          return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      } finally { cancelRegionalResponse(response); }
    };
    try {
      const metadata = await json(`/ajax/illust/${link.id}`);
      const rejected = pixivEligibility(metadata, link.id);
      if (rejected) outcome = rejected;
      else {
        const pages = await json(`/ajax/illust/${link.id}/pages`);
        const post = parsePixivPost(metadata, pages, link);
        if (post) {
          outcome = post.available > post.images.length ? 'partial' : 'complete';
          value = { source: link.url, url: link.url, title: post.title, publisher: post.artist, pixiv: post };
        }
      }
      signal.throwIfAborted();
    } catch { value = null; }
    finally { active--; }
    if (signal.aborted) return null;
    cache.set(link.url, { value, outcome, expires: now() + (value ? 300_000 : 15_000) });
    while (cache.size > 100) cache.delete(cache.keys().next().value!);
    return structuredClone(value);
  };
  return Object.assign(lookup, { describe(raw: string): string {
    const link = parsePixivUrl(raw);
    if (!link) return 'Unsupported Pixiv URL: use an artwork permalink; profiles, novels and legacy URLs have no article fallback. No request was made.';
    const hit = cache.get(link.url);
    return hit && hit.expires > now() ? DESCRIPTIONS[hit.outcome]
      : 'Recognized artwork; eligibility has not been fetched. Only public static illustrations/manga with numeric xRestrict=0 qualify. Restricted/unverified, deleted, ugoira and failed cases keep the source; partial galleries show a count. No request was made by this check.';
  } });
}
