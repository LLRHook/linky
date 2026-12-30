import { record, labelled } from './JsonFields';
import { readBoundedJson } from './BoundedJson';
import { blueskyActor } from './SocialProviders';
import { formatProse } from './TweetTranslation';
import { inlineLink } from './MaskedLink';

/** One full-size image of a post on Bluesky's own image CDN, with its alt text. */
export interface BlueskyImage { type: 'photo'; url: string; alt: string }

/** One post's author, words as written (Markdown-safe, link facets as masked links) and images. */
export interface BlueskyPart {
  url: string;
  author: { did: string; handle: string; name: string; avatar?: string };
  text: string;
  images: BlueskyImage[];
}

/** A public, unlabelled post and the one post it quotes, when that is a plain or image post. */
export interface BlueskyPost extends BlueskyPart { replyCount?: number; quote?: BlueskyPart }

/**
 * A post; `unrenderable` when it is verified and unlabelled but has no block (a video or a link card); `restricted`
 * when Bluesky labels it, its author or a post it quotes; or null when it could not be verified (an outage, a timeout,
 * an oversized or malformed answer, too many lookups). Only a post or `unrenderable` may have a fixer card.
 */
export type BlueskyResult = BlueskyPost | 'unrenderable' | 'restricted' | null;

/** Look up one post by the `actor/rkey` identity `parseSocialUrl` gives a Bluesky link. */
export type BlueskyLookup = (postId: string) => Promise<BlueskyResult>;

export const BLUESKY_APPVIEW = 'https://public.api.bsky.app';
const MAX_BODY_BYTES = 256 * 1024;
const FETCH_TIMEOUT = 5_000, LOOKUP_TIMEOUT = 20_000, CACHE_TTL = 5 * 60_000, FAILURE_TTL = 30_000;
const CACHE_LIMIT = 100, PENDING_LIMIT = 8, MAX_TEXT = 3_000, MAX_IMAGES = 20;
const RKEY = /^[A-Za-z0-9._:~-]{1,512}$/;
const POST_URI = /^at:\/\/([^/]{1,2048})\/app\.bsky\.feed\.post\/([A-Za-z0-9._:~-]{1,512})$/;
const LINK_FACET = 'app.bsky.richtext.facet#link';

/** The requested identity: a lowercased handle or a supported DID, and a record key. */
export function parsePostId(postId: string): { actor: string; rkey: string } | null {
  const slash = postId.indexOf('/');
  const actor = postId.slice(0, slash), rkey = postId.slice(slash + 1);
  return slash > 0 && blueskyActor(actor) === actor && RKEY.test(rkey) && rkey !== '.' && rkey !== '..' ? { actor, rkey } : null;
}

/** Parse the exact AT post URI using the same identity constraints as source links. */
export function parseBlueskyPostUri(value: unknown): { actor: string; rkey: string } | null {
  const match = typeof value === 'string' ? POST_URI.exec(value) : null;
  return match ? parsePostId(`${match[1]}/${match[2]}`) : null;
}

/** An address on Bluesky's image CDN under the given route and owner, without credentials or a port. */
function cdnUrl(value: unknown, route: string, did: string): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'cdn.bsky.app' && !url.port && !url.username && !url.password &&
      url.pathname.startsWith(`/img/${route}/plain/${did}/`) ? url.href : undefined;
  } catch { return undefined; }
}

function httpsTarget(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

/** A byte offset that starts a UTF-8 character (or ends the text). */
const boundary = (bytes: Buffer, index: number): boolean => index === bytes.length || (bytes[index] & 0xc0) !== 0x80;

/**
 * The post text kept literal, with each well-formed HTTPS link facet linked to its full address: a safe visible text
 * stays the masked label, any other text appears escaped beside a fixed **Link** (see `inlineLink`). Facets use
 * UTF-8 byte offsets; a malformed, overlapping or non-HTTPS facet leaves its text as written.
 */
export function blueskyText(text: string, facets: unknown): string {
  const bytes = Buffer.from(text, 'utf8');
  const links: { start: number; end: number; uri: string }[] = [];
  for (const facet of Array.isArray(facets) ? facets.slice(0, 100) : []) {
    const fields = record(facet), index = record(fields.index);
    const start = index.byteStart, end = index.byteEnd;
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || end <= start || end > bytes.length || !boundary(bytes, start) || !boundary(bytes, end)) continue;
    const features = Array.isArray(fields.features) ? fields.features.map(record) : [];
    const uri = httpsTarget(features.find(feature => feature.$type === LINK_FACET)?.uri);
    if (uri) links.push({ start, end, uri });
  }
  links.sort((first, second) => first.start - second.start);
  let result = '', cursor = 0;
  for (const link of links) {
    if (link.start < cursor) continue;
    result += formatProse(bytes.subarray(cursor, link.start).toString('utf8'));
    const shown = bytes.subarray(link.start, link.end).toString('utf8').replace(/\s+/g, ' ').trim() || new URL(link.uri).hostname;
    const points = Array.from(shown);
    const label = points.length > 60 ? `${points.slice(0, 59).join('')}…` : shown;
    result += inlineLink(label, link.uri);
    cursor = link.end;
  }
  return result + formatProse(bytes.subarray(cursor).toString('utf8'));
}

