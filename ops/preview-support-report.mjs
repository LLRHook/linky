import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCorpus } from './provider-metadata-check.mjs';
import { SOCIAL_PROVIDERS, getProviderCandidates, rewriteSocialLinks } from '../dist/services/SocialProviders.js';
import { parsePixivUrl } from '../dist/services/Pixiv.js';
import { parseArticleUrl } from '../dist/services/ArticlePreview.js';
import { bypassLinky } from '../dist/services/RepostEligibility.js';
import { hasMobileShareLinks } from '../dist/services/MobileShareLinks.js';

export const REVIEW_DAYS = 14;
const STAGES = ['recognition', 'metadata', 'discord', 'client-playback'];
const CLIENTS = ['desktop', 'ios', 'android'];
const SHAPES = ['text', 'image', 'video', 'gif', 'share', 'unavailable-share', 'unavailable', 'suppression', 'article'];
const PROVIDERS = [...SOCIAL_PROVIDERS.map(provider => provider.id), 'article-metadata', 'pixiv', 'none'];
const FIELDS = ['date', 'stage', 'provider', 'shape', 'attempted', 'observed', 'client', 'complete', 'controlled'];
const invalid = () => { throw Error('invalid_public_observation'); };
function exactKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) invalid();
}
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

/** Public reports accept a closed vocabulary, never free text, URLs, raw records or private identifiers. */
export function validateObservations(observations) {
  if (!Array.isArray(observations) || observations.length > 10_000) invalid();
  return observations.map(item => {
    exactKeys(item, FIELDS);
    if (!validDate(item.date) || !STAGES.includes(item.stage) || !PROVIDERS.includes(item.provider) || !SHAPES.includes(item.shape) ||
        !Number.isInteger(item.attempted) || item.attempted < 0 || item.attempted > 10_000 ||
        !Number.isInteger(item.observed) || item.observed < 0 || item.observed > item.attempted ||
        typeof item.complete !== 'boolean' || typeof item.controlled !== 'boolean' ||
        (item.stage === 'client-playback' ? !CLIENTS.includes(item.client) : item.client !== undefined)) invalid();
    return { ...item };
  });
}

/** Only the offline recognition layer runs here; no share resolving, provider fetch or Discord login. */
export function corpusCoverage(corpus) {
  const groups = new Map();
  for (const entry of corpus) {
    const suppressed = bypassLinky(entry.source);
    const candidates = getProviderCandidates(entry.source);
    const mobile = ['instagram', 'reddit', 'tiktok', 'facebook'].find(platform => hasMobileShareLinks(entry.source, [platform]));
    const pixiv = parsePixivUrl(entry.source);
    const article = !candidates.length && parseArticleUrl(entry.source);
    const shape = suppressed ? 'suppression' : article ? 'article' :
      mobile ? (entry.expect === 'unavailable' ? 'unavailable-share' : 'share') : entry.expect;
    if (!SHAPES.includes(shape)) invalid();
    const recognized = suppressed || Boolean(mobile) || (candidates.length > 0 && rewriteSocialLinks(entry.source) !== entry.source) || Boolean(article) || Boolean(pixiv);
    const providerIds = suppressed ? ['none'] : mobile ? SOCIAL_PROVIDERS.filter(provider => provider.platform === mobile).map(provider => provider.id)
      : candidates.length ? candidates.map(candidate => candidate.providerId) : article ? ['article-metadata'] : pixiv ? ['pixiv'] : ['none'];
    for (const provider of providerIds) {
      const key = `${provider}/${shape}`;
      const row = groups.get(key) ?? { provider, shape, attempted: 0, observed: 0 };
      row.attempted++; row.observed += Number(recognized); groups.set(key, row);
    }
  }
  return [...groups.values()].sort((a, b) => `${a.provider}/${a.shape}`.localeCompare(`${b.provider}/${b.shape}`, 'en'));
}

export function recognitionObservations(corpus, date) {
  return validateObservations(corpusCoverage(corpus).map(group => ({ ...group, date, stage: 'recognition', controlled: true, complete: true })));
}

