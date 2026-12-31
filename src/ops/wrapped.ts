import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { DAY_MS, readUsageDay, SLOTS, utcDate, utcSlot } from '../services/UsageCounts';

type Counts = Record<string, number>;
interface Day {
  day: string;
  status: 'sampled' | 'partial' | 'missing' | 'unreadable';
  sampledSlots: number;
  elapsedSlots: number;
  counts: Counts | null;
}

function tally(counts: Counts, key: string, n: number): void {
  counts[key] = (counts[key] ?? 0) + n;
}

function ranked(counts: Counts): Counts {
  return Object.fromEntries(Object.entries(counts).sort(([a, n], [b, m]) => m - n || a.localeCompare(b, 'en')));
}

function peak(counts: Counts) {
  const maximum = Math.max(0, ...Object.values(counts));
  return maximum ? { count: maximum, days: Object.keys(counts).filter(day => counts[day] === maximum) } : null;
}

function summarize(days: Day[]) {
  const observed = days.filter(row => row.counts !== null);
  const coverage = {
    observedDays: observed.length, elapsedDays: days.length,
    sampledSlots: days.reduce((sum, row) => sum + row.sampledSlots, 0),
    elapsedSlots: days.reduce((sum, row) => sum + row.elapsedSlots, 0),
    missingDays: days.filter(row => row.status === 'missing').map(row => row.day),
    unreadableDays: days.filter(row => row.status === 'unreadable').map(row => row.day),
    partialDays: days.filter(row => row.status === 'partial').map(row => row.day),
  };
  if (!observed.length) return { coverage, totals: null };
  let calls = 0, attempts = 0;
  const actions: Counts = {}, byKind: Counts = {}, modes: Counts = {}, platforms: Counts = {}, outcomes: Counts = {};
  const byPlatform: Record<string, { modes: Counts; outcomes: Counts }> = {};
  const confirmedByPlatform: Counts = {}, paths: Counts = {}, cache: Counts = {}, latency: Counts = {};
  const callsPerDay: Counts = {}, attemptsPerDay: Counts = {};
  for (const { day, counts } of observed) {
    for (const [key, n] of Object.entries(counts!)) {
      const [category, label, platform, outcome] = key.split('.');
      switch (category) {
        case 'call':
          calls += n;
          tally(callsPerDay, day, n);
          tally(byKind, label, n);
          tally(actions, key.slice(5), n);
          break;
        case 'attempt':
          attempts += n;
          tally(attemptsPerDay, day, n);
          tally(modes, label, n);
          tally(platforms, platform, n);
          tally(outcomes, outcome, n);
          const details = byPlatform[platform] ??= { modes: {}, outcomes: {} };
          tally(details.modes, label, n);
          tally(details.outcomes, outcome, n);
          if (outcome === 'confirmed') tally(confirmedByPlatform, platform, n);
          break;
        case 'path': tally(paths, label, n); break;
        case 'cache': tally(cache, label, n); break;
        case 'latency': tally(latency, label, n); break;
      }
    }
  }
  return { coverage, totals: {
    calls, attempts, confirmed: outcomes.confirmed ?? 0,
    actions: ranked(actions), callsByKind: ranked(byKind), platforms: ranked(platforms),
    byPlatform,
    confirmedByPlatform: ranked(confirmedByPlatform), modes: ranked(modes), outcomes: ranked(outcomes),
    paths: ranked(paths), cache: ranked(cache), latency: ranked(latency),
    peakCalls: peak(callsPerDay), peakAttempts: peak(attemptsPerDay),
  } };
}

/** Read only expected UTC dates. Never open settings, event archives or diagnostic records. */
export async function wrappedReport(directory: string, year: number, now = Date.now()) {
  const current = new Date(now).getUTCFullYear();
  if (year !== current && year !== current - 1) throw Error('unsupported_year');
  const start = Date.UTC(year, 0, 1);
  const end = Math.min(Date.UTC(year + 1, 0, 1) - 1, now);
  const days: Day[] = [];
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('invalid_directory');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  for (let ms = start; ms <= end; ms += DAY_MS) {
    const day = utcDate(ms);
    const elapsedSlots = day === utcDate(now) ? utcSlot(now) + 1 : SLOTS;
    try {
      const { samples, counts } = await readUsageDay(directory, day);
      if (samples.some(slot => slot >= elapsedSlots)) throw Error('future_sample');
      days.push({ day, status: samples.length === elapsedSlots ? 'sampled' : 'partial',
        sampledSlots: samples.length, elapsedSlots, counts });
    } catch (err) {
      days.push({ day, status: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable',
        sampledSlots: 0, elapsedSlots, counts: null });
    }
  }
  const months = [...new Set(days.map(row => row.day.slice(0, 7)))].map(month =>
    ({ month, ...summarize(days.filter(row => row.day.startsWith(month))) }));
  return {
    version: 1, year, timezone: 'UTC', from: utcDate(start), through: utcDate(end), inProgress: year === current,
    privateExportExpires: `${year + 2}-01-01`,
    ...summarize(days), months, days,
    notes: [
      'Calls count recognized requests, including repeats. Attempts count live delivery finalizations, including retries.',
      'A call may produce a delivery. Do not add calls and attempts or count them as people, views or likes.',
      'Confirmed is a Linky delivery outcome. It does not establish playback. Mixed includes unclassified attempts.',
      'Each sampled quarter-hour had at least one ready observation. Sampling cannot prove continuous uptime or complete capture.',
      'Missing and unreadable dates are unknown. Totals include only saved counts. Partial days can undercount.',
    ],
  };
}