export function parseBlueskyAuthor(value: unknown): BlueskyPart['author'] | null {
  const author = record(value);
  const did = typeof author.did === 'string' && author.did.startsWith('did:') && blueskyActor(author.did) === author.did ? author.did : '';
  const handle = typeof author.handle === 'string' && !author.handle.startsWith('did:') ? blueskyActor(author.handle) : null;
  if (!did || !handle || handle === 'handle.invalid' || labelled(author.labels)) return null;
  const name = typeof author.displayName === 'string' ? Array.from(author.displayName.replace(/\s+/g, ' ').trim()).slice(0, 100).join('') : '';
  const avatar = cdnUrl(author.avatar, 'avatar', did);
  return { did, handle, name, ...(avatar ? { avatar } : {}) };
}

/** Every image of an images or gallery view, all on the author's CDN path; null for any other embed or a bad item. */
function viewImages(value: unknown, did: string): BlueskyImage[] | null {
  const view = record(value);
  const items = view.$type === 'app.bsky.embed.images#view' ? view.images
    : view.$type === 'app.bsky.embed.gallery#view' ? view.items : undefined;
  if (!Array.isArray(items) || !items.length || items.length > MAX_IMAGES) return null;
  const images: BlueskyImage[] = [];
  for (const item of items) {
    const fields = record(item);
    if (view.$type === 'app.bsky.embed.gallery#view' && fields.$type !== undefined &&
        fields.$type !== 'app.bsky.embed.gallery#viewImage') return null;
    const url = cdnUrl(fields.fullsize, 'feed_fullsize', did);
    if (!url) return null;
    images.push({ type: 'photo', url, alt: typeof fields.alt === 'string' ? fields.alt.trim().slice(0, 1024) : '' });
  }
  return images;
}

/** The post a link names, from its validated record URI. */
const postUrl = (handle: string, rkey: string): string => `https://bsky.app/profile/${handle}/post/${rkey}`;

/** The post record's words; `embedded` when the record attaches anything, which its view must then show. */
function postRecord(value: unknown): { text: string; facets: unknown; embedded: boolean } | null {
  const post = record(value);
  return post.$type === 'app.bsky.feed.post' && typeof post.text === 'string' && post.text.length <= MAX_TEXT &&
    !labelled(post.labels) ? { text: post.text, facets: post.facets, embedded: post.embed !== undefined } : null;
}

/** A quoted post shown with its own words and images; a quote of a quote, a video or a link card abstains. */
function parseQuote(value: unknown): BlueskyPart | null {
  const quote = record(value);
  const author = parseBlueskyAuthor(quote.author);
  const uri = typeof quote.uri === 'string' ? POST_URI.exec(quote.uri) : null;
  const words = postRecord(quote.value);
  if (quote.$type !== 'app.bsky.embed.record#viewRecord' || !author || !uri || uri[1] !== author.did || !words ||
      labelled(quote.labels)) return null;
  const embeds = quote.embeds === undefined ? [] : quote.embeds;
  if (!Array.isArray(embeds) || embeds.length > 1 || words.embedded !== (embeds.length > 0)) return null;
  const images = embeds.length ? viewImages(embeds[0], author.did) : [];
  if (!images) return null;
  return { url: postUrl(author.handle, uri[2]), author, text: blueskyText(words.text, words.facets), images };
}

/**
 * Read one thread response. It must be the requested post (record key and author, by DID or handle), unlabelled, with
 * no embed, images, a gallery, a quote, or images with a quote. Video, link cards and anything else abstain.
 */
