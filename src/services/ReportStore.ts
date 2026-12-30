import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import type { ReportedAttempt } from './DeliveryDiagnostics';

export const REPORT_RETENTION_DAYS = 30;
const DAY = 86_400_000, MAX_OPEN = 200, PER_PERSON_A_DAY = 5, MAX_NOTES = 10, MAX_IMAGE_BYTES = 200 * 1024 * 1024;
const REPORT_ID = /^[a-z0-9]+-[a-f0-9]{6}$/;
const FILE = /^[a-z0-9]+-[a-f0-9]{6}\.json$/, IMAGE = /^[a-z0-9]+-[a-f0-9]{6}-\d+-\d+\.(?:png|jpg|webp)$/;

export type ReportKind = 'broken' | 'looks-wrong';
interface MessageParts { content: string; embeds: unknown[]; components: unknown[]; attachments: { name: string; type: string | null; size: number }[] }
/** New copies contain the reporter's own guild text and attachment metadata. Older copies may include cards and forwards. */
export interface MessageCopy extends MessageParts { type: number; forwarded?: MessageParts[]; cut?: true }
/** What is known about the reported message, before the store adds an ID and time. */
export interface ReportDetails {
  guildId: string | null; channelId: string | null;
  /** Absent for /report, which names no message. */
  messageId?: string;
  fromLinky?: boolean;
  links: string[];
  message?: MessageCopy;
  /** What Linky's delivery log holds for this message; empty when it never tried. */
  attempts?: ReportedAttempt[];
  version: string;
}
/** The optional form. */
export interface ReportExtra { text?: string; link?: string; device?: string; images?: ReportImage[] }
export interface ReportImage { bytes: Buffer; extension: 'png' | 'jpg' | 'webp' }
export interface ReportNote { at: string; reporterId: string; kind: ReportKind; text?: string; link?: string; device?: string; images?: string[] }
export interface Report extends ReportDetails { id: string; createdAt: string; notes: ReportNote[] }
/** Names one person's note, so the form can add to it. */
export interface NoteReference { reportId: string; note: number }
export type ReportResult = { outcome: 'saved'; reference: NoteReference; images: number } | { outcome: 'person-limit' | 'full' };
export interface ReportStoreOptions {
  /** Test seam; production writes private files atomically. */
  write?: (path: string, content: string | Uint8Array) => Promise<void>;
  /** Test seam; production deletes files directly. */
  remove?: (path: string) => Promise<void>;
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

function createdAt(name: string): number {
  return parseInt(name.split('-', 1)[0], 36);
}

function deletionError(failures: unknown[], subject: 'expired report' | 'orphan screenshot'): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(
    `Could not delete ${failures.length} ${subject} ${failures.length === 1 ? 'file' : 'files'}`,
  );
  const code = failures.map(errorCode).find(Boolean);
  if (code) error.code = code;
  return error;
}

/**
 * One file per report: open ones in `open`, and the operator moves handled ones to `done`. Separate files let the
 * operator's tools do that while the bot runs. Screenshots are in `images`. All are deleted 30 days after the report.
 */
export class ReportStore {
  private pending: Promise<unknown> = Promise.resolve();
  private readonly directory: string;
  private readonly write: (path: string, content: string | Uint8Array) => Promise<void>;
  private readonly remove: (path: string) => Promise<void>;

  constructor(directory: string, private readonly now: () => number = Date.now, options: ReportStoreOptions = {}) {
    this.directory = resolve(directory);
    this.write = options.write ?? atomicWrite;
    this.remove = options.remove ?? unlink;
  }

  add(details: ReportDetails, reporterId: string, kind: ReportKind, extra: ReportExtra = {}): Promise<ReportResult> {
    return this.queue(async () => {
      const open = await this.read('open'), done = await this.read('done');
      const doneIds = new Set(done.map(report => report.id));
      const activeOpen = open.filter(report => !doneIds.has(report.id));
      const now = this.now(), at = new Date(now).toISOString();
      const recent = [...activeOpen, ...done].flatMap(report => report.notes)
        .filter(note => note.reporterId === reporterId && Date.parse(note.at) > now - DAY);
      if (recent.length >= PER_PERSON_A_DAY) return { outcome: 'person-limit' };
      const same = details.messageId ? activeOpen.find(report => report.messageId === details.messageId) : undefined;
      if (same ? same.notes.length >= MAX_NOTES : activeOpen.length >= MAX_OPEN) return { outcome: 'full' };

      if (same) {
        const merged = await this.appendToExisting(same, details, reporterId, kind, at, extra);
        if (merged) return merged;
        // The existing report was handled, removed, or expired while screenshots were written; open a fresh one if room remains.
        if ((await this.read('open')).length >= MAX_OPEN) return { outcome: 'full' };
      }

      return this.createReport(details, reporterId, kind, extra);
    });
  }

