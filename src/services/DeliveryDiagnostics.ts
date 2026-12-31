import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { atomicWrite } from './AtomicWrite';
import { archiveDelivery, type ArchivedDelivery } from './DeliveryArchive';
import { ARTICLE_SOURCES, DELIVERY_OUTCOMES, DELIVERY_PATHS, DELIVERY_PLATFORMS, DELIVERY_STAGES, STAGE_OUTCOMES, type ArticleSource, type DeliveryOutcome, type DeliveryPath,
  type DeliveryPlatform, type DeliveryStage, type DeliveryTrace, type StageOutcome } from './DeliveryContext';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Deliberately looser than LinkConfiguration.DISCORD_ID, matching ops/delivery-report.mjs.
// Tightening it here would silently drop stored diagnostic records that the report still reads.
const LEGACY_SNOWFLAKE = /^\d{17,20}$/;
const MAX_STAGES = 96;
const MAX_DURATION = 24 * 60 * 60_000;

export interface DeliveryRequest {
  requesterId: string;
  channelId: string;
  guildId?: string;
  mode: 'automatic' | 'manual';
  platform: DeliveryPlatform;
  /** The message whose links are delivered; absent for commands. */
  messageId?: string;
}
export interface DeliveryStageRecord { stage: DeliveryStage; durationMs: number; outcome: StageOutcome; itemIndex?: number }
export interface DeliveryRecord extends DeliveryRequest {
  id: string;
  startedAt: number;
  path?: DeliveryPath;
  cache?: 'hit' | 'miss';
  outcome?: DeliveryOutcome;
  durationMs?: number;
  stages: DeliveryStageRecord[];
}
export type DeliveryStart = DeliveryRequest & {
  interactionId?: string;
  /** One explicit /fix opted out of counting. This preference never enters a record or report. */
  skipPersonal?: boolean;
  articleSource?: ArticleSource | 'mixed';
  /** Shared Retry and album controls can have a different actor from the source. Never persist this field. */
  manualActorId?: string;
};
export type DeliverySummary = Pick<DeliveryRecord, 'mode' | 'path' | 'cache'> &
  { platform: DeliveryPlatform | ArticleSource; outcome: DeliveryOutcome; durationMs: number };
export type ReportedAttempt = Omit<ArchivedDelivery, 'id' | 'startedAt' | 'outcome'> & { outcome: DeliveryOutcome | 'unfinished' };
export interface DeliveryDiagnosticsOptions {
  path: string;
  archive?: { record(value: unknown): boolean };
  /** Live finalizations only. The archive also receives restored records on restart. */
  onFinalized?: (summary: DeliverySummary) => void;
  /** Optional consent is captured at start. Its callback receives only the delivery result. */
  beginPersonal?: (requesterId: string, mode: DeliveryRequest['mode']) => ((confirmed: boolean) => void) | undefined;
  maxAttempts?: number;
  maxBytes?: number;
  retentionMs?: number;
  wallNow?: () => number;
  monotonicNow?: () => number;
  write?: (path: string, value: string) => Promise<void>;
}

function finiteDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DURATION;
}
function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : Math.max(min, Math.min(max, Math.floor(value)));
}
function validRequest(value: DeliveryRequest): boolean {
  return LEGACY_SNOWFLAKE.test(value.requesterId) && LEGACY_SNOWFLAKE.test(value.channelId) &&
    (value.guildId === undefined || LEGACY_SNOWFLAKE.test(value.guildId)) &&
    ['automatic', 'manual'].includes(value.mode) && DELIVERY_PLATFORMS.includes(value.platform);
}
function restore(value: unknown): DeliveryRecord | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as DeliveryRecord;
  if (!UUID.test(record.id) || !validRequest(record) || !Number.isSafeInteger(record.startedAt) || record.startedAt < 0 ||
    (record.messageId !== undefined && !LEGACY_SNOWFLAKE.test(record.messageId)) ||
    (record.path !== undefined && !DELIVERY_PATHS.includes(record.path)) ||
    (record.cache !== undefined && record.cache !== 'hit' && record.cache !== 'miss') ||
    (record.outcome !== undefined && !DELIVERY_OUTCOMES.includes(record.outcome)) ||
    (record.durationMs !== undefined && !finiteDuration(record.durationMs)) || !Array.isArray(record.stages) || record.stages.length > MAX_STAGES) return undefined;
  const stages: DeliveryStageRecord[] = [];
  for (const span of record.stages) {
    if (!span || !DELIVERY_STAGES.includes(span.stage) || !finiteDuration(span.durationMs) || !STAGE_OUTCOMES.includes(span.outcome) ||
      (span.itemIndex !== undefined && (!Number.isInteger(span.itemIndex) || span.itemIndex < 0 || span.itemIndex > 100))) return undefined;
    stages.push({ stage: span.stage, durationMs: span.durationMs, outcome: span.outcome,
      ...(span.itemIndex !== undefined ? { itemIndex: span.itemIndex } : {}) });
  }
  // Copy only the schema: an old or tampered file cannot restore arbitrary text.
  return { id: record.id, requesterId: record.requesterId, channelId: record.channelId, guildId: record.guildId,
    mode: record.mode, platform: record.platform, startedAt: record.startedAt, messageId: record.messageId,
    path: record.path, cache: record.cache, outcome: record.outcome ?? 'interrupted', durationMs: record.durationMs, stages };
}

/** Private, bounded local history. Diagnostic I/O is deliberately independent of delivery success. */
export class DeliveryDiagnostics {
  readonly ready: Promise<void>;
  private records = new Map<string, DeliveryRecord>();
  // A command can be matched while its record is live. Never persist its interaction ID.
  private readonly commands = new WeakMap<DeliveryRecord, string>();
  private readonly personal = new WeakMap<DeliveryRecord, (confirmed: boolean) => void>();
  private encodedCache = new Map<string, { json: string; bytes: number }>();
  private maxStartedAt = -Infinity;
  private needsSort = false;
  private tail: Promise<boolean> = Promise.resolve(true);
  private dirty = false;
  private scheduled = false;
  private readonly maxAttempts: number;
  private readonly maxBytes: number;
  private readonly retentionMs: number;
  private readonly wallNow: () => number;
  private readonly monotonicNow: () => number;
  private readonly write: (path: string, value: string) => Promise<void>;
  private readonly maintenance: NodeJS.Timeout;

  constructor(private options: DeliveryDiagnosticsOptions) {
    this.maxAttempts = bounded(options.maxAttempts, 4_096, 1, 4_096);
    this.maxBytes = bounded(options.maxBytes, 4 * 1_024 * 1_024, 128, 4 * 1_024 * 1_024);
    this.retentionMs = bounded(options.retentionMs, 7 * 24 * 60 * 60_000, 1, 7 * 24 * 60 * 60_000);
    this.wallNow = options.wallNow ?? Date.now;
    this.monotonicNow = options.monotonicNow ?? (() => performance.now());
    this.write = options.write ?? atomicWrite;
    this.ready = this.load();
    this.maintenance = setInterval(() => { this.prune(); if (this.dirty) void this.flush(); }, Math.min(this.retentionMs, 60 * 60_000));
    this.maintenance.unref();
  }

