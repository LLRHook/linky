import { record, count } from './JsonFields';
import { readBoundedJson } from './BoundedJson';
import { X_HANDLE } from './SocialProviders';
import { gifAddress, onHost } from './TweetPanel';
import { statusSensitivity } from './TweetTranslation';
import { hasReadableCommentText, type CommentMedia, type TopComment, type TopCommentLookup } from './TopComment';

const id = (value: unknown): value is string => typeof value === 'string' && /^\d{1,20}$/.test(value);
// X puts the handles a reply answers in front of its words; a reply of only photos or a GIF holds nothing else.
const ADDRESSEES = /^(?:@[A-Za-z0-9_]{1,15}(?:\s+|$))+/;
const MAX_MEDIA = 4;
const MAX_BYTES = 256 * 1024;
const CONVERSATION_TIMEOUT_MS = 5_000;
const TRANSLATION_TIMEOUT_MS = 3_500;
const SUCCESS_TTL_MS = 300_000;
const FAILURE_TTL_MS = 30_000;
const CACHE_LIMIT = 100;
const PENDING_LIMIT = 8;
const CANONICAL_LANGUAGE: Record<string, string> = { in: 'id', iw: 'he', ji: 'yi' };
// Exclude indeterminate/non-linguistic ISO codes and ISO 639-2 private-use tags (qaa-qtz) X uses for media/mentions/short text.
const NON_LINGUISTIC = new Set(['und', 'zxx', 'mul', 'art']);
const PRIVATE_LANGUAGE = /^q[a-t][a-z]$/;
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

function languageBase(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toLowerCase();
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(code)) return null;
  const base = code.split('-')[0];
  if (NON_LINGUISTIC.has(base) || PRIVATE_LANGUAGE.test(base)) return null;
  return CANONICAL_LANGUAGE[base] ?? base;
}

function languageName(code: string): string {
  try { return languageNames.of(code) ?? code; } catch { return code; }
}

/** A reply's photos and GIFs from X's own media hosts, in order; a video is left out. */
function replyMedia(value: unknown): CommentMedia[] {
  const all = record(value).all, media: CommentMedia[] = [];
  for (const { type, url: address } of (Array.isArray(all) ? all : []).map(record)) {
    if (typeof address !== 'string' || type !== 'photo' && type !== 'gif') continue;
    const url = type === 'gif' ? gifAddress(address) : onHost(address, 'pbs.twimg.com') ? address : undefined;
    if (url && !media.some(item => item.url === url)) media.push({ type, url });
  }
  return media.slice(0, MAX_MEDIA);
}

interface PickedXReply { id: string; lang: string | null; reply: TopComment }

function selectXReply(value: unknown, statusId: string): PickedXReply | null {
  const body = record(value), status = record(body.status);
  if (status.id !== statusId || !Array.isArray(body.replies)) return null;
  const poster = String(record(status.author).screen_name ?? '').toLowerCase();
  let best: { picked: PickedXReply; likes: number; time: number } | undefined;
  for (const value of body.replies) {
    const reply = record(value), author = record(reply.author), parent = record(reply.replying_to);
    if (!id(reply.id) || parent.status !== statusId || statusSensitivity(reply) === 'sensitive' ||
        typeof reply.text !== 'string' || reply.text.length > 100_000 ||
        typeof author.name !== 'string' || !author.name.trim() ||
        typeof author.screen_name !== 'string' || !X_HANDLE.test(author.screen_name) ||
        author.screen_name.toLowerCase() === poster ||
        !count(reply.likes) || reply.likes < 1 || !count(reply.created_timestamp)) continue;
    const text = reply.text.replace(ADDRESSEES, '').trim(), media = replyMedia(reply.media);
    if (!text && !media.length || best && (reply.likes < best.likes || reply.likes === best.likes && reply.created_timestamp <= best.time)) continue;
    best = { likes: reply.likes, time: reply.created_timestamp, picked: {
      id: reply.id,
      lang: languageBase(reply.lang),
      reply: { name: author.name.slice(0, 256), handle: author.screen_name, text: text.slice(0, 501), likes: reply.likes,
        ...(media.length ? { media } : {}) },
    } };
  }
  return best?.picked ?? null;
}

/** The most liked direct reply by someone else, newest first on a tie. Unliked and sensitive replies are never picked. */
export function parseXReplies(value: unknown, statusId: string): TopComment | null {
  return selectXReply(value, statusId)?.reply ?? null;
}

export type XReplyTranslation =
  | { kind: 'translated'; text: string; language: string }
  | { kind: 'sensitive' }
  | { kind: 'pending' }
  | { kind: 'none' }
  | { kind: 'error' };

type CachedTranslation = Exclude<XReplyTranslation, { kind: 'pending' | 'error' }>;

/**
 * Parse a v2 status lookup for one non-English X reply. A positive sensitive label always withholds the reply; an
 * absent translation on a valid non-English status signals a cold FxTwitter cache that may be retried once.
 */