  /** Add the form's answers to a note already sent. Undefined when the operator has handled the report meanwhile. */
  describe(reference: NoteReference, extra: ReportExtra): Promise<{ images: number } | undefined> {
    return this.queue(async () => {
      if (!this.validReference(reference)) return;
      const initial = (await this.read('open')).find(({ id }) => id === reference.reportId);
      const initialNote = initial?.notes[reference.note];
      if (!initial || !initialNote || await this.archived(reference.reportId)) return;

      const written: string[] = [];
      try {
        const answers = await this.extra(reference, extra, written, initialNote.images);
        if (this.isExpired(reference.reportId)) return await this.discard(written, 'expired report', this.reportPath(reference.reportId));
        // Screenshots are slow to write, so the report is re-read after them in case the operator moved it meanwhile.
        const report = extra.images?.length ? await this.readOpen(reference.reportId) : initial;
        const note = report?.notes[reference.note];
        if (!report || !note) return await this.discard(written, 'orphan screenshot');
        Object.assign(note, answers);
        const images = written.length;
        if (!await this.save(report, written, true)) return;
        return { images };
      } catch (error) {
        await this.removeFiles(written);
        throw error;
      }
    });
  }

  /** Delete reports past their 30 days. */
  prune(): Promise<void> {
    return this.queue(async () => {
      const failures: unknown[] = [];
      for (const [folder, pattern] of [['open', FILE], ['done', FILE], ['images', IMAGE]] as const) {
        try { failures.push(...(await this.sweep(folder, pattern)).failures); }
        catch (error) { failures.push(error); }
      }
      if (failures.length) throw deletionError(failures, 'expired report');
    });
  }

  flush(): Promise<unknown> { return this.pending; }

  private async appendToExisting(
    same: Report, details: ReportDetails, reporterId: string, kind: ReportKind, at: string, extra: ReportExtra,
  ): Promise<ReportResult | undefined> {
    const reference: NoteReference = { reportId: same.id, note: same.notes.length };
    const written: string[] = [];
    try {
      const answers = await this.extra(reference, extra, written);
      if (this.isExpired(same.id)) return await this.discard(written, 'expired report', this.reportPath(same.id));
      const current = extra.images?.length ? await this.readOpen(same.id) : same;
      if (current?.notes.length !== reference.note) {
        await this.discard(written, 'orphan screenshot');
        return current && current.notes.length >= MAX_NOTES ? { outcome: 'full' } : undefined;
      }
      const note: ReportNote = { at, reporterId, kind, ...answers };
      current.notes.push(note);
      if (details.attempts) current.attempts = details.attempts;
      if (!await this.save(current, written, true)) return;
      return { outcome: 'saved', reference, images: note.images?.length ?? 0 };
    } catch (error) {
      await this.removeFiles(written);
      throw error;
    }
  }

  private async createReport(details: ReportDetails, reporterId: string, kind: ReportKind, extra: ReportExtra): Promise<ReportResult> {
    const now = this.now(), at = new Date(now).toISOString();
    let id: string;
    do { id = `${now.toString(36)}-${randomBytes(3).toString('hex')}`; }
    while (await this.exists(this.reportPath(id)) || await this.archived(id));
    const report: Report = { id, createdAt: at, ...details, notes: [] };
    const reference: NoteReference = { reportId: report.id, note: 0 };
    const written: string[] = [];
    try {
      const answers = await this.extra(reference, extra, written);
      if (this.isExpired(report.id)) {
        await this.discard(written, 'expired report');
        throw new Error('Report expired before it could be saved');
      }
      const note: ReportNote = { at, reporterId, kind, ...answers };
      report.notes.push(note);
      await this.save(report, written, false);
      return { outcome: 'saved', reference, images: note.images?.length ?? 0 };
    } catch (error) {
      await this.removeFiles(written);
      throw error;
    }
  }

  private validReference(reference: NoteReference): boolean {
    return REPORT_ID.test(reference.reportId) && Number.isSafeInteger(reference.note) && reference.note >= 0;
  }

  private isExpired(name: string, now = this.now()): boolean {
    return createdAt(name) <= now - REPORT_RETENTION_DAYS * DAY;
  }

  private reportPath(reportId: string): string {
    return join(this.directory, 'open', `${reportId}.json`);
  }