type Report = Awaited<ReturnType<typeof wrappedReport>>;

export function wrappedCsv(report: Report): string {
  const lines = ['day_utc,coverage,sampled_quarters,elapsed_quarters,metric,count'];
  for (const { day, status, sampledSlots, elapsedSlots, counts } of report.days) {
    const prefix = [day, status, sampledSlots, elapsedSlots].join(',');
    const metrics = Object.entries(counts ?? {}).sort(([a], [b]) => a.localeCompare(b, 'en'));
    // Date, status and keys have closed alphabets. A blank metric preserves quiet and unknown days.
    if (!metrics.length) lines.push(`${prefix},,${counts ? 0 : ''}`);
    for (const [key, value] of metrics) lines.push(`${prefix},${key},${value}`);
  }
  return lines.join('\r\n') + '\r\n';
}

function list(counts: Counts) {
  return Object.entries(counts).map(([key, n]) => `${key} (${n})`).join(', ') || 'none recorded';
}

export function wrappedText(report: Report): string {
  const { totals, coverage: c } = report;
  const lines = [
    `Linky Wrapped ${report.year}  |  ${report.from} through ${report.through} UTC${report.inProgress ? ' (in progress)' : ''}`,
    `${c.observedDays}/${c.elapsedDays} days recorded, ${c.sampledSlots}/${c.elapsedSlots} quarter-hours sampled.`,
    `${c.missingDays.length} missing days, ${c.unreadableDays.length} unreadable, ${c.partialDays.length} partially sampled.`,
  ];
  if (c.unreadableDays.length) lines.push(`Check snapshots for ${c.unreadableDays.join(', ')}.`);
  if (!totals) lines.push('No usable counts for this period. Usage is unknown.');
  else {
    lines.push('', `${totals.calls} feature calls`, list(totals.callsByKind));
    for (const kind of ['slash', 'message', 'button', 'select', 'modal']) {
      const entries = Object.entries(totals.actions).filter(([key]) => key.startsWith(kind + '.'));
      if (entries.length) lines.push(list(Object.fromEntries(entries)));
    }
    lines.push('', `${totals.confirmed} confirmed out of ${totals.attempts} finalized preview attempts`);
    if (totals.attempts) {
      const row = (name: string, ...cells: (number | string)[]) =>
        name.padEnd(14) + cells.map(cell => String(cell).padStart(14)).join('');
      lines.push(row('Platform', 'Attempts', 'Automatic', 'Manual', 'Confirmed'));
      for (const [name, count] of Object.entries(totals.platforms)) {
        const { modes, outcomes } = totals.byPlatform[name];
        lines.push(row(name, count, modes.automatic ?? 0, modes.manual ?? 0, outcomes.confirmed ?? 0));
      }
    }
    lines.push(`Modes   ${list(totals.modes)}`, `Outcomes   ${list(totals.outcomes)}`, `Delivery methods   ${list(totals.paths)}`,
      `Cache   ${list(totals.cache)}`, `Response time   ${list(totals.latency)}`);
    if (totals.peakCalls) lines.push(`Most calls in a UTC day   ${totals.peakCalls.count} on ${totals.peakCalls.days.join(', ')}`);
    if (totals.peakAttempts) lines.push(`Most attempts in a UTC day   ${totals.peakAttempts.count} on ${totals.peakAttempts.days.join(', ')}`);
    lines.push('', 'Month     Days     Calls   Attempts   Confirmed');
    for (const { month, coverage, totals: m } of report.months) {
      const days = `${coverage.observedDays}/${coverage.elapsedDays}`.padEnd(8);
      lines.push(`${month}   ${days} ${m ? `${String(m.calls).padEnd(7)} ${String(m.attempts).padEnd(10)} ${m.confirmed}` : 'unknown'}`);
    }
  }
  return [...lines, '', ...report.notes, `Delete private exports by ${report.privateExportExpires} UTC.`, ''].join('\n');
}

const USAGE = 'node dist/ops/wrapped.js [--year YYYY] [--json | --csv] [--directory PATH]';
export async function main(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({ args, options: {
      year: { type: 'string' }, directory: { type: 'string' }, json: { type: 'boolean' },
      csv: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) { console.log(USAGE); return 0; }
    if ((values.json && values.csv) || (values.year !== undefined && !/^\d{4}$/.test(values.year)) ||
      values.directory === '') throw Error('bad_arguments');
    const now = Date.now(), current = new Date(now).getUTCFullYear();
    const year = Number(values.year ?? current);
    if (year !== current && year !== current - 1) {
      console.error(`Available UTC years are ${current - 1} and ${current}.`);
      return 2;
    }
    const directory = values.directory ?? join(dirname(process.env.LINK_SETTINGS_PATH?.trim() || 'data/servers.json'), 'usage-daily');
    const report = await wrappedReport(directory, year, now);
    process.stdout.write(values.csv ? wrappedCsv(report) : values.json ? JSON.stringify(report) + '\n' : wrappedText(report));
    return report.coverage.unreadableDays.length || !report.totals ? 1 : 0;
  } catch {
    console.error('Could not read Wrapped totals. Check arguments and the private data directory.\n' + USAGE);
    return 2;
  }
}

if (require.main === module) void main(process.argv.slice(2)).then(code => { process.exitCode = code; });
