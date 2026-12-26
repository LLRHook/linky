import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import type { ArchivedDelivery } from './DeliveryArchive';

export const REPORT_RETENTION_DAYS = 30;
const DAY = 86_400_000, MAX_OPEN = 200, PER_PERSON_A_DAY = 5, MAX_NOTES = 10, MAX_IMAGE_BYTES = 200 * 1024 * 1024;
const FILE = /^[a-z0-9]+-[a-f0-9]{6}\.json$/, IMAGE = /^[a-z0-9]+-[a-f0-9]{6}-\d+-\d+\.(?:png|jpg|webp)$/;

export type ReportKind = 'broken' | 'looks-wrong';
/** A copy of the reported message as Discord sent it, without its author. */
export interface MessageCopy { content: string; embeds: unknown[]; components: unknown[]; attachments: { name: string; type: string | null; size: number }[]; cut?: true }
/** What is known about the reported message, before the store adds an ID and time. */
export interface ReportDetails {
  guildId: string | null; channelId: string | null;
  /** Absent for /report, which names no message. */
  messageId?: string;
  fromLinky?: boolean;
  links: string[];
  message?: MessageCopy;
  /** What Linky's delivery log holds for this message; empty when it never tried. */
  attempts?: ArchivedDelivery[];
  version: string;
}
/** The optional form. */
export interface ReportExtra { text?: string; link?: string; device?: string; images?: ReportImage[] }
export interface ReportImage { bytes: Buffer; extension: 'png' | 'jpg' | 'webp' }
export interface ReportNote { at: string; reporterId: string; kind: ReportKind; text?: string; link?: string; device?: string; images?: string[] }
export interface Report extends ReportDetails { id: string; createdAt: string; notes: ReportNote[] }
/** Names one person's note, so the form can add to it. */
export interface NoteReference { reportId: string; note: number }
export type ReportResult = { outcome: 'saved'; reference: NoteReference } | { outcome: 'person-limit' | 'full' };

/**
 * One file per report: open ones in `open`, and the operator moves handled ones to `done`. Separate files let the
 * operator's tools do that while the bot runs. Screenshots are in `images`. All are deleted 30 days after the report.
 */
export class ReportStore {
  private pending: Promise<unknown> = Promise.resolve();
  private readonly directory: string;

  constructor(directory: string, private readonly now: () => number = Date.now) { this.directory = resolve(directory); }

  add(details: ReportDetails, reporterId: string, kind: ReportKind, extra: ReportExtra = {}): Promise<ReportResult> {
    return this.queue(async () => {
      const open = await this.read('open'), done = await this.read('done'), at = new Date(this.now()).toISOString();
      const recent = [...open, ...done].flatMap(report => report.notes)
        .filter(note => note.reporterId === reporterId && Date.parse(note.at) > this.now() - DAY);
      if (recent.length >= PER_PERSON_A_DAY) return { outcome: 'person-limit' };
      const same = details.messageId ? open.find(report => report.messageId === details.messageId) : undefined;
      if (same ? same.notes.length >= MAX_NOTES : open.length >= MAX_OPEN) return { outcome: 'full' };
      const report: Report = same ?? { id: `${this.now().toString(36)}-${randomBytes(3).toString('hex')}`, createdAt: at, ...details, notes: [] };
      const reference = { reportId: report.id, note: report.notes.length };
      report.notes.push({ at, reporterId, kind, ...await this.extra(reference, extra) });
      await this.save(report);
      return { outcome: 'saved', reference };
    });
  }

  /** Add the form's answers to a note already sent. False when the operator has handled the report meanwhile. */
  describe(reference: NoteReference, extra: ReportExtra): Promise<boolean> {
    return this.queue(async () => {
      const report = (await this.read('open')).find(({ id }) => id === reference.reportId), note = report?.notes[reference.note];
      if (!report || !note) return false;
      Object.assign(note, await this.extra(reference, extra));
      await this.save(report);
      return true;
    });
  }

  /** Delete reports past their 30 days. */
  prune(): Promise<void> { return this.queue(async () => { await this.read('open'); await this.read('done'); await this.images(); }); }

  flush(): Promise<unknown> { return this.pending; }

  private async extra({ reportId, note }: NoteReference, { images = [], ...answers }: ReportExtra): Promise<Partial<ReportNote>> {
    let used = images.length ? await this.images() : 0;
    const names: string[] = [];
    for (const [index, { bytes, extension }] of images.entries()) {
      if ((used += bytes.length) > MAX_IMAGE_BYTES) break;
      const name = `${reportId}-${note}-${index}.${extension}`;
      await atomicWrite(join(this.directory, 'images', name), bytes);
      names.push(name);
    }
    return { ...answers, ...(names.length ? { images: names } : {}) };
  }

  private save(report: Report): Promise<void> {
    return atomicWrite(join(this.directory, 'open', `${report.id}.json`), `${JSON.stringify(report, null, 2)}\n`);
  }

  private async list(folder: string, pattern: RegExp): Promise<string[]> {
    const directory = join(this.directory, folder);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const kept: string[] = [];
    for (const name of await readdir(directory)) {
      if (!pattern.test(name)) continue;
      // Every name starts with the time of its report.
      if (parseInt(name, 36) < this.now() - REPORT_RETENTION_DAYS * DAY) await unlink(join(directory, name)).catch(() => {});
      else kept.push(join(directory, name));
    }
    return kept;
  }

  /** Bytes of screenshots kept, after deleting old ones. */
  private async images(): Promise<number> {
    let total = 0;
    for (const path of await this.list('images', IMAGE)) total += (await stat(path)).size;
    return total;
  }

  private async read(state: 'open' | 'done'): Promise<Report[]> {
    const reports: Report[] = [];
    for (const path of await this.list(state, FILE)) {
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