  /** Lists each new screenshot in `written` before writing it, so a failure can delete it; `kept` ones are already on the note. */
  private async extra(
    { reportId, note }: NoteReference, { images = [], ...answers }: ReportExtra, written: string[], kept: string[] = [],
  ): Promise<Partial<ReportNote>> {
    let used = images.length ? await this.images() : 0;
    const names = [...kept];
    for (const { bytes, extension } of images) {
      if (names.length >= 3 || (used += bytes.length) > MAX_IMAGE_BYTES) break;
      // The previous JSON can still be archived. Never overwrite any image it names.
      let index = names.length;
      while (names.includes(`${reportId}-${note}-${index}.${extension}`)) index++;
      const name = `${reportId}-${note}-${index}.${extension}`, path = join(this.directory, 'images', name);
      written.push(path);
      await this.write(path, bytes);
      names.push(name);
    }
    return { ...answers, ...(names.length ? { images: names } : {}) };
  }

  private async exists(path: string): Promise<boolean> {
    try { await stat(path); return true; }
    catch (error) { if (errorCode(error) === 'ENOENT') return false; throw error; }
  }

  private archived(id: string): Promise<boolean> {
    return this.exists(join(this.directory, 'done', `${id}.json`));
  }

  /** One serialized writer and an operator who only renames open to done without overwriting. */
  private async save(report: Report, written: string[], updating: boolean): Promise<boolean> {
    const path = this.reportPath(report.id);
    const body = `${JSON.stringify(report, null, 2)}\n`;
    try { await this.write(path, body); }
    catch (error) {
      // Directory sync can fail after rename. Keep images if either file owns them or we cannot tell.
      if (written.length) {
        for (const candidate of [path, join(this.directory, 'done', `${report.id}.json`)]) {
          try { if (await readFile(candidate, 'utf8') === body) written.length = 0; }
          catch (readError) { if (errorCode(readError) !== 'ENOENT') written.length = 0; }
        }
      }
      throw error;
    }
    // Once published, a failed archive check must not let the caller unlink potentially committed images.
    const published = written.splice(0);
    if (!updating || !await this.archived(report.id)) return true;
    // A move before our write leaves both files. Only the new open copy is ours to undo.
    // A move after our write leaves just done, which already includes the new note and its images.
    try { await this.remove(path); }
    catch (error) {
      if (errorCode(error) === 'ENOENT') return true;
      throw new Error('Could not reconcile an archived report');
    }
    await this.discard(published, 'orphan screenshot');
    return false;
  }

  /** Delete every file it can and return the failures. A file already gone is not one. */
  private async removeFiles(paths: string[]): Promise<unknown[]> {
    const failures: unknown[] = [];
    for (const path of paths) {
      try { await this.remove(path); }
      catch (error) { if (errorCode(error) !== 'ENOENT') failures.push(error); }
    }
    return failures;
  }

  /** Delete screenshots that no report will name, and any other `paths`. Empties `written`, so they are not deleted twice. */
  private async discard(written: string[], subject: 'expired report' | 'orphan screenshot', ...paths: string[]): Promise<undefined> {
    const failures = await this.removeFiles([...written.splice(0), ...paths]);
    if (failures.length) throw deletionError(failures, subject);
  }

  /** Delete a folder's expired files; returns the paths kept and the deletions that failed. */
  private async sweep(folder: string, pattern: RegExp): Promise<{ kept: string[]; failures: unknown[] }> {
    const directory = join(this.directory, folder), now = this.now();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const kept: string[] = [], expired: string[] = [];
    for (const name of await readdir(directory)) {
      // Every name starts with the time of its report.
      if (pattern.test(name)) (this.isExpired(name, now) ? expired : kept).push(join(directory, name));
    }
    return { kept, failures: await this.removeFiles(expired) };
  }

  private async list(folder: string, pattern: RegExp): Promise<string[]> {
    const { kept, failures } = await this.sweep(folder, pattern);
    if (failures.length) throw deletionError(failures, 'expired report');
    return kept;
  }

  /** Bytes of screenshots kept, after deleting old ones. */
  private async images(): Promise<number> {
    let total = 0;
    for (const path of await this.list('images', IMAGE)) {
      try { total += (await stat(path)).size; }
      catch (error) { if (errorCode(error) !== 'ENOENT') throw error; }
    }
    return total;
  }

  /** Undefined when the operator has moved the file or it is damaged. */
  private async load(path: string): Promise<Report | undefined> {
    try {
      const report = JSON.parse(await readFile(path, 'utf8')) as Report | null;
      return report && Array.isArray(report.notes) ? report : undefined;
    } catch { return undefined; }
  }

  private async readOpen(reportId: string): Promise<Report | undefined> {
    const report = await this.load(this.reportPath(reportId));
    return report?.id === reportId ? report : undefined;
  }

  private async read(state: 'open' | 'done'): Promise<Report[]> {
    const reports: Report[] = [];
    for (const path of await this.list(state, FILE)) {
      const report = await this.load(path);
      if (report) reports.push(report);
    }
    return reports;
  }

  private queue<T>(run: () => Promise<T>): Promise<T> {
    const result = this.pending.then(run);
    this.pending = result.catch(() => {});
    return result;
  }
}