/** Each cell is one provider/shape/stage/client, with no cross-stage or provider-wide inference. */
export function buildSupportSnapshot(corpus, observations, { asOf } = {}) {
  if (!validDate(asOf)) invalid();
  const records = validateObservations(observations);
  if (records.some(item => item.date > asOf)) invalid();
  const rows = [];
  for (const group of corpusCoverage(corpus)) {
    for (const stage of STAGES) {
      for (const client of stage === 'client-playback' ? CLIENTS : [undefined]) {
        const matching = records.filter(item => item.provider === group.provider && item.shape === group.shape && item.stage === stage && item.client === client);
        // One reviewed aggregate per cell/date; ambiguous duplicate aggregates are rejected.
        if (new Set(matching.map(item => item.date)).size !== matching.length) invalid();
        const last = matching.sort((a, b) => b.date.localeCompare(a.date))[0];
        if (last && last.date > asOf) invalid();
        const fresh = last && (Date.parse(asOf) - Date.parse(last.date)) / 86_400_000 <= REVIEW_DAYS;
        const known = fresh && last.complete && last.controlled && last.attempted > 0;
        rows.push({ date: last?.date ?? null, stage, provider: group.provider, shape: group.shape,
          attempted: last?.attempted ?? 0, observed: last?.observed ?? 0, ...(client ? { client } : {}),
          status: known ? (last.observed === last.attempted ? 'Observed' : 'Failed') : 'Unknown' });
      }
    }
  }
  return { asOf, reviewDays: REVIEW_DAYS, rows };
}

/** Validate again at the rendering boundary, so callers cannot bypass the input sanitizer. */
export function renderSupportSnapshot(snapshot) {
  exactKeys(snapshot, ['asOf', 'reviewDays', 'rows']);
  if (!validDate(snapshot.asOf) || snapshot.reviewDays !== REVIEW_DAYS || !Array.isArray(snapshot.rows)) invalid();
  for (const row of snapshot.rows) {
    exactKeys(row, ['date', 'stage', 'provider', 'shape', 'attempted', 'observed', 'client', 'status']);
    if (!['Observed', 'Failed', 'Unknown'].includes(row.status)) invalid();
    validateObservations([{ ...Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'status')),
      date: row.date ?? snapshot.asOf, controlled: true, complete: true }]);
    if (row.date && row.date > snapshot.asOf) invalid();
    if (row.status !== 'Unknown' && (!row.date || row.attempted === 0 ||
        (Date.parse(snapshot.asOf) - Date.parse(row.date)) / 86_400_000 > REVIEW_DAYS ||
        (row.status === 'Observed') !== (row.observed === row.attempted))) invalid();
  }
  const missing = snapshot.rows.filter(row => row.status === 'Unknown');
  const gaps = new Map();
  for (const row of missing) {
    const key = row.stage + (row.client ? '/' + row.client : '');
    gaps.set(key, (gaps.get(key) ?? 0) + 1);
  }
  const lines = [`Snapshot reviewed ${snapshot.asOf}; review window ${REVIEW_DAYS} days.`,
    'Unit: controlled corpus samples per provider, shape and stage. Observed means the recorded stage expectation was met for every attempted sample.',
    'Failed describes only the attempted samples. Unknown covers missing, incomplete, zero-sample, uncontrolled or expired observations; dates and counts remain historical.',
    `Coverage gaps: ${missing.length ? [...gaps].map(([key, count]) => `${key}: ${count} Unknown cells`).join('; ') : 'none in these cells'}. See rows for provider and shape.`,
    '', '| Last recorded date | Stage | Provider | Supported shape | Attempted / observed | Client | Observation |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...snapshot.rows.map(row => `| ${row.date ?? 'none'} | ${row.stage} | ${row.provider} | ${row.shape} | ${row.attempted} / ${row.observed} | ${row.client ?? '-'} | ${row.status} |`)];
  return lines.join('\n') + '\n';
}

export async function runSupportReport(args, { write = value => process.stdout.write(value) } = {}) {
  try {
    let corpus = 'ops/preview-corpus.json', observations = 'ops/preview-observations.json', asOf, recognition = false, json = false;
    const seen = new Set();
    for (let index = 0; index < args.length; index++) {
      const key = args[index];
      if (seen.has(key)) invalid(); seen.add(key);
      if (key === '--recognition') recognition = true;
      else if (key === '--json') json = true;
      else {
        const value = args[++index];
        if (!value || value.startsWith('--')) invalid();
        if (key === '--as-of') asOf = value;
        else if (key === '--corpus') corpus = value;
        else if (key === '--observations') observations = value;
        else invalid();
      }
    }
    const entries = parseCorpus(await readFile(corpus, 'utf8'));
    const records = validateObservations(JSON.parse(await readFile(observations, 'utf8')));
    if (recognition) records.push(...recognitionObservations(entries, asOf));
    const report = buildSupportSnapshot(entries, records, { asOf });
    // Rendering is also the final output validation for JSON.
    const markdown = renderSupportSnapshot(report);
    write(json ? JSON.stringify(report) + '\n' : markdown);
    return 0;
  } catch { write(JSON.stringify({ error: 'support_report_failed', usage: 'npm run report:support -- --as-of YYYY-MM-DD [--recognition] [--json] [--observations PATH] [--corpus PATH]' }) + '\n'); return 2; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await runSupportReport(process.argv.slice(2));
}
