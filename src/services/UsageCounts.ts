import { join } from 'node:path';
import { readPrivateFile } from './DeliveryArchive';
import { ARTICLE_SOURCES, DELIVERY_OUTCOMES, DELIVERY_PATHS, DELIVERY_PLATFORMS } from './DeliveryContext';
import type { DeliverySummary } from './DeliveryDiagnostics';
import { USAGE_ACTIONS } from './UsageActions';

export const DAY_MS = 86_400_000;
export const SLOTS = 96;
export const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const utcSlot = (ms: number) => Math.floor((ms % DAY_MS) / (DAY_MS / SLOTS));
export function validDate(day: string): boolean {
  const ms = Date.parse(day);
  return /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(ms) && utcDate(ms) === day;
}

export interface UsageDay {
  version: 1;
  day: string;
  /** Slots in which the bot was observed ready. No interaction timestamps. */
  samples: number[];
  counts: Record<string, number>;
}

const MODES = ['automatic', 'manual'] as const;
const PLATFORMS = [...DELIVERY_PLATFORMS, ...ARTICLE_SOURCES];
const CACHE = ['hit', 'miss', 'unknown'];
const LATENCY = ['under-1s', '1-to-3s', '3-to-10s', '10s-plus', 'unknown'];
const KEYS = new Set([
  ...USAGE_ACTIONS.map(action => `call.${action}`),
  ...MODES.flatMap(mode => PLATFORMS.flatMap(platform =>
    DELIVERY_OUTCOMES.map(outcome => `attempt.${mode}.${platform}.${outcome}`))),
  ...[...DELIVERY_PATHS, 'unknown'].map(path => `path.${path}`),
  ...CACHE.map(cache => `cache.${cache}`),
  ...LATENCY.map(bucket => `latency.${bucket}`),
]);

/** Only fixed categories cross this boundary. Avoid building keys from arbitrary input. */
export function attemptKeys({ mode, platform, outcome, path, cache, durationMs }: DeliverySummary): string[] {
  if (!MODES.includes(mode) || !PLATFORMS.includes(platform) || !DELIVERY_OUTCOMES.includes(outcome)) return [];
  const latency = !Number.isFinite(durationMs) || durationMs < 0 ? 'unknown' : durationMs < 1_000 ? 'under-1s'
    : durationMs < 3_000 ? '1-to-3s' : durationMs < 10_000 ? '3-to-10s' : '10s-plus';
  return [`attempt.${mode}.${platform}.${outcome}`, `path.${path && DELIVERY_PATHS.includes(path) ? path : 'unknown'}`,
    `cache.${cache === 'hit' || cache === 'miss' ? cache : 'unknown'}`, `latency.${latency}`];
}

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** Reject the whole day on schema drift or inconsistent breakdowns. Never turn bad data into a zero. */
export function isUsageDay(value: unknown, day: string): value is UsageDay {
  if (!object(value) || value.version !== 1 || value.day !== day || !validDate(day) || Object.keys(value).length !== 4 ||
    !Array.isArray(value.samples) || value.samples.length > SLOTS || new Set(value.samples).size !== value.samples.length ||
    !value.samples.every(slot => Number.isInteger(slot) && slot >= 0 && slot < SLOTS) || !object(value.counts)) return false;
  const totals: Record<string, number> = { call: 0, attempt: 0, path: 0, cache: 0, latency: 0 };
  if (!value.samples.length && !Object.keys(value.counts).length) return false;
  for (const [key, n] of Object.entries(value.counts)) {
    if (!KEYS.has(key) || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) return false;
    const category = key.split('.')[0];
    totals[category] += n;
    // Keep additions exact over a whole leap year, even for a damaged snapshot.
    if (totals[category] > 1_000_000_000) return false;
  }
  return totals.attempt === totals.path && totals.attempt === totals.cache && totals.attempt === totals.latency;
}

export async function readUsageDay(directory: string, day: string): Promise<UsageDay> {
  if (!validDate(day)) throw Error('invalid_date');
  const data = await readPrivateFile(join(directory, `${day}.json`), 64 * 1_024);
  const value: unknown = JSON.parse(data.toString('utf8'));
  if (!isUsageDay(value, day)) throw Error('invalid_snapshot');
  return value;
}
