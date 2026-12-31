import { chmod, lstat, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { readPrivateFile } from './DeliveryArchive';
import { DISCORD_ID } from './LinkConfiguration';
import { USAGE_ACTIONS, type UsageAction } from './UsageActions';
import { utcDate } from './UsageCounts';
import type { PersonalTotals, WrappedAccount, WrappedView } from './WrappedAccount';
import { emptyTotals, MAX_ACCOUNTS, MAX_WRAPPED_BYTES, WrappedSnapshot, type WrappedEntry, type WrappedRecords } from './WrappedSnapshot';

interface Options {
  directory: string;
  key?: string;
  now?: () => number;
  write?: (file: string, data: Buffer) => Promise<void>;
  onWarning?: (reason: 'read' | 'write' | 'shutdown' | 'capacity') => void;
  closeTimeoutMs?: number;
}
const FILE = 'accounts.enc';
const TEMP = /^accounts\.enc\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.tmp$/;
const KINDS = ['slash', 'message', 'button', 'select', 'modal'] as const;
const LIMIT = 1_000_000_000;

/** Separate account store. No interaction or delivery object crosses this boundary. */
export class PersonalWrapped implements WrappedAccount {
  readonly ready: Promise<void>;
  private readonly now: () => number;
  private readonly file: string;
  private codec?: WrappedSnapshot;
  private records: WrappedRecords = new Map();
  private year = 0;
  private dirty = false;
  private uncertain = false;
  private active = false;
  private readonly changing = new Set<string>();
  private readonly warnings = new Set<string>();
  private tail: Promise<boolean> = Promise.resolve(true);
  private timer?: NodeJS.Timeout;
  private flushing = false;
  private closing?: Promise<boolean>;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
    this.file = join(options.directory, FILE);
    this.ready = this.load().catch(() => { this.warn('read'); });
  }

  private warn(reason: Parameters<NonNullable<Options['onWarning']>>[0]): void {
    if (this.warnings.has(reason)) return;
    this.warnings.add(reason);
    try { this.options.onWarning?.(reason); } catch { /* A warning cannot prevent an ordinary preview. */ }
  }

  private async load(): Promise<void> {
    const { directory, key } = this.options;
    if (!key) return;
    const codec = new WrappedSnapshot(key);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const dir = await lstat(directory);
    if (!dir.isDirectory() || dir.isSymbolicLink()) throw Error('invalid_directory');
    if (process.platform !== 'win32' && (dir.mode & 0o077)) await chmod(directory, 0o700);
    // Only remnants of this single writer's interrupted atomic replacements can be removed.
    for (const name of await readdir(directory)) if (TEMP.test(name)) await unlink(join(directory, name));
    try {
      const data = await readPrivateFile(this.file, MAX_WRAPPED_BYTES);
      this.records = codec.open(data, utcDate(this.now()));
      if (process.platform !== 'win32') await chmod(this.file, 0o600);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.dirty = true;
    }
    this.codec = codec;
    this.advance();
    // Verify writable private storage on first use, before any user is enrolled.
    if (this.dirty && !await this.save()) return;
    this.active = true;
    if (!this.closing) this.timer = setInterval(() => {
      if (!this.changing.size && !this.flushing) {
        this.flushing = true;
        void this.flush().finally(() => { this.flushing = false; });
      }
    }, 30_000).unref();
  }

  /** An enrolment creates a zero year. Thereafter only activity extends the retention window. */
  private advance(instant = this.now()): void {
    const year = new Date(instant).getUTCFullYear();
    if (year <= this.year) return;
    this.year = year;
    for (const [key, record] of this.records) {
      if (record === null) continue; // Expiring an off preference would silently resume counting.
      for (const entry of Object.keys(record.years)) if (Number(entry) < year - 1) {
        delete record.years[entry];
        this.dirty = true;
      }
      if (!Object.keys(record.years).length) this.records.delete(key);
    }
  }

  private keyFor(id: string, instant = this.now()): string | undefined {
    if (!this.active || this.closing || typeof id !== 'string' || !DISCORD_ID.test(id)) return;
    this.advance(instant);
    return this.codec?.reference(id);
  }

  view(id: string, year: number): WrappedView {
    const key = this.keyFor(id);
    if (!key || this.uncertain || this.changing.has(key) || (year !== this.year && year !== this.year - 1))
      return { status: 'unavailable' };
    const record = this.records.get(key);
    if (record === null) return { status: 'stopped' };
    if (!record) return { status: 'inactive' };
    return { status: 'active', since: record.since, totals: year < Number(record.since.slice(0, 4)) ? null :
      { ...(record.years[year] ?? emptyTotals()) } };
  }

  /** Only /fix and /wrapped call this. Start synchronously so even the first request and its
   * attempts can count, without putting the disk writer on the preview delivery path. */
  start(id: string): boolean {
    const instant = this.now();
    const key = this.keyFor(id, instant);
    if (!key || this.uncertain || this.changing.has(key)) return false;
    if (this.records.has(key)) return this.records.get(key) !== null;
    if (this.records.size >= MAX_ACCOUNTS) { this.warn('capacity'); return false; }
    this.records.set(key, { since: utcDate(instant), years: { [this.year]: emptyTotals() } });
    this.dirty = true;
    return true;
  }

  enable(id: string): Promise<boolean> { return this.change(id, 'enable'); }
  stop(id: string): Promise<boolean> { return this.change(id, 'stop'); }
  /** Offline operator procedure for verified requests to forget even the off preference. */
  remove(id: string): Promise<boolean> { return this.change(id, 'erase'); }

  private async change(id: string, action: 'enable' | 'stop' | 'erase'): Promise<boolean> {
    const key = this.keyFor(id);
    if (!key || this.uncertain || this.changing.has(key) || this.changing.size >= 16) return false;
    // Suspend the account synchronously so a double click or a pending preview cannot race erasure.
    this.changing.add(key);
    try {
      return await this.enqueue(async () => {
        if (this.uncertain) return false;
        // The date and first bucket must come from the same instant, even at midnight on New Year's Eve.
        const instant = this.now();
        this.advance(instant);
        // Run erasure through the full save and retry path even when the account expired
        // in memory between the confirmation prompt and the click at New Year.
        const previous = this.records.get(key);
        if (action === 'enable' && previous) return true;
        if (action !== 'erase' && previous === undefined && this.records.size >= MAX_ACCOUNTS) {
          this.warn('capacity');
          return false;
        }
        if (action === 'enable') {
          this.records.set(key, { since: utcDate(instant), years: { [this.year]: emptyTotals() } });
        } else if (action === 'stop') this.records.set(key, null);
        else this.records.delete(key);
        this.dirty = true;
        if (await this.save()) return true;
        // A failed post-rename sync can leave either version on disk. Do not acknowledge a change
        // until committed. Keep a failed deletion stopped and retry the intended safe state.
        if (action === 'stop' || (action === 'enable' && previous === null)) this.records.set(key, null);
        else this.records.delete(key);
        this.uncertain = true;
        return false;
      });
    } finally { this.changing.delete(key); }
  }

  call(id: string, action: UsageAction): void {
    if (!this.records.size || action === 'slash.wrapped' || !USAGE_ACTIONS.includes(action)) return;
    const kind = KINDS.find(label => action.startsWith(label + '.'));
    if (!kind) return;
    const key = this.keyFor(id);
    const entry = key && this.records.get(key);
    if (key && entry && !this.changing.has(key)) this.increment(entry, kind);
  }

  /** A closure belongs to one active period. Starting or restarting during delivery cannot claim it. */
  begin(id: string, mode: 'automatic' | 'manual'): ((confirmed: boolean) => void) | undefined {
    if (!this.records.size || (mode !== 'automatic' && mode !== 'manual')) return;
    const key = this.keyFor(id);
    const owner = key && this.records.get(key);
    if (!key || !owner || this.changing.has(key)) return;
    let finished = false;
    return confirmed => {
      if (finished || this.closing) return;
      finished = true;
      this.advance();
      if (this.records.get(key) === owner && !this.changing.has(key)) this.increment(owner, mode, confirmed);
    };
  }

  private increment(entry: WrappedEntry, kind: Exclude<keyof PersonalTotals, 'confirmed'>, confirmed = false): void {
    const totals = entry.years[this.year] ??= emptyTotals();
    if (totals[kind] >= LIMIT || (confirmed && totals.confirmed >= LIMIT)) { this.warn('capacity'); return; }
    totals[kind]++;
    if (confirmed) totals.confirmed++;
    this.dirty = true;
  }

  private enqueue(fn: () => Promise<boolean>): Promise<boolean> {
    this.tail = this.tail.then(fn).catch(() => { this.warn('write'); return false; });
    return this.tail;
  }

  private async save(): Promise<boolean> {
    if (!this.dirty || !this.codec) return true;
    // Capture synchronously. Later increments set dirty again during the awaited write.
    this.dirty = false;
    try {
      await (this.options.write ?? atomicWrite)(this.file, this.codec.seal(this.records));
      this.uncertain = false;
      this.warnings.delete('write');
      return true;
    } catch {
      this.dirty = true;
      this.warn('write');
      return false;
    }
  }

  flush(): Promise<boolean> {
    return this.enqueue(async () => {
      await this.ready;
      if (!this.active) return !this.options.key;
      this.advance();
      return this.save();
    });
  }

  close(): Promise<boolean> {
    if (!this.closing) {
      clearInterval(this.timer);
      this.closing = new Promise(resolve => {
        const timer = setTimeout(() => { this.warn('shutdown'); resolve(false); }, this.options.closeTimeoutMs ?? 2_000);
        void this.flush().then(ok => { clearTimeout(timer); resolve(ok); });
      });
    }
    return this.closing;
  }
}
