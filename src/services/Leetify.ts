import type { APIEmbed } from 'discord.js';
import { boundedPlainText } from './BoundedText';
import { count, record } from './JsonFields';
import { strictHttpsUrl } from './LinkTokens';

/** Leetify's documented public API; every request needs the operator's key. */
export const LEETIFY_API_HOST = 'api-public.cs-prod.leetify.com';
const PINK = 0xf84982;
const NAME_LIMIT = 14;
// Leetify's own short names for its match sources.
const SOURCES: Readonly<Record<string, string>> = Object.freeze({
  matchmaking: 'Premier', matchmaking_competitive: 'Competitive', matchmaking_wingman: 'Wingman', faceit: 'FACEIT', renown: 'Renown',
});
const MAPS: Readonly<Record<string, string>> = Object.freeze({ de_dust2: 'Dust 2', de_cbble: 'Cobblestone' });

export interface LeetifyLink { id: string; url: string }
export interface LeetifyPlayer { name: string; kills: number; deaths: number; assists: number; adr: number; rating: number | null }
export interface LeetifyTeam { score: number; players: LeetifyPlayer[] }
/** The team with more rounds comes first. */
export interface LeetifyMatch { url: string; map: string; source?: string; teams: [LeetifyTeam, LeetifyTeam]; finishedAt?: string }

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const MATCH_PATH = new RegExp(`^/(?:public|app)/match-details/(${UUID})(?:/[a-z0-9-]{1,40})?/?$`, 'i');
/** Leetify's route is feed/:game/:matchId/:userId; the user only picks whose post is shown. */
const FEED_PATH = new RegExp(`^/home/feed/cs/(${UUID})/${UUID}/?$`, 'i');

/** Match pages on any tab, shared from the public or the signed-in address, and feed posts name one public match page. */
export function parseLeetifyUrl(raw: string): LeetifyLink | null {
  const url = strictHttpsUrl(raw);
  if (!url || !['leetify.com', 'www.leetify.com'].includes(url.hostname)) return null;
  const match = MATCH_PATH.exec(url.pathname) ?? FEED_PATH.exec(url.pathname);
  if (!match) return null;
  const id = match[1].toLowerCase();
  return { id, url: `https://leetify.com/public/match-details/${id}/overview` };
}

function mapName(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[a-z0-9_]{1,64}$/i.test(value)) return null;
  const name = Object.hasOwn(MAPS, value) ? MAPS[value] : value.replace(/^[a-z]{2,3}_(?=.)/i, '').replace(/_+/g, ' ').trim();
  return name ? name[0].toUpperCase() + name.slice(1) : null;
}

/** Names sit in a code block, so only backticks and invisible or direction-changing characters can break it. */
function playerName(value: unknown): string {
  const clean = typeof value === 'string' && value.length <= 256 ? value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/(?:https?:\/\/|www\.|\bdiscord\.gg\/|\bdiscord(?:app)?\.com\/invite\/)\S+/gi, '[link]')
    .replace(/`/g, "'").replace(/\s+/g, ' ').trim() : '';
  return boundedPlainText(clean, NAME_LIMIT).replace(/@/g, '@\u200b') || 'Unknown';
}

/** Null unless the response is the requested match with two complete teams, so a partial scoreboard is never shown. */
export function parseLeetifyMatch(value: unknown, link: LeetifyLink): LeetifyMatch | null {
  const body = record(value), map = mapName(body.map_name), { team_scores: scores, stats, finished_at: finished } = body;
  if (body.id !== link.id || !map || !Array.isArray(scores) || scores.length !== 2 ||
      !Array.isArray(stats) || stats.length < 2 || stats.length > 20) return null;
  const teams = new Map<unknown, LeetifyTeam>();
  for (const entry of scores.map(record)) {
    if (entry.team_number !== 2 && entry.team_number !== 3 || !count(entry.score) || entry.score > 999) return null;
    teams.set(entry.team_number, { score: entry.score, players: [] });
  }
  if (teams.size !== 2) return null;
  for (const entry of stats.map(record)) {
    const team = teams.get(entry.initial_team_number);
    const { total_kills: kills, total_deaths: deaths, total_assists: assists, dpr: adr, rounds_won: won, leetify_rating: rating } = entry;
    if (!team || ![kills, deaths, assists].every(number => count(number) && number <= 999) ||
        typeof adr !== 'number' || !(adr >= 0 && adr <= 999) ||
        rating !== null && rating !== undefined && !(typeof rating === 'number' && Math.abs(rating) <= 9)) return null;
    // Leetify reports a wrong total for one team of some FACEIT matches; its players' rounds are right.
    if (count(won) && won <= 999) team.score = Math.max(team.score, won);
    team.players.push({ name: playerName(entry.name), kills: kills as number, deaths: deaths as number, assists: assists as number,
      adr, rating: typeof rating === 'number' ? rating : null });
  }
  const [first, second] = [...teams.values()].sort((a, b) => b.score - a.score);
  if (!first.players.length || !second.players.length) return null;
  for (const team of [first, second]) {
    team.players.sort((a, b) => (b.rating ?? -Infinity) - (a.rating ?? -Infinity) || b.kills - a.kills);
  }
  const source = typeof body.data_source === 'string' && Object.hasOwn(SOURCES, body.data_source) ? SOURCES[body.data_source] : undefined;
  const finishedAt = typeof finished === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(finished) && Number.isFinite(Date.parse(finished))
    ? new Date(finished).toISOString() : undefined;
  return { url: link.url, map, teams: [first, second], ...(source ? { source } : {}), ...(finishedAt ? { finishedAt } : {}) };
}

/** Leetify shows its rating as a signed number with two decimals, one hundred times the API value. */
const ratingText = (rating: number | null): string => rating === null ? '-' : `${rating >= 0 ? '+' : ''}${(100 * rating).toFixed(2)}`;

/** Names come last so that wide or right-to-left characters cannot push the numbers out of line. */
function scoreboard(team: LeetifyTeam): string {
  const row = (kills: string, deaths: string, assists: string, adr: string, rating: string, name: string) =>
    `${kills.padStart(2)} ${deaths.padStart(2)} ${assists.padStart(2)} ${adr.padStart(3)} ${rating.padStart(6)} ${name}`;
  return ['```', row('K', 'D', 'A', 'ADR', 'Rating', 'Player'), ...team.players.map(player => row(String(player.kills), String(player.deaths),
    String(player.assists), String(Math.round(player.adr)), ratingText(player.rating), player.name)), '```'].join('\n');
}

/**
 * One scoreboard card. The credit and link wording follow Leetify's developer guidelines, which also ask that metrics
 * keep their names and scales. The card uses no embed fields, because delivery checks refuse them.
 */
export function formatLeetifyMatch(match: LeetifyMatch): APIEmbed[] {
  if (parseLeetifyUrl(match.url)?.url !== match.url) return [];
  const [first, second] = match.teams, draw = first.score === second.score;
  return [{ title: [match.map, `${first.score}–${second.score}`, match.source].filter(Boolean).join(' · '), url: match.url, color: PINK,
    author: { name: 'Leetify', url: 'https://leetify.com/' },
    description: [`**${draw ? 'Drew' : 'Won'} ${first.score}**`, scoreboard(first), `**${draw ? 'Drew' : 'Lost'} ${second.score}**`, scoreboard(second),
      `Rating is Leetify Rating · **[View on Leetify](${match.url})**`].join('\n'),
    footer: { text: 'Data Provided by Leetify' }, ...(match.finishedAt ? { timestamp: match.finishedAt } : {}) }];
}