export function parseBlueskyThread(value: unknown, actor: string, rkey: string): BlueskyPost | null {
  const thread = record(record(value).thread);
  const post = record(thread.post);
  const author = parseBlueskyAuthor(post.author);
  const uri = typeof post.uri === 'string' ? POST_URI.exec(post.uri) : null;
  const words = postRecord(post.record);
  if (thread.$type !== 'app.bsky.feed.defs#threadViewPost' || !author || !uri || uri[2] !== rkey || uri[1] !== author.did ||
      (actor.startsWith('did:') ? actor !== author.did : actor !== author.handle) || !words || labelled(post.labels) ||
      words.embedded !== (post.embed !== undefined)) return null;
  const embed = record(post.embed);
  let images: BlueskyImage[] | null = [], quote: BlueskyPart | null | undefined;
  if (post.embed === undefined) images = [];
  else if (embed.$type === 'app.bsky.embed.record#view') quote = parseQuote(embed.record);
  else if (embed.$type === 'app.bsky.embed.recordWithMedia#view') {
    images = viewImages(embed.media, author.did);
    quote = parseQuote(record(embed.record).record);
  } else images = viewImages(embed, author.did);
  if (!images || quote === null) return null;
  return { url: postUrl(author.handle, rkey), author, text: blueskyText(words.text, words.facets), images,
    ...(quote ? { quote } : {}), ...(typeof post.replyCount === 'number' && Number.isSafeInteger(post.replyCount) && post.replyCount >= 0 ? { replyCount: post.replyCount } : {}) };
}

type Verdict = 'clear' | 'restricted' | null;
const POST_TYPE = 'app.bsky.feed.post', QUOTE_VIEW = 'app.bsky.embed.record#view', QUOTE_MEDIA_VIEW = 'app.bsky.embed.recordWithMedia#view';
const MEDIA_EMBEDS = ['images', 'gallery', 'video', 'external'].map(name => `app.bsky.embed.${name}`);
const MEDIA_VIEWS: readonly unknown[] = MEDIA_EMBEDS.map(name => `${name}#view`), MEDIA_SOURCES: readonly unknown[] = MEDIA_EMBEDS;
const LISTED_QUOTES: readonly unknown[] = ['app.bsky.feed.defs#generatorView', 'app.bsky.graph.defs#listView',
  'app.bsky.labeler.defs#labelerView', 'app.bsky.graph.defs#starterPackViewBasic'];
const MAX_QUOTE_DEPTH = 4;

/** Any label but the automated-account `bot` one, which rates no content. Labels that cannot be read count too. */
function restrictedLabels(value: unknown): boolean {
  if (value === undefined) return false;
  const labels = Array.isArray(value) ? value : record(value).values;
  return !Array.isArray(labels) || labels.some(label => record(label).val !== 'bot');
}

/** Labels on a post or quoted record, its author or creator, or its own record. */
const restrictedView = (view: Record<string, unknown>): boolean =>
  [view.labels, record(view.author).labels, record(view.creator).labels, record(view.record).labels, record(view.value).labels].some(restrictedLabels);

/** What a post shows beside its words. Media is covered by the post's own labels; every quote needs its own check. */
function embedVerdict(source: unknown, views: readonly unknown[], depth: number): Verdict {
  let verdict: Verdict = 'clear', quoted = false;
  for (const value of views) {
    const view = record(value), withMedia = view.$type === QUOTE_MEDIA_VIEW;
    let next: Verdict = null;
    if (MEDIA_VIEWS.includes(view.$type)) next = 'clear';
    else if (withMedia || view.$type === QUOTE_VIEW) {
      quoted = true;
      next = quoteVerdict(withMedia ? record(view.record).record : view.record, depth + 1);
      if (next === 'clear' && withMedia && !MEDIA_VIEWS.includes(record(view.media).$type)) next = null;
    }
    if (next === 'restricted') return next;
    if (next === null) verdict = null;
  }
  // A record can name a quote, or something unknown, that its view leaves out.
  const type = record(source).$type;
  if (!quoted && (type === 'app.bsky.embed.record' || type === 'app.bsky.embed.recordWithMedia') ||
      !views.length && source !== undefined && !MEDIA_SOURCES.includes(type)) return null;
  return verdict;
}

