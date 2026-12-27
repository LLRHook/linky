import { ButtonStyle, ComponentType, type APIContainerComponent, type APIMessageTopLevelComponent } from 'discord.js';
import { readBoundedJson } from './BoundedJson';
import { count, record } from './JsonFields';
import { mapLinks, strictHttpsUrl, visibleLink } from './LinkTokens';
import { escapeAuthorText } from './MaskedLink';
import { MAX_COMPONENT_TEXT } from './TweetPanel';

const SITE = 'https://qbdimes.io/';
const ICON = 'https://qbdimes.io/apple-touch-icon.png';
const HOST = 'qbdimes.io';
const PERFECT_POINTS = 1_000;
const MAX_CARDS = 3;
const DAY_MS = 86_400_000;
/** Dimes No. 1. The site counts days in the player's own time zone, so a number names a calendar date. */
const FIRST_DAY = Date.UTC(2026, 11, 8);

/** The site's own names for its result dots. */
const SNAPS: Record<string, string> = { '🪙': 'Dime', '🟡': 'Laser', '🟢': 'Good snap', '⚪': 'Miss', '🔴': 'Pick', '⚫': 'Sacked' };
const RANKS = [[950, 'Hall of Fame'], [820, 'MVP'], [680, 'Pro Bowl'], [520, 'Starter'], [360, 'Backup QB']] as const;

// The share texts the site builds. A player match ends at a full stop that ends its line or precedes the shared link.
const NAME = String.raw`[^\n]{2,60}?`, END = String.raw`\.(?=\s*(?:\n|$|https:\/\/))`;
const RESULT = new RegExp(String.raw`Dimes No\. (\d{1,4})( Primetime 🌙( 💰)?)?\n((?:🪙|🟡|🟢|⚪|🔴|⚫){5})\n` +
  String.raw`(\d{1,3}\.\d) passer rating, ([0-5]) dimes?\. ([A-Z][A-Za-z ]{1,20})\.` +
  String.raw`(?:\nPlayed like (${NAME})${END}(?:\nThrowback: ((?:19|20)\d\d ${NAME})${END})?)?`, 'gu');
const KEYS = /Dimes Keys No\. (\d{1,4})\n([0-8])\/8 right reads(?: · (\d\.\d\d)s)?\n((?:🟩|🟨|🟧){8})/gu;
// Repeats the score the card shows. A "Your move" reply also names the friend's score, so it stays.
const DARE = /I threw a \d{1,3}\.\d on Dimes No\. \d{1,4}(?: Primetime)?\. Think you can read it better\?/g;
const CHALLENGE = /^(\d{1,4})_(-?\d{1,4}(?:\.-?\d{1,4}){4})_([0-9a-z]{3})$/;

interface Score { game: 'dimes'; day: number; primetime: boolean; rating: string; points: number; rank: string;
  money?: boolean; snaps?: string[]; dimes?: number; now?: string; past?: string; snapPoints?: number[]; challenge?: string }
interface Keys { game: 'keys'; day: number; right: number; seconds?: string; reads: string[] }
export type QbDimesResult = Score | Keys;
/** Every result one message shares, and the words around them. */
export interface QbDimesShare { results: QbDimesResult[]; rest: string }

/** Cheap check for a copied share, which names the site without a scheme that marks other links. */
export const mentionsQbDimes = (content: string): boolean => content.includes(HOST);