  begin(request: DeliveryStart): DeliveryTrace {
    const id = randomUUID();
    const start = this.monotonicNow();
    const source = request.platform === 'articles' && request.articleSource &&
      (request.articleSource === 'mixed' || ARTICLE_SOURCES.includes(request.articleSource)) ? request.articleSource : undefined;
    // The existing trace owns this bounded object. History eviction must not discard its later archive outcome.
    const record: DeliveryRecord | undefined = validRequest(request) ? {
      id, requesterId: request.requesterId, channelId: request.channelId, guildId: request.guildId,
      mode: request.mode, platform: request.platform, startedAt: this.wallNow(), stages: [],
      ...(request.messageId && LEGACY_SNOWFLAKE.test(request.messageId) ? { messageId: request.messageId } : {}),
    } : undefined;
    const changed = (scheduleFlush = true) => {
      if (!this.records.has(id)) return;
      this.encodedCache.delete(id);
      if (scheduleFlush) this.changed();
      else this.dirty = true;
    };
    if (record) {
      if (record.mode === 'manual' && request.interactionId && LEGACY_SNOWFLAKE.test(request.interactionId))
        this.commands.set(record, request.interactionId);
      this.insertRecord(record);
      try {
        const receipt = request.skipPersonal ? undefined : request.manualActorId === undefined
          ? this.options.beginPersonal?.(record.requesterId, record.mode)
          : this.options.beginPersonal?.(request.manualActorId, 'manual');
        if (receipt) this.personal.set(record, receipt);
      } catch { /* An optional recap cannot prevent the preview. */ }
      this.changed();
    }
    const duration = (from: number) => Math.round(Math.min(MAX_DURATION, Math.max(0, this.monotonicNow() - from)));
    const openSpans = new Set<(outcome?: StageOutcome) => void>();
    return { id,
      startStage: (stage, itemIndex) => {
        const stageStart = this.monotonicNow();
        const accepted = Boolean(record && !record.outcome && record.stages.length + openSpans.size < MAX_STAGES &&
          DELIVERY_STAGES.includes(stage) && (itemIndex === undefined || (Number.isInteger(itemIndex) && itemIndex >= 0 && itemIndex <= 100)));
        let finished = false;
        const finish = (outcome: StageOutcome = 'ok') => {
          if (finished || !accepted) return;
          finished = true; openSpans.delete(finish);
          if (!record || record.outcome || !STAGE_OUTCOMES.includes(outcome)) return;
          record.stages.push({ stage, durationMs: duration(stageStart), outcome, ...(itemIndex !== undefined ? { itemIndex } : {}) });
          // Intermediate stage spans are persisted on finish, flush, or close without extra full-file fsyncs.
          changed(false);
        };
        if (accepted) openSpans.add(finish);
        return { finish };
      },
      setPath: path => {
        if (record && !record.outcome && DELIVERY_PATHS.includes(path)) { record.path = path; changed(false); }
      },
      setCache: cache => {
        if (record && !record.outcome && (cache === 'hit' || cache === 'miss')) { record.cache = cache; changed(false); }
      },
      finish: outcome => {
        if (record && !record.outcome && DELIVERY_OUTCOMES.includes(outcome)) {
          const stageOutcome: StageOutcome = outcome === 'confirmed' ? 'ok' : outcome === 'busy' ? 'busy'
            : outcome === 'timeout' ? 'timeout' : ['cancelled', 'interrupted', 'disabled'].includes(outcome) ? 'cancelled'
              : ['partial', 'unavailable', 'metadata-unconfirmed'].includes(outcome) ? 'unavailable' : 'failed';
          for (const finish of openSpans) finish(stageOutcome);
          record.outcome = outcome; record.durationMs = duration(start); changed(true);
          this.archive(record);
          try {
            const { mode, platform, path, cache, durationMs } = record;
            this.options.onFinalized?.({ mode, platform: source ?? platform, path, cache, durationMs, outcome });
          } catch { /* Optional statistics cannot fail the delivery. */ }
          const receipt = this.personal.get(record);
          this.personal.delete(record);
          try { receipt?.(outcome === 'confirmed'); } catch { /* Keep personal and overall totals independent. */ }
        }
      },
    };
  }

  /** Forget an intentional no-op before finalization; it is not a delivery or an archive event. */
  discard(id: string): void {
    const record = this.records.get(id);
    if (!record || record.outcome) return;
    this.personal.delete(record);
    this.remove(id);
    this.changed();
  }

  /** A nearby command can be unrelated. Only summarize the exact source or command behind this reply. */
  attemptsFor(messageId: string, channelId: string, command?: { id: string; userId: string }): ReportedAttempt[] {
    this.prune();
    const found = [...this.records.values()].filter(record => record.channelId === channelId &&
      (record.messageId === messageId || (command?.id && record.requesterId === command.userId &&
        this.commands.get(record) === command.id)));
    return found.slice(-5).flatMap(record => {
      const attempt = archiveDelivery({ ...record, outcome: record.outcome ?? 'interrupted' });
      if (!attempt) return [];
      const { id: _id, startedAt: _startedAt, ...summary } = attempt;
      return [{ ...summary, outcome: record.outcome ?? 'unfinished' }];
    });
  }