export function parseXReplyTranslation(value: unknown, replyId: string, originalText: string): XReplyTranslation {
  const body = record(value), status = record(body.status);
  if (body.code !== 200 || status.id !== replyId) return { kind: 'error' };
  if (statusSensitivity(status) === 'sensitive') return { kind: 'sensitive' };
  const statusLang = languageBase(status.lang);
  if (status.type !== 'status' || !statusLang || statusLang === 'en') return { kind: 'none' };
  if (status.translation == null) return { kind: 'pending' };
  const translation = record(status.translation);
  const source = languageBase(translation.source_lang), target = languageBase(translation.target_lang);
  if (!source || source !== statusLang || target !== 'en' ||
      typeof translation.text !== 'string' || translation.text.length > 100_000) return { kind: 'none' };
  const text = translation.text.replace(ADDRESSEES, '').trim();
  if (!hasReadableCommentText(text)) return { kind: 'none' };
  const bounded = text.slice(0, 501);
  if (bounded === originalText) return { kind: 'none' };
  return { kind: 'translated', text: bounded, language: languageName(source) };
}

function remember<T>(cache: Map<string, T>, key: string, entry: T): void {
  cache.delete(key);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, entry);
}

/** Fixed public host only, no cursor, credentials or redirect; bounded memory and concurrent work. */
export function createXReplies(fetchJson: typeof fetch = fetch, now = Date.now): TopCommentLookup {
  const conversations = new Map<string, { until: number; picked: PickedXReply | null }>();
  const pendingConversations = new Map<string, Promise<PickedXReply | null>>();
  const translations = new Map<string, { until: number; result: CachedTranslation }>();
  const pendingTranslations = new Map<string, Promise<CachedTranslation>>();

  async function lookupConversation(statusId: string): Promise<PickedXReply | null> {
    const hit = conversations.get(statusId);
    if (hit && hit.until > now()) return hit.picked;
    const waiting = pendingConversations.get(statusId);
    if (waiting) return waiting;
    if (pendingConversations.size >= PENDING_LIMIT) return null;
    const promise = (async () => {
      let picked: PickedXReply | null = null, answered = false;
      try {
        const signal = AbortSignal.timeout(CONVERSATION_TIMEOUT_MS);
        const response = await fetchJson(`https://api.fxtwitter.com/2/conversation/${statusId}`,
          { redirect: 'error', credentials: 'omit', signal });
        if (response.ok && !response.redirected) {
          picked = selectXReply(await readBoundedJson(response, MAX_BYTES, signal), statusId);
          answered = true;
        } else await response.body?.cancel();
      } catch { /* Optional enrichment abstains on provider failure. */ }
      remember(conversations, statusId, { until: now() + (answered ? SUCCESS_TTL_MS : FAILURE_TTL_MS), picked });
      return picked;
    })();
    pendingConversations.set(statusId, promise);
    try { return await promise; } finally { pendingConversations.delete(statusId); }
  }

  async function lookupTranslation(replyId: string, originalText: string): Promise<CachedTranslation> {
    const hit = translations.get(replyId);
    if (hit && hit.until > now()) return hit.result;
    const waiting = pendingTranslations.get(replyId);
    if (waiting) return waiting;
    if (pendingTranslations.size >= PENDING_LIMIT) return { kind: 'none' };
    const promise = (async (): Promise<CachedTranslation> => {
      let result: CachedTranslation = { kind: 'none' }, authoritative = false;
      try {
        const signal = AbortSignal.timeout(TRANSLATION_TIMEOUT_MS);
        // Cold FxTwitter status lookups can return 200 before Grok writes the translation to cache; one retry picks it up.
        for (let attempt = 0; attempt < 2; attempt++) {
          const response = await fetchJson(`https://api.fxtwitter.com/2/status/${replyId}?lang=en`,
            { redirect: 'error', credentials: 'omit', signal });
          if (!response.ok || response.redirected) { await response.body?.cancel(); break; }
          const parsed = parseXReplyTranslation(await readBoundedJson(response, MAX_BYTES, signal), replyId, originalText);
          if (parsed.kind === 'error') break;
          if (parsed.kind === 'pending') { if (signal.aborted) break; continue; }
          result = parsed;
          authoritative = true;
          break;
        }
      } catch { /* Translation is optional; keep the original reply on failure or timeout. */ }
      remember(translations, replyId, { until: now() + (authoritative ? SUCCESS_TTL_MS : FAILURE_TTL_MS), result });
      return result;
    })();
    pendingTranslations.set(replyId, promise);
    try { return await promise; } finally { pendingTranslations.delete(replyId); }
  }

  return async (statusId, options) => {
    if (!id(statusId)) return null;
    const picked = await lookupConversation(statusId);
    if (!picked) return null;
    const known = translations.get(picked.id);
    if (known && known.until > now() && known.result.kind === 'sensitive') return null;
    if (!options?.translate || !picked.lang || picked.lang === 'en' || !hasReadableCommentText(picked.reply.text)) {
      return picked.reply;
    }
    if (!known || known.until <= now()) options.onOriginal?.(picked.reply);
    const translated = await lookupTranslation(picked.id, picked.reply.text);
    if (translated.kind === 'sensitive') return null;
    return translated.kind === 'translated'
      ? { ...picked.reply, text: translated.text, language: translated.language }
      : picked.reply;
  };
}