const siteUrl = (raw: string): URL | null => {
  const url = strictHttpsUrl(raw.replace(/^(https:\/\/[^/?#]+)(?=[?#]|$)/i, '$1/'));
  return url && (url.hostname === HOST || url.hostname === `www.${HOST}`) && url.pathname === '/' ? url : null;
};
export const isQbDimesUrl = (raw: string): boolean => siteUrl(raw) !== null;

const rating = (points: number): string => (158.3 * Math.max(0, points) / PERFECT_POINTS).toFixed(1);
const rankOf = (points: number): string => RANKS.find(([least]) => points >= least)?.[1] ?? 'Scout team';

/** The three-character checksum the site puts on a challenge link, so an edited score is not shown. */
function checksum(day: number, tenths: readonly number[]): string {
  const text = `dimes-challenge:${day}:${tenths.join('.')}`;
  let hash = 1_779_033_703 ^ text.length;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 3_432_918_353);
    hash = hash << 13 | hash >>> 19;
  }
  return ((hash >>> 0) % 46_656).toString(36).padStart(3, '0');
}

function parseChallenge(url: URL): Score | null {
  const primetime = url.searchParams.has('p');
  const match = CHALLENGE.exec(url.searchParams.get(primetime ? 'p' : 'c') ?? '');
  if (!match) return null;
  const day = Number(match[1]), tenths = match[2].split('.').map(Number);
  if (day < 1 || tenths.some(value => Math.abs(value) > 3_000) || checksum(day, tenths) !== match[3]) return null;
  const snapPoints = tenths.map(value => value / 10);
  const points = Math.max(0, Math.min(PERFECT_POINTS, Math.round(snapPoints.reduce((total, value) => total + value, 0))));
  return { game: 'dimes', day, primetime, points, rating: rating(points), rank: rankOf(points), snapPoints,
    challenge: `${SITE}?${primetime ? 'p' : 'c'}=${match[0]}` };
}

/**
 * Read a message that shares QB Dimes results and links nowhere else. Undefined for anything the cards could not
 * show in full: another link, a hidden result, a link without a result, or more than three results.
 */
export function findQbDimesShare(content: string): QbDimesShare | undefined {
  if (!mentionsQbDimes(content)) return undefined;
  const results: QbDimesResult[] = [], challenges: Score[] = [];
  let readable = true;
  let rest = mapLinks(content, (raw, position) => {
    const url = siteUrl(raw);
    if (!url || !visibleLink(content, position)) { readable = false; return raw; }
    const challenge = parseChallenge(url);
    if (challenge) challenges.push(challenge);
    // An edited challenge or another kind of share, such as a 1v1 room.
    else if (url.search) readable = false;
    return '\n';
  });
  const visible = (match: RegExpMatchArray) => visibleLink(content, match.index!);
  for (const match of content.matchAll(RESULT)) {
    const points = Math.round(Number(match[5]) / 158.3 * PERFECT_POINTS);
    if (!visible(match) || Number(match[1]) < 1 || points > PERFECT_POINTS) return undefined;
    results.push({ game: 'dimes', day: Number(match[1]), primetime: Boolean(match[2]), money: Boolean(match[3]), snaps: [...match[4]],
      rating: match[5], points, dimes: Number(match[6]), rank: match[7], now: match[8], past: match[9] });
  }
  for (const match of content.matchAll(KEYS)) {
    if (!visible(match) || Number(match[1]) < 1) return undefined;
    results.push({ game: 'keys', day: Number(match[1]), right: Number(match[2]), seconds: match[3], reads: [...match[4]] });
  }
  for (const challenge of challenges) {
    const same = results.find((result): result is Score => result.game === 'dimes' && result.day === challenge.day &&
      result.primetime === challenge.primetime && result.rating === challenge.rating);
    if (same) { same.snapPoints = challenge.snapPoints; same.challenge = challenge.challenge; }
    else results.push(challenge);
  }
  if (!readable || !results.length || results.length > MAX_CARDS) return undefined;
  rest = rest.replace(RESULT, '').replace(KEYS, '').replace(DARE, '').replace(/(?<![\w./@-])qbdimes\.io\/?(?![\w./-])/g, '')
    .replace(/^[ \t]+|[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return { results, rest };
}

/** How everyone did on one day: enough to rank a score, as the site does. */
export interface QbDimesDay { players: number; mean: number; scores: ReadonlyMap<number, number> }
export type QbDimesDayLookup = (day: number) => Promise<QbDimesDay | null>;

const dateOf = (day: number): Date => new Date(FIRST_DAY + (day - 1) * DAY_MS);

function parseDay(value: unknown, date: string): QbDimesDay | null {
  const body = record(value), finished = record(body.finished), { n, mean } = finished;
  // The site compares scores only from the third player on.
  if (body.day !== date || !count(n) || n < 3 || typeof mean !== 'number' || !(mean >= 0 && mean <= PERFECT_POINTS)) return null;
  const scores = new Map<number, number>();
  let total = 0;
  for (const [key, players] of Object.entries(record(finished.hist))) {
    if (!/^\d{1,4}$/.test(key) || !count(players)) return null;
    scores.set(Number(key), players);
    total += players;
  }
  return total === n ? { players: n, mean, scores } : null;
}

/** The public daily numbers behind the site's own "You vs. everyone". Only the date is sent; any failure is null. */
export function createQbDimesDays(fetchJson: typeof fetch = fetch, now = Date.now): QbDimesDayLookup {
  const cache = new Map<number, { until: number; value: Promise<QbDimesDay | null> }>();
  return day => {
    // A new day starts first in UTC+14.
    if (!Number.isInteger(day) || day < 1 || dateOf(day).getTime() > now() + 14 * 3_600_000) return Promise.resolve(null);
    const hit = cache.get(day);
    if (hit && hit.until > now()) return hit.value;
    const date = dateOf(day).toISOString().slice(0, 10);
    const value = (async () => {
      try {
        const signal = AbortSignal.timeout(2_000);
        const response = await fetchJson(`${SITE}api/split?day=${date}`, { redirect: 'error', credentials: 'omit', signal });
        if (response.ok) return parseDay(await readBoundedJson(response, 64 * 1024, signal), date);
        await response.body?.cancel();
      } catch { /* The card is complete without the comparison. */ }
      return null;
    })();
    cache.delete(day);
    if (cache.size >= 20) cache.delete(cache.keys().next().value!);
    const entry = { until: now() + 300_000, value };
    cache.set(day, entry);
    void value.then(found => { if (!found) entry.until = now() + 30_000; });
    return value;
  };
}

const amount = (value: number, one: string, many = `${one}s`): string => `**${value}** ${value === 1 ? one : many}`;

function comparison(points: number, day: QbDimesDay | null | undefined): string {
  if (!day) return '';
  let below = 0;
  for (const [score, players] of day.scores) if (score < points) below += players;
  const top = Math.max(1, 100 - Math.round(below / day.players * 100));
  return `\n**Top ${top}%** of ${day.players.toLocaleString('en-US')} players · average ${rating(day.mean)}`;
}

function scoreText(result: Score, day: QbDimesDay | null | undefined): string[] {
  const { snaps, snapPoints } = result;
  const heading = `# ${result.rating} passer rating\n**${result.rank}** · ${result.points.toLocaleString('en-US')} of 1,000 points${comparison(result.points, day)}`;
  const lines = Array.from({ length: 5 }, (_, index) => [`\`${index + 1}\``, ...(snaps ? [`${snaps[index]} ${SNAPS[snaps[index]]}`] : []),
    ...(snapPoints ? [`${snaps ? '· ' : ''}**${Math.round(snapPoints[index])}** pts`] : [])].join(' '));
  const tally = (...dots: string[]) => snaps!.filter(snap => dots.includes(snap)).length;
  const totals = snaps ? [amount(result.dimes!, 'dime'), amount(tally('🪙', '🟡'), 'perfect throw'), amount(tally('🔴'), 'pick'),
    amount(tally('⚫'), 'sack')].join(' · ') + (result.money ? '\n💰 Hit the money snap' : '') : '';
  const matches = [...(result.now ? [`Played like **${escapeAuthorText(result.now)}**`] : []),
    ...(result.past ? [`Throwback: **${escapeAuthorText(result.past)}**`] : [])].join('\n');
  return [heading, lines.join('\n'), [totals, matches].filter(Boolean).join('\n')].filter(Boolean);
}

function keysText(result: Keys): string[] {
  return [`# ${result.right}/8\nright reads${result.seconds ? ` · **${result.seconds}s** average` : ''}`,
    `${result.reads.join('')}\n-# 🟩 Right · 🟨 Right, they swapped jobs · 🟧 Wrong`];
}

function card(result: QbDimesResult, day: QbDimesDay | null | undefined): APIContainerComponent {
  const text = (content: string) => ({ type: ComponentType.TextDisplay as const, content });
  const date = dateOf(result.day).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const game = result.game === 'keys' ? 'Dimes Keys' : result.primetime ? 'Dimes Primetime 🌙' : 'Dimes';
  const [heading, ...sections] = result.game === 'keys' ? keysText(result) : scoreText(result, day);
  const challenge = result.game === 'dimes' ? result.challenge : undefined;
  // The site's coin for the score: dime, nickel or penny.
  const accent = result.game === 'keys' ? 0x2f7d5b : result.points >= 820 ? 0xd5dce0 : result.points >= 520 ? 0x8a9299 : 0xb87333;
  return { type: ComponentType.Container, accent_color: accent, components: [
    { type: ComponentType.Section, components: [text(`-# ${game} No. ${result.day} · ${date}\n${heading}`)],
      accessory: { type: ComponentType.Thumbnail, media: { url: ICON }, description: 'QB Dimes' } },
    ...sections.flatMap(section => [{ type: ComponentType.Separator as const }, text(section)]),
    { type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, style: ButtonStyle.Link,
      label: challenge ? 'Beat this score' : 'Play QB Dimes', url: challenge ?? SITE }] },
  ] };
}

/** The sharer's own words, then one card per result. Null when the text does not fit one message. */
export async function qbDimesBlock(share: QbDimesShare, lead: string, lookupDay?: QbDimesDayLookup): Promise<APIMessageTopLevelComponent[] | null> {
  // The site publishes the comparison for the main daily game only.
  const cards = await Promise.all(share.results.map(async result =>
    card(result, result.game === 'dimes' && !result.primetime ? await lookupDay?.(result.day).catch(() => null) : null)));
  // Three cards of bounded text use well under half of Discord's limit; only the sharer's words can exceed it.
  return lead.length <= MAX_COMPONENT_TEXT / 2 ? [...(lead ? [{ type: ComponentType.TextDisplay as const, content: lead }] : []), ...cards] : null;
}
