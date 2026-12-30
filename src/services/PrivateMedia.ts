import { resolve4 } from 'node:dns/promises';
import type { RequestOptions } from 'node:https';
import { AttachmentBuilder } from 'discord.js';
import { attachmentBudget, fitsAttachmentBudget } from './AttachmentLimits';
import { fetchBlueskyPost, BLUESKY_APPVIEW } from './BlueskyPost';
import { mapLinks, strictHttpsUrl } from './LinkTokens';
import { parseSocialUrl, type SocialUrl } from './SocialProviders';
import { cancelRegionalResponse, connectHttps, isPublicIpv4, regionalAbortable } from './RegionalHttp';
import { createStaticImageInspector, staticImageMagic, type StaticImageMime } from './VideoAttachment';

const MiB = 1024 * 1024;
export const PRIVATE_MEDIA_FILE_BYTES = 8 * MiB, PRIVATE_MEDIA_TOTAL_BYTES = 19 * MiB;
export const PRIVATE_MEDIA_TIMEOUT_MS = 30_000;
const MAX_FILES = 10;
const MIME_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

export type PrivateMediaResult = { sourceUrl: string; files: AttachmentBuilder[] };
export type PrivateMediaPreparer = (content: string, options: {
  platforms: readonly string[]; uploadLimit: unknown; signal?: AbortSignal;
}) => Promise<PrivateMediaResult | null>;
type Dependencies = {
  dns?: (hostname: string) => Promise<string[]>;
  connect?: (options: RequestOptions, signal: AbortSignal) => Promise<Response>;
  inspect?: ReturnType<typeof createStaticImageInspector>;
};

/** Every URL token counts, including unsupported/hidden/duplicate links. This action accepts one Bluesky post. */
export function privateMediaSource(content: string): SocialUrl | null {
  const urls: string[] = [];
  mapLinks(content, url => { urls.push(url); return url; });
  const source = urls.length === 1 ? parseSocialUrl(urls[0]) : null;
  return source?.platform === 'bluesky' ? source : null;
}

/** Restrict each hop to Bluesky's author-scoped fullsize image route on cdn.bsky.app. */
function mediaAllowed(raw: string, did: string): boolean {
  const url = strictHttpsUrl(raw);
  return !!url && url.hostname === 'cdn.bsky.app' && !!did && url.pathname.startsWith(`/img/feed_fullsize/plain/${did}/`);
}

