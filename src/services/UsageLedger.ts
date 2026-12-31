import { chmod, lstat, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import type { DeliverySummary } from './DeliveryDiagnostics';
import { USAGE_ACTIONS, type UsageAction } from './UsageActions';
import { attemptKeys, isUsageDay, readUsageDay, utcDate, utcSlot, validDate, type UsageDay } from './UsageCounts';

type Warning = 'read_failed' | 'write_failed' | 'cleanup_failed' | 'buffer_full' | 'close_incomplete';
interface Options {
  directory: string;
  onWarning?: (code: Warning) => void;
  now?: () => number;
  write?: (path: string, content: string) => Promise<void>;
  closeTimeoutMs?: number;
}
interface Pending {
  data: UsageDay;
  loaded: boolean;
  dirty: boolean;
}

const SNAPSHOT = /^(\d{4}-\d\d-\d\d)\.json(?:\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.tmp)?$/;
const FLUSH_MS = 30_000;
const BUFFER_DAYS = 8;

/** Single writer on Linky's data volume. No disk I/O, event queue or Discord objects on the counting path. */
export class UsageLedger {
  private readonly now: () => number;
  private readonly pending = new Map<string, Pending>();
  private readonly warned = new Set<Warning>();
  private cleanedDay?: string;
  private timer?: NodeJS.Timeout;
  private tail = Promise.resolve(true);
  private busy = false;
  private closing?: Promise<boolean>;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
  }

  start(ready: () => boolean): void {
    if (this.timer || this.closing) return;
    const tick = () => {
      if (ready()) this.sample();
      if (!this.busy) void this.flush();
    };
    this.timer = setInterval(tick, FLUSH_MS).unref();
    tick();
  }

  sample(): void {
    const now = this.now();
    const entry = this.entry(utcDate(now));
    const slot = utcSlot(now);
    if (entry && !entry.data.samples.includes(slot)) {
      entry.data.samples.push(slot);
      entry.dirty = true;
    }
  }

  call(action: UsageAction): void {
    if (USAGE_ACTIONS.includes(action)) this.increment([`call.${action}`]);
  }

  delivery(summary: DeliverySummary): void {
    const keys = attemptKeys(summary);
    if (keys.length) this.increment(keys);
  }

  flush(): Promise<boolean> {
    this.busy = true;
    this.tail = this.tail.then(() => this.save()).catch(() => {
      this.warn('write_failed');
      return false;
    }).finally(() => { this.busy = false; });
    return this.tail;
  }

  close(): Promise<boolean> {
    if (!this.closing) {
      clearInterval(this.timer);
      this.closing = new Promise(resolve => {
        const timer = setTimeout(() => { this.warn('close_incomplete'); resolve(false); },
          this.options.closeTimeoutMs ?? 2_000);
        void this.flush().then(saved => { clearTimeout(timer); resolve(saved); });
      });
    }
    return this.closing;
  }

  private increment(keys: string[]): void {
    const entry = this.entry(utcDate(this.now()));
    if (!entry) return;
    const { counts } = entry.data;
    for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
    entry.dirty = true;
  }

  private entry(day: string): Pending | undefined {
    if (this.closing) return;
    let entry = this.pending.get(day);
    if (!entry) {
      // After a prolonged outage, prefer fresh data. Absent snapshots remain gaps in the report.
      if (this.pending.size >= BUFFER_DAYS) {
        this.pending.delete(this.pending.keys().next().value!);
        this.warn('buffer_full');
      }
      entry = { data: { version: 1, day, samples: [], counts: {} }, loaded: false, dirty: false };
      this.pending.set(day, entry);
    }
    return entry;
  }

  private async save(): Promise<boolean> {
    const directory = this.options.directory;
    const today = utcDate(this.now());
    if (today === this.cleanedDay && ![...this.pending.values()].some(entry => entry.dirty)) return true;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('invalid_directory');
    if (process.platform !== 'win32' && (info.mode & 0o077)) await chmod(directory, 0o700);
    const oldest = `${Number(today.slice(0, 4)) - 1}-01-01`;
    let ok = true;
    if (today !== this.cleanedDay) {
      try {
        for (const name of await readdir(directory)) {
          const day = SNAPSHOT.exec(name)?.[1];
          if (day && validDate(day) && (day < oldest || name.endsWith('.tmp'))) await unlink(join(directory, name));
        }
        this.cleanedDay = today;
        this.warned.clear();
      } catch { this.warn('cleanup_failed'); ok = false; }
    }
    for (const [day, entry] of this.pending) {
      if (day < oldest) { this.pending.delete(day); continue; }
      if (entry.dirty) {
        if (!entry.loaded) {
          try { await this.restore(entry); }
          catch { this.warn('read_failed'); ok = false; continue; }
        }
        try {
          if (!isUsageDay(entry.data, day)) throw Error('invalid_counts');
          const snapshot = JSON.stringify(entry.data);
          // Concurrent increments mark this live copy dirty again. Never re-add a disk base after a failed fsync.
          entry.dirty = false;
          await (this.options.write ?? atomicWrite)(join(directory, `${day}.json`), snapshot);
        } catch { entry.dirty = true; this.warn('write_failed'); ok = false; }
      }
      if (!entry.dirty && day !== today) this.pending.delete(day);
    }
    return ok;
  }

  private async restore(entry: Pending): Promise<void> {
    try {
      const previous = await readUsageDay(this.options.directory, entry.data.day);
      const { counts, samples } = entry.data;
      for (const [key, value] of Object.entries(previous.counts)) counts[key] = (counts[key] ?? 0) + value;
      entry.data.samples = [...new Set([...previous.samples, ...samples])].sort((a, b) => a - b);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    entry.loaded = true;
  }

  private warn(code: Warning): void {
    if (this.warned.has(code)) return;
    this.warned.add(code);
    try { this.options.onWarning?.(code); } catch { /* Statistics never control message handling. */ }
  }
}