  async flush(): Promise<boolean> {
    this.tail = this.tail.then(async () => {
      await this.ready;
      if (!this.dirty) return true;
      this.prune();
      const ordered = this.orderedRecords();
      const encoded = ordered.map(record => {
        let cached = this.encodedCache.get(record.id);
        if (!cached) {
          const json = JSON.stringify(record);
          cached = { json, bytes: Buffer.byteLength(json) };
          this.encodedCache.set(record.id, cached);
        }
        return { id: record.id, json: cached.json, bytes: cached.bytes };
      });
      let size = Buffer.byteLength('{"version":1,"attempts":[]}') +
        encoded.reduce((total, entry) => total + entry.bytes, 0) + Math.max(0, encoded.length - 1);
      let dropped = 0;
      while (size > this.maxBytes && dropped < encoded.length) {
        const entry = encoded[dropped++];
        size -= entry.bytes + Number(dropped < encoded.length);
        this.remove(entry.id);
      }
      encoded.splice(0, dropped);
      const content = `{"version":1,"attempts":[${encoded.map(entry => entry.json).join(',')}]}`;
      this.dirty = false;
      try {
        await this.write(this.options.path, content);
        return true;
      } catch { this.dirty = true; return false; }
    }).catch(() => false);
    return this.tail;
  }

  async close(): Promise<boolean> { clearInterval(this.maintenance); return this.flush(); }

  private changed(): void {
    this.dirty = true;
    this.prune();
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; void this.flush(); });
  }

  private insertRecord(record: DeliveryRecord): void {
    this.records.set(record.id, record);
    this.encodedCache.delete(record.id);
    if (record.startedAt < this.maxStartedAt) this.needsSort = true;
    else this.maxStartedAt = record.startedAt;
  }

  private orderedRecords(): DeliveryRecord[] {
    if (!this.needsSort) return [...this.records.values()];
    const ordered = [...this.records.values()].sort((a, b) => a.startedAt - b.startedAt);
    this.records = new Map(ordered.map(record => [record.id, record]));
    this.needsSort = false;
    this.maxStartedAt = ordered.length ? ordered[ordered.length - 1].startedAt : -Infinity;
    return ordered;
  }

  private remove(id: string): void {
    this.records.delete(id);
    this.encodedCache.delete(id);
    this.dirty = true;
  }

  private archive(record: DeliveryRecord): void {
    try { this.options.archive?.record(record); } catch { /* An optional diagnostic sink cannot reject delivery. */ }
  }

  private prune(): void {
    const now = this.wallNow();
    for (const record of this.records.values()) {
      if (now - record.startedAt >= this.retentionMs || record.startedAt > now + 60_000) this.remove(record.id);
    }
    if (this.records.size > this.maxAttempts) {
      const ordered = this.orderedRecords();
      for (const record of ordered.slice(0, ordered.length - this.maxAttempts)) this.remove(record.id);
    }
  }

  private async load(): Promise<void> {
    try {
      const file = await open(this.options.path, 'r');
      let content: string;
      try {
        const metadata = await file.stat();
        if (!metadata.isFile()) return;
        if (metadata.size > this.maxBytes) { this.changed(); return; }
        // Read a hard cap through the same descriptor; a growing file cannot bypass the stat check.
        const buffer = Buffer.alloc(this.maxBytes + 1);
        let bytes = 0;
        while (bytes < buffer.length) {
          const result = await file.read(buffer, bytes, buffer.length - bytes, null);
          if (!result.bytesRead) break;
          bytes += result.bytesRead;
        }
        if (bytes > this.maxBytes) { this.changed(); return; }
        content = buffer.subarray(0, bytes).toString('utf8');
      } finally { await file.close(); }
      const parsed: unknown = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1 ||
        !('attempts' in parsed) || !Array.isArray(parsed.attempts) || parsed.attempts.length > this.maxAttempts) return;
      const restored: DeliveryRecord[] = [];
      for (const item of parsed.attempts) {
        const record = restore(item);
        if (record && !this.records.has(record.id)) {
          this.insertRecord(record);
          restored.push(record);
          if (record.outcome === 'interrupted') this.changed();
        }
      }
      this.prune();
      for (const record of restored) if (this.records.has(record.id)) this.archive(record);
    } catch { /* Missing, malformed or unreadable diagnostics never prevent startup. */ }
  }
}