/** No cookie jar, credentials, referer, proxy, shared media cache or retained files. Two concurrent bounded jobs. */
export function createPrivateMediaPreparer({ dns = resolve4, connect = connectHttps,
  inspect = createStaticImageInspector() }: Dependencies = {}): PrivateMediaPreparer {
  let running = 0;
  return async (content, { platforms, uploadLimit, signal }) => {
    const source = privateMediaSource(content);
    const budget = typeof uploadLimit === 'number' ? attachmentBudget(uploadLimit) : 0;
    if (!source || !platforms.includes(source.platform) || !budget || signal?.aborted || running >= 2) return null;
    const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(PRIVATE_MEDIA_TIMEOUT_MS)]);
    const totalLimit = Math.min(budget, PRIVATE_MEDIA_TOTAL_BYTES), fileLimit = Math.min(budget, PRIVATE_MEDIA_FILE_BYTES);
    running++;
    try {
      const request = async (raw: string, allowed: (value: string) => boolean, redirects: number,
        abort: AbortSignal, accept = 'image/jpeg, image/png, image/webp'): Promise<Response> => {
        if (!allowed(raw)) throw Error('private_media_origin');
        abort.throwIfAborted();
        const url = new URL(raw);
        const addresses = await regionalAbortable(dns(url.hostname), abort);
        if (!addresses.length || addresses.length > 32 || !addresses.every(isPublicIpv4)) throw Error('private_media_dns');
        const address = addresses[0];
        const response = await regionalAbortable(connect({ protocol: 'https:', hostname: url.hostname, servername: url.hostname,
          port: 443, path: url.pathname + url.search, method: 'GET', agent: false, family: 4, rejectUnauthorized: true,
          maxHeaderSize: 8192, headers: { Accept: accept,
            'Accept-Encoding': 'identity', 'User-Agent': 'LinkyBot/1.0 (+https://linkybot.dev)' },
          lookup: (_hostname, options, callback) => options.all
            ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
        }, abort), abort, cancelRegionalResponse);
        const encoding = response.headers.get('content-encoding');
        if (response.redirected || response.headers.has('set-cookie') || response.headers.has('content-range') ||
            encoding !== null && encoding.toLowerCase() !== 'identity') {
          cancelRegionalResponse(response); throw Error('private_media_headers');
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location');
          cancelRegionalResponse(response);
          if (!redirects || !location) throw Error('private_media_redirect');
          const target = /^[a-z][a-z\d+.-]*:/i.test(location) ? location
            : location.startsWith('//') ? `https:${location}` : new URL(location, raw).href;
          return request(target, allowed, redirects - 1, abort, accept);
        }
        return response;
      };
      // The existing structured parser keeps identity and Bluesky label abstinence. Each metadata request
      // uses this private pinned transport, without the shared card lookup/cache or alternate providers.
      const metadataFetch: typeof fetch = async (input, init) => {
        const raw = String(input);
        const allowed = (value: string) => {
          const url = strictHttpsUrl(value);
          return !!url && url.origin === BLUESKY_APPVIEW && url.pathname === '/xrpc/app.bsky.feed.getPostThread';
        };
        const abort = AbortSignal.any([deadline, ...(init?.signal ? [init.signal] : []), AbortSignal.timeout(5_000)]);
        const response = await request(raw, allowed, 0, abort, 'application/json');
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (response.status !== 200 || mime !== 'application/json') {
          cancelRegionalResponse(response); throw Error('private_media_metadata');
        }
        return response;
      };
      const post = await regionalAbortable(fetchBlueskyPost(source.postId!, metadataFetch, deadline), deadline);
      // Quoted media is a different post and never belongs to this single-post extraction.
      if (!post || typeof post === 'string' || post.quote || !post.images.length) return null;
      const urls = post.images.map(image => image.url);
      const did = post.author.did;
      if (!urls.length || urls.length > MAX_FILES || !urls.every(url => mediaAllowed(url, did))) return null;
      const files: AttachmentBuilder[] = [];
      let total = 0;
      for (const url of urls) {
        const abort = AbortSignal.any([deadline, AbortSignal.timeout(8_000)]);
        const response = await request(url, raw => mediaAllowed(raw, did), 2, abort);
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() as StaticImageMime;
        const declared = response.headers.get('content-length');
        const remaining = Math.min(fileLimit, totalLimit - total);
        if (response.status !== 200 || !response.body || !Object.hasOwn(MIME_EXTENSIONS, mime) ||
            declared !== null && (!/^[1-9]\d{0,8}$/.test(declared) || Number(declared) > remaining)) {
          cancelRegionalResponse(response); return null;
        }
        const reader = response.body.getReader(), chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const chunk = await regionalAbortable(reader.read(), abort);
            if (chunk.done) break;
            length += chunk.value.byteLength;
            if (length > remaining) return null;
            chunks.push(chunk.value);
          }
        } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
        if (!length || declared !== null && length !== Number(declared)) return null;
        const bytes = Buffer.concat(chunks);
        if (!staticImageMagic(bytes, mime) || !await regionalAbortable(inspect(bytes, mime, { signal: deadline }), deadline)) return null;
        const file = new AttachmentBuilder(bytes, { name: `image-${files.length + 1}.${MIME_EXTENSIONS[mime]}` });
        if (!fitsAttachmentBudget(file, budget)) return null;
        files.push(file); total += length;
      }
      deadline.throwIfAborted();
      return { sourceUrl: source.sourceUrl, files };
    } catch { return null; }
    finally { running--; }
  };
}

export const preparePrivateMedia = createPrivateMediaPreparer();
