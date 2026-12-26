import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';

export const REPORT_RETENTION_DAYS = 30;
const DAY = 86_400_000, MAX_OPEN = 200, PER_PERSON_A_DAY = 5, MAX_NOTES = 10;

/** What the person reported, before the store adds an ID and time. */
export interface ReportDetails {
  guildId: string | null; channelId: string | null;
  /** Absent for /report, which names no message. */
  messageId?: string;
  /** The message was sent by Linky; otherwise only its links are kept. */
  fromLinky?: boolean;
  links: string[];
  /** The words Linky's own card showed. */
  card?: string;
  version: string;
}
export interface Report extends ReportDetails {
  id: string; createdAt: string;
  notes: { at: string; reporterId: string; text: string }[];
}
export type ReportResult = { outcome: 'saved' | 'merged'; report: Report } | { outcome: 'person-limit' | 'full' };

/**
 * One file per report: open ones in `open`, and the operator moves handled ones to `done`. Separate files let the
 * operator's tools do that while the bot runs. Both are deleted 30 days after the report.
 */
export class ReportStore {
  private pending: Promise<unknown> = Promise.resolve();
  private readonly directory: string;

  constructor(directory: string, private readonly now: () => number = Date.now) { this.directory = resolve(directory); }

  add(details: ReportDetails, reporterId: string, text: string): Promise<ReportResult> {
    return this.queue(async () => {
      const open = await this.read('open'), done = await this.read('done'), at = new Date(this.now()).toISOString();
      const recent = [...open, ...done].flatMap(report => report.notes)
        .filter(note => note.reporterId === reporterId && Date.parse(note.at) > this.now() - DAY);
      if (recent.length >= PER_PERSON_A_DAY) return { outcome: 'person-limit' };
      const note = { at, reporterId, text };
      const same = details.messageId ? open.find(report => report.messageId === details.messageId) : undefined;
      if (same) {
        if (same.notes.length < MAX_NOTES) await this.save({ ...same, notes: [...same.notes, note] });
        return { outcome: 'merged', report: same };
      }
      if (open.length >= MAX_OPEN) return { outcome: 'full' };
      const report: Report = { id: `${this.now().toString(36)}-${randomBytes(3).toString('hex')}`, createdAt: at, ...details, notes: [note] };
      await this.save(report);
      return { outcome: 'saved', report };
    });
  }

  /** Delete reports past their 30 days. */
  prune(): Promise<void> { return this.queue(async () => { await this.read('open'); await this.read('done'); }); }

  flush(): Promise<unknown> { return this.pending; }

  private save(report: Report): Promise<void> {
    return atomicWrite(join(this.directory, 'open', `${report.id}.json`), `${JSON.stringify(report, null, 2)}\n`);
  }

  private async read(state: 'open' | 'done'): Promise<Report[]> {
    const directory = join(this.directory, state);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const reports: Report[] = [];
    for (const name of await readdir(directory)) {
      if (!/^[a-z0-9]+-[a-f0-9]{6}\.json$/.test(name)) continue;
      const path = join(directory, name), createdAt = parseInt(name, 36);
      if (createdAt < this.now() - REPORT_RETENTION_DAYS * DAY) { await unlink(path).catch(() => {}); continue; }
      // The operator may move a file between the listing and this read.
      try { reports.push(JSON.parse(await readFile(path, 'utf8')) as Report); } catch { /* handled or damaged */ }
    }
    return reports;
  }

  private queue<T>(run: () => Promise<T>): Promise<T> {
    const result = this.pending.then(run);
    this.pending = result.catch(() => {});
    return result;
  }
}