function quoteVerdict(value: unknown, depth: number): Verdict {
  const view = record(value);
  if (restrictedView(view)) return 'restricted';
  if (LISTED_QUOTES.includes(view.$type)) {
    const did = record(view.creator).did;
    return typeof did === 'string' && did.startsWith('did:') && blueskyActor(did) === did ? 'clear' : null;
  }
  const uri = parseBlueskyPostUri(view.uri), words = record(view.value);
  const embeds = view.embeds === undefined ? [] : view.embeds;
  if (view.$type !== 'app.bsky.embed.record#viewRecord' || !uri?.actor.startsWith('did:') || uri.actor !== record(view.author).did ||
      words.$type !== POST_TYPE || !Array.isArray(embeds) || depth > MAX_QUOTE_DEPTH) return null;
  return embedVerdict(words.embed, embeds, depth);
}

/**
 * Whether a thread response is the requested post (record key and author, by DID or handle) and what its labels say,
 * whatever it embeds. Null when the response is another post, or leaves any part of the answer open.
 */
export function blueskyThreadVerdict(value: unknown, actor: string, rkey: string): Verdict {
  const thread = record(record(value).thread), post = record(thread.post), author = record(post.author), words = record(post.record);
  const uri = parseBlueskyPostUri(post.uri);
  const handle = typeof author.handle === 'string' && author.handle !== 'handle.invalid' ? blueskyActor(author.handle) : null;
  if (thread.$type !== 'app.bsky.feed.defs#threadViewPost' || !uri?.actor.startsWith('did:') || uri.rkey !== rkey ||
      uri.actor !== author.did || actor !== (actor.startsWith('did:') ? author.did : handle)) return null;
  if (restrictedView(post)) return 'restricted';
  if (words.$type !== POST_TYPE || typeof words.text !== 'string') return null;
  return embedVerdict(words.embed, post.embed === undefined ? [] : [post.embed], 0);
}

/** Fetch one public post from the Bluesky AppView. Only the post's actor and record key are sent. */
export async function fetchBlueskyPost(postId: string, fetchJson: typeof fetch = fetch, outerSignal?: AbortSignal): Promise<BlueskyResult> {
  const identity = parsePostId(postId);
  if (!identity) return null;
  try {
    const signal = AbortSignal.any([AbortSignal.timeout(FETCH_TIMEOUT), ...(outerSignal ? [outerSignal] : [])]);
    const uri = `at://${identity.actor}/app.bsky.feed.post/${identity.rkey}`;
    const response = await fetchJson(`${BLUESKY_APPVIEW}/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=0&parentHeight=0`, {
      signal, redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/json', 'User-Agent': 'LinkyBot/1.0 (+https://linkybot.dev)' },
    });
    if (!response.ok) { void response.body?.cancel().catch(() => {}); return null; }
    const value = await readBoundedJson(response, MAX_BODY_BYTES, signal);
    const verdict = blueskyThreadVerdict(value, identity.actor, identity.rkey);
    return verdict === 'clear' ? parseBlueskyThread(value, identity.actor, identity.rkey) ?? 'unrenderable' : verdict;
  } catch { return null; }
}

/**
 * Post lookup with bounded memory and duplicate suppression: one AppView request per verified or restricted post
 * for five minutes (30 s after a failure), at most 100 entries and eight requests in flight. Each caller receives its own copy.
 */
export function createBlueskyLookup(fetchJson: typeof fetch = fetch): BlueskyLookup {
  const cache = new Map<string, { value: BlueskyResult; expiresAt: number }>();
  const pending = new Map<string, Promise<BlueskyResult>>();
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;

  function expire(): void {
    clearTimeout(expiryTimer);
    for (const [key, entry] of cache) if (entry.expiresAt <= Date.now()) cache.delete(key);
    if (cache.size) {
      expiryTimer = setTimeout(expire, Math.max(1, Math.min(...[...cache.values()].map(entry => entry.expiresAt)) - Date.now()));
      expiryTimer.unref();
    }
  }

  return async postId => {
    if (!parsePostId(postId)) return null;
    expire();
    const hit = cache.get(postId);
    let result = hit?.value;
    if (!hit) {
      let waiting = pending.get(postId);
      if (!waiting) {
        if (pending.size >= PENDING_LIMIT) return null;
        waiting = fetchBlueskyPost(postId, fetchJson).catch(() => null);
        pending.set(postId, waiting);
        void waiting.then(value => {
          pending.delete(postId);
          cache.set(postId, { value, expiresAt: Date.now() + (value ? CACHE_TTL : FAILURE_TTL) });
          while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
          expire();
        });
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        result = await Promise.race([waiting, new Promise<null>(resolve => {
          timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT);
        })]);
      } finally { clearTimeout(timer); }
    }
    return result ? structuredClone(result) : null;
  };
}
