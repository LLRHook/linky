import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { cleanupFailure, type CleanupFailure } from './CleanupFailure';
import { DISCORD_ID } from './LinkConfiguration';
import { MessageFlags, type InteractionDeferReplyOptions, type InteractionEditReplyOptions, type InteractionReplyOptions } from 'discord.js';

export const REMOVE_REPOST_CUSTOM_ID = 'linky:remove';
export const REPOST_RETENTION_MS = 30 * 24 * 60 * 60_000;
const CAPACITY = 10_000;
const PERMISSION_RETRY_MS = 24 * 60 * 60_000;
const FIELDS = ['guildId', 'channelId', 'sourceId', 'replacementId', 'authorId', 'mode'];

export interface RepostRecord {
  guildId: string;
  channelId: string;
  sourceId: string;
  replacementId: string;
  authorId: string;
  mode: 'reply' | 'replace';
  /** Linky hid this source's embeds; permits owned refreshes without overriding user suppression. */
  sourceEmbedsSuppressed?: true;
}

export interface SourceMessage {
  id: string;
  channelId: string;
  guildId: string | null;
  author?: { id: string; bot?: boolean } | null;
  content?: string | null;
  partial?: boolean;
  editedTimestamp?: number | null;
  flags?: { bitfield: number };
  attachments?: { values(): IterableIterator<{ id: string; name?: string | null; size?: number; description?: string | null; spoiler?: boolean }> };
  reference?: unknown;
}

export interface RepostMessage extends SourceMessage {
  hasThread?: boolean;
  author: { id: string; bot?: boolean };
  delete(): Promise<unknown>;
}

/** A changed source cancels this delivery while retaining its durable refresh job. */
export type RepostRefreshResult = void | 'retry';
type Regenerate = (source: RepostMessage, record: RepostRecord) => Promise<RepostRefreshResult>;

export interface RepostInteraction {
  customId: string;
  guildId: string | null;
  channelId: string | null;
  user: { id: string };
  message: { id: string; author: { id: string } };
  deferred?: boolean;
  replied?: boolean;
  deferReply(options: InteractionDeferReplyOptions): Promise<unknown>;
  reply(options: InteractionReplyOptions): Promise<unknown>;
  editReply(options: InteractionEditReplyOptions): Promise<unknown>;
}

interface Options {
  path: string;
  botUserId: string;
  /** Fetch from Discord, without accepting a message/channel ID from a button payload. */
  fetchMessage(channelId: string, messageId: string): Promise<RepostMessage | null>;
  /** Check fresh channel access and send permission; never use cached interaction permissions. */
  canRetry(record: RepostRecord, userId: string): Promise<boolean>;
  removeRelated?: (record: RepostRecord) => Promise<void>;
  afterReplacementRemoved?: (record: RepostRecord, parent: RepostMessage | null) => Promise<void>;
  regenerate?: Regenerate;
  now?: () => number;
  write?: (path: string, value: string) => Promise<void>;
  onError?: (error: CleanupFailure) => void;
}

interface Journal { records: RepostRecord[]; remove: string[]; refresh: string[] }
const createdAt = (id: string) => Number(BigInt(id) >> 22n) + 1_420_070_400_000;
const missing = (error: unknown) => {
  const failure = error as { code?: number; status?: number } | null;
  return [10003, 10008].includes(failure?.code ?? 0) || failure?.status === 404;
};
const sameSource = (record: RepostRecord, source: SourceMessage) =>
  record.sourceId === source.id && record.guildId === source.guildId && record.channelId === source.channelId;

function suppressionFingerprint(source: SourceMessage, flags = source.flags?.bitfield ?? 0): string {
  return createHash('sha256').update(JSON.stringify({ content: source.content, editedTimestamp: source.editedTimestamp,
    flags: flags & ~MessageFlags.ShouldShowLinkNotDiscordWarning, reference: source.reference,
    attachments: [...(source.attachments?.values() ?? [])].map(a => [a.id, a.name, a.size, a.description, a.spoiler]),
  })).digest('hex');
}

function validRecord(value: unknown): value is RepostRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return FIELDS.every(key => Object.hasOwn(record, key)) &&
    Object.keys(record).every(key => FIELDS.includes(key) || key === 'sourceEmbedsSuppressed') &&
    (!Object.hasOwn(record, 'sourceEmbedsSuppressed') || record.sourceEmbedsSuppressed === true && record.mode === 'reply') &&
    FIELDS.slice(0, 5).every(key => typeof record[key] === 'string' && DISCORD_ID.test(record[key])) &&
    record.sourceId !== record.replacementId && (record.mode === 'reply' || record.mode === 'replace');
}

function changed(before: SourceMessage, after: SourceMessage, record: RepostRecord): boolean {
  if (before.partial || typeof before.content !== 'string') {
    return (after.editedTimestamp ?? 0) > createdAt(record.replacementId);
  }
  // A queued older edit can arrive after regeneration already copied a newer source.
  if (before.content !== after.content && after.editedTimestamp != null && after.editedTimestamp <= createdAt(record.replacementId)) return false;
  const version = (message: SourceMessage) => JSON.stringify({
    content: message.content,
    flags: (message.flags?.bitfield ?? 0) & ~MessageFlags.ShouldShowLinkNotDiscordWarning,
    attachments: [...(message.attachments?.values() ?? [])].map(a => [a.id, a.name, a.size, a.description, a.spoiler]),
  });
  return version(before) !== version(after);
}

/** Durable ownership and retry intents; never stores message text or API data. */
export class RepostRegistry {
  private journal: Journal = { records: [], remove: [], refresh: [] };
  private bySource = new Map<string, RepostRecord>();
  private byReplacement = new Map<string, RepostRecord>();
  private removeSet = new Set<string>();
  private refreshSet = new Set<string>();
  private lastJournalJson = '{"records":[],"remove":[],"refresh":[]}\n';
  private permissionFailures: Record<string, number> = {};
  private lastFailuresJson = '{}\n';
  private pending: Promise<unknown> = Promise.resolve();
  private sources = new Map<string, Promise<unknown>>();
  // Bounded hashes recognize only the exact flag transition we requested, including delayed duplicate events.
  // Only suppression ownership is durable; no message content or suppression retry is persisted.
  private embedSuppressions = new Map<string, { replacementId: string; before: string; after: string }>();
  private timer?: ReturnType<typeof setInterval>;
  private sweepPending?: Promise<void>;
  private cursor = 0;
  private pendingCursor = 0;
  private readonly path: string;
  private readonly permissionPath: string;
  private readonly now: () => number;

  constructor(private readonly options: Options) {
    if (!DISCORD_ID.test(options.botUserId)) throw new Error('Repost ownership requires a Discord bot ID.');
    this.path = resolve(options.path);
    this.permissionPath = join(dirname(this.path), 'reposts-permission.json');
    this.now = options.now ?? Date.now;
    let saved: unknown;
    try { saved = JSON.parse(readFileSync(this.path, 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('Could not load repost ownership records.');
    }
    const data = saved as Journal;
    if (!data || typeof data !== 'object' || Object.keys(data).sort().join(',') !== 'records,refresh,remove' ||
      !Array.isArray(data.records) || data.records.length > CAPACITY || !data.records.every(validRecord) ||
      !Array.isArray(data.remove) || !Array.isArray(data.refresh) ||
      new Set(data.records.map(r => r.replacementId)).size !== data.records.length ||
      new Set(data.records.map(r => r.sourceId)).size !== data.records.length ||
      [data.remove, data.refresh].some(ids => ids.length > CAPACITY || new Set(ids).size !== ids.length ||
        ids.some(id => !data.records.some(r => r.replacementId === id))) ||
      data.refresh.some(id => data.records.find(r => r.replacementId === id)?.mode !== 'reply')) {
      throw new Error('Invalid repost ownership records.');
    }
    this.journal = data;
    this.rebuildIndexes();
    this.lastJournalJson = JSON.stringify(this.journal) + '\n';
    // Permission observations are expendable and live outside the ownership journal.
    try {
      const observations: unknown = JSON.parse(readFileSync(this.permissionPath, 'utf8'));
      if (observations && typeof observations === 'object' && !Array.isArray(observations) &&
        Object.keys(observations).length <= CAPACITY && Object.entries(observations).every(([id, since]) =>
          DISCORD_ID.test(id) && Number.isSafeInteger(since) && typeof since === 'number' && since >= 0)) {
        this.permissionFailures = Object.fromEntries(Object.entries(observations).filter(([id]) => this.byReplacement.has(id)));
        this.lastFailuresJson = JSON.stringify(this.permissionFailures) + '\n';
      }
    } catch { /* Missing, unreadable or malformed observations must never block ownership loading. */ }
  }

  private rebuildIndexes(): void {
    this.bySource = new Map(this.journal.records.map(record => [record.sourceId, record]));
    this.byReplacement = new Map(this.journal.records.map(record => [record.replacementId, record]));
    this.removeSet = new Set(this.journal.remove);
    this.refreshSet = new Set(this.journal.refresh);
  }

  private async change<T>(update: (next: Journal, failures: Record<string, number>) => T): Promise<T> {
    const operation = this.pending.then(async () => {
      // Callers replace modified record objects rather than mutating them in place, avoiding O(N) deep clones.
      const next: Journal = { records: [...this.journal.records], remove: [...this.journal.remove], refresh: [...this.journal.refresh] };
      const failures = { ...this.permissionFailures };
      const result = update(next, failures);
      const failureKeys = Object.keys(failures);
      if (failureKeys.length) {
        const ids = new Set(next.records.map(record => record.replacementId));
        for (const id of failureKeys) if (!ids.has(id)) delete failures[id];
      }
      // A failed observation write must prevent retirement. If the journal write then fails, ownership stays intact;
      // a restart may lose only observation history and conservatively start another grace period.
      const failuresJson = Object.keys(failures).length ? JSON.stringify(failures) + '\n' : '{}\n';
      if (failuresJson !== this.lastFailuresJson) {
        await (this.options.write ?? atomicWrite)(this.permissionPath, failuresJson);
        this.lastFailuresJson = failuresJson;
      }
      const nextJson = JSON.stringify(next) + '\n';
      if (nextJson !== this.lastJournalJson) {
        await (this.options.write ?? atomicWrite)(this.path, nextJson);
        this.journal = next;
        this.rebuildIndexes();
        this.lastJournalJson = nextJson;
      }
      this.permissionFailures = failures;
      return result;
    });
    this.pending = operation.catch(() => {});
    return operation;
  }

  private async forSource<T>(sourceId: string, operation: () => Promise<T>): Promise<T> {
    const task = (this.sources.get(sourceId) ?? Promise.resolve()).catch(() => {}).then(operation);
    this.sources.set(sourceId, task);
    try { return await task; }
    finally { if (this.sources.get(sourceId) === task) this.sources.delete(sourceId); }
  }

  private report(error?: unknown, terminal = false): void {
    try { this.options.onError?.(cleanupFailure(terminal
      ? 'Repost cleanup permission failures persisted for at least 24 hours; ownership record removed.'
      : 'Repost ownership or cleanup failed; pending work will be retried.', error)); }
    catch { /* Reporting must not interrupt durable cleanup. */ }
  }

  private drop(next: Journal, id: string): void {
    next.records = next.records.filter(r => r.replacementId !== id);
    next.remove = next.remove.filter(value => value !== id);
    next.refresh = next.refresh.filter(value => value !== id);
  }

  private prune(next: Journal): void {
    const cutoff = this.now() - REPOST_RETENTION_MS;
    const protectedIds = new Set([...next.remove, ...next.refresh]);
    let pruned = false;
    const kept: RepostRecord[] = [];
    for (const record of next.records) {
      if (createdAt(record.replacementId) <= cutoff && !protectedIds.has(record.replacementId)) pruned = true;
      else kept.push(record);
    }
    if (pruned) next.records = kept;
  }

  findBySource(sourceId: string): RepostRecord | undefined {
    const record = this.bySource.get(sourceId);
    return record && { ...record };
  }

  findByReplacement(replacementId: string): RepostRecord | undefined {
    const record = this.byReplacement.get(replacementId);
    return record && { ...record };
  }

  /** Pending deletion is no longer eligible for controls that create related resources. */
  isActive(replacementId: string): boolean {
    return this.byReplacement.has(replacementId) && !this.removeSet.has(replacementId);
  }

  async suppressSourceEmbeds(source: SourceMessage & { suppressEmbeds(suppress: boolean): Promise<unknown> }, replacementId: string): Promise<boolean> {
    const record = this.findByReplacement(replacementId);
    if (!record || record.mode !== 'reply' || !sameSource(record, source) || source.author?.id !== record.authorId ||
      !this.isActive(replacementId) || this.sources.has(source.id) || this.refreshSet.has(replacementId) ||
      source.partial || typeof source.content !== 'string' || !source.flags || source.flags.bitfield & MessageFlags.SuppressEmbeds) return false;
    for (const [id, entry] of this.embedSuppressions) if (!this.byReplacement.has(entry.replacementId)) this.embedSuppressions.delete(id);
    if (this.embedSuppressions.size >= CAPACITY) return false;
    this.embedSuppressions.set(source.id, { replacementId, before: suppressionFingerprint(source),
      after: suppressionFingerprint(source, source.flags.bitfield | MessageFlags.SuppressEmbeds) });
    try {
      // discord.js 14 copies the entire current flags bitfield, adds SuppressEmbeds, then edits only flags.
      await source.suppressEmbeds(true);
      await this.markSourceEmbedsSuppressed(replacementId);
      return true;
    } catch (err) {
      const failure = err as { code?: unknown; status?: unknown } | null;
      const status = typeof failure?.status === 'number' ? failure.status : undefined;
      const code = typeof failure?.code === 'number' ? failure.code : undefined;
      if ((status !== undefined && status >= 400 && status < 500) || (code !== undefined && code >= 10000)) {
        this.embedSuppressions.delete(source.id);
      }
      // An ambiguous REST failure can still produce a Gateway update. Keep the bounded marker, never retry.
      return false;
    }
  }

  private markSourceEmbedsSuppressed(replacementId: string): Promise<void> {
    return this.change(next => {
      const index = next.records.findIndex(r => r.replacementId === replacementId);
      if (index !== -1 && next.records[index].mode === 'reply') {
        next.records[index] = { ...next.records[index], sourceEmbedsSuppressed: true };
      }
    });
  }

  private ownEmbedSuppression(before: SourceMessage, after: SourceMessage, record: RepostRecord): boolean {
    const entry = this.embedSuppressions.get(after.id);
    if (!entry) return false;
    return entry.replacementId === record.replacementId && suppressionFingerprint(after) === entry.after &&
      (before.partial || typeof before.content !== 'string' || [entry.before, entry.after].includes(suppressionFingerprint(before)));
  }

  async remember(record: RepostRecord): Promise<boolean> {
    if (!validRecord(record) || record.authorId === this.options.botUserId) return false;
    const copy = { ...record };
    try {
      return await this.change(next => {
        this.prune(next);
        const existingIndex = next.records.findIndex(r => r.sourceId === copy.sourceId || r.replacementId === copy.replacementId);
        const existing = existingIndex !== -1 ? next.records[existingIndex] : undefined;
        if (existing) {
          if (FIELDS.every(key => existing[key as keyof RepostRecord] === copy[key as keyof RepostRecord])) return true;
          if (existing.sourceId === copy.sourceId && existing.replacementId === copy.replacementId &&
            existing.guildId === copy.guildId && existing.channelId === copy.channelId && existing.authorId === copy.authorId &&
            existing.mode === 'replace' && copy.mode === 'reply' &&
            !next.refresh.includes(existing.replacementId) && !next.remove.includes(existing.replacementId)) {
            next.records[existingIndex] = { ...existing, mode: 'reply' };
            return true;
          }
          if (existing.sourceId !== copy.sourceId || existing.replacementId === copy.replacementId ||
            existing.guildId !== copy.guildId || existing.channelId !== copy.channelId || existing.authorId !== copy.authorId ||
            copy.mode !== 'reply' || !next.refresh.includes(existing.replacementId) || next.remove.includes(existing.replacementId)) return false;
          this.drop(next, existing.replacementId);
          // Keep recovery durable until the handler confirms this new reply is current.
          next.refresh.push(copy.replacementId);
          next.remove.push(copy.replacementId);
        }
        if (next.records.length >= CAPACITY) return false;
        next.records.push(copy);
        return true;
      });
    } catch (error) { this.report(error); return false; }
  }

  forget(replacementId: string): Promise<void> {
    return this.change(next => {
      // Discord emits MessageDelete for our own stale-reply cleanup too. Keep its regeneration intent.
      if (next.refresh.includes(replacementId)) next.remove = next.remove.filter(id => id !== replacementId);
      else this.drop(next, replacementId);
    });
  }

  private async reply(interaction: RepostInteraction, content: string): Promise<void> {
    const options = { content, allowedMentions: { parse: [] as never[] } };
    if (interaction.deferred || interaction.replied) await interaction.editReply(options);
    else await interaction.reply({ ...options, flags: MessageFlags.Ephemeral });
  }

  /** Remove is owner-only; Retry accepts members who can currently view and send in the channel. */
  async authorize(interaction: RepostInteraction): Promise<RepostRecord | null> {
    const record = this.findByReplacement(interaction.message.id);
    if (!record || !['linky:remove', 'linky:retry'].includes(interaction.customId) ||
      record.guildId !== interaction.guildId || record.channelId !== interaction.channelId ||
      interaction.message.author.id !== this.options.botUserId || !DISCORD_ID.test(interaction.user.id)) {
      await this.reply(interaction, 'This is not a registered Linky repost.');
      return null;
    }
    if (!interaction.deferred && !interaction.replied) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (interaction.customId === REMOVE_REPOST_CUSTOM_ID && interaction.user.id !== record.authorId) {
      await this.reply(interaction, 'Only the original author can remove this preview.');
      return null;
    }
    try {
      if (interaction.customId === 'linky:retry' && !await this.options.canRetry(record, interaction.user.id)) {
        await this.reply(interaction, 'You need to be able to view and send messages in this channel to retry this preview.');
        return null;
      }
      const message = await this.options.fetchMessage(record.channelId, record.replacementId);
      if (!message || !this.owned(message, record)) {
        await this.reply(interaction, 'This Linky repost is no longer available.');
        return null;
      }
      return record;
    } catch {
      await this.reply(interaction, 'Could not verify this repost or your permissions. Try again.');
      return null;
    }
  }

  private owned(message: RepostMessage, record: RepostRecord): boolean {
    return message.id === record.replacementId && message.channelId === record.channelId &&
      message.guildId === record.guildId && message.author.id === this.options.botUserId;
  }

  private schedule(record: RepostRecord, refresh: boolean): Promise<void> {
    return this.change(next => {
      if (!next.records.some(r => r.replacementId === record.replacementId)) return;
      if (!next.remove.includes(record.replacementId)) next.remove.push(record.replacementId);
      if (refresh && !next.refresh.includes(record.replacementId)) next.refresh.push(record.replacementId);
      if (!refresh) next.refresh = next.refresh.filter(id => id !== record.replacementId);
    });
  }

  private async process(sourceId: string, regenerate = this.options.regenerate, report: (error?: unknown) => void = error => this.report(error)): Promise<boolean> {
    const record = this.findBySource(sourceId);
    if (!record) return true;
    const id = record.replacementId;
    if (this.journal.remove.includes(id)) {
      let message: RepostMessage | null;
      try {
        message = await this.options.fetchMessage(record.channelId, id);
      } catch (error) { if (missing(error)) message = null; else { report(error); return false; } }
      if (message && !this.owned(message, record)) { report(); return false; }
      try { await this.options.removeRelated?.({ ...record }); }
      catch (error) { report(error); return false; }
      try { if (message) await message.delete(); }
      catch (error) { if (!missing(error)) { report(error); return false; } }
      try { await this.options.afterReplacementRemoved?.({ ...record }, message); }
      catch (error) { report(error); return false; }
      await this.change(next => {
        next.remove = next.remove.filter(value => value !== id);
        if (!next.refresh.includes(id)) this.drop(next, id);
      });
    }
    if (this.journal.refresh.includes(id)) {
      if (!regenerate) { report(); return false; }
      try {
        const source = await this.options.fetchMessage(record.channelId, record.sourceId);
        if (source && sameSource(record, source) && source.author.id === record.authorId && typeof source.content === 'string') {
          const latest = this.findByReplacement(id) ?? record;
          const ownedSuppression = Boolean(latest.sourceEmbedsSuppressed ||
            (this.embedSuppressions.get(sourceId)?.replacementId === id &&
              Boolean((source.flags?.bitfield ?? 0) & MessageFlags.SuppressEmbeds)));
          if (await regenerate(source, ownedSuppression ? { ...latest, sourceEmbedsSuppressed: true } : latest) === 'retry') return false;
        }
        else if (source) { report(); return false; }
      } catch (error) { if (!missing(error)) { report(error); return false; } }
      await this.change(next => {
        const current = next.records.find(entry => entry.sourceId === sourceId);
        if (current && current.replacementId !== id && next.refresh.includes(current.replacementId)) {
          next.refresh = next.refresh.filter(value => value !== current.replacementId);
          next.remove = next.remove.filter(value => value !== current.replacementId);
        }
        this.drop(next, id);
      });
    }
    return true;
  }

  async handleRemove(interaction: RepostInteraction): Promise<boolean> {
    if (interaction.customId !== REMOVE_REPOST_CUSTOM_ID) return false;
    const record = await this.authorize(interaction);
    if (!record) return true;
    try {
      const removed = await this.remove(record);
      await this.reply(interaction, removed ? 'Removed Linky’s repost.' :
        'Could not remove the repost yet. Linky will retry.');
    } catch (error) { this.report(error); await this.reply(interaction, 'Could not save this removal. Try again.'); }
    return true;
  }

  /** Remove an intermediate replacement without taking an active regeneration's source lock. */
  async queueRemoval(record: RepostRecord): Promise<boolean> {
    const current = this.findByReplacement(record.replacementId);
    if (!current || !FIELDS.every(key => current[key as keyof RepostRecord] === record[key as keyof RepostRecord])) return false;
    try {
      await this.change(next => {
        if (next.records.some(value => value.replacementId === current.replacementId) && !next.remove.includes(current.replacementId)) next.remove.push(current.replacementId);
      });
      let message: RepostMessage | null;
      try { message = await this.options.fetchMessage(current.channelId, current.replacementId); }
      catch (error) { if (missing(error)) message = null; else throw error; }
      if (message && !this.owned(message, current)) return false;
      await this.options.removeRelated?.({ ...current });
      try { if (message) await message.delete(); } catch (error) { if (!missing(error)) throw error; }
      await this.options.afterReplacementRemoved?.({ ...current }, message);
      await this.forget(current.replacementId);
      return true;
    } catch (error) { this.report(error); return false; }
  }

  /** Queue removal of an already-owned replacement, retaining failed cleanup for the sweep. */
  remove(record: RepostRecord): Promise<boolean> {
    return this.forSource(record.sourceId, async () => {
      const current = this.findByReplacement(record.replacementId);
      if (!current) return true;
      if (!FIELDS.every(key => current[key as keyof RepostRecord] === record[key as keyof RepostRecord])) return false;
      await this.schedule(current, false);
      return this.process(current.sourceId);
    });
  }

  /** The caller must authorize the button first. Recheck ownership after taking the source lock. */
  async retry(record: RepostRecord, regenerate: Regenerate): Promise<boolean> {
    if (!validRecord(record) || record.mode !== 'reply') return false;
    const authorized = { ...record };
    return this.forSource(record.sourceId, async () => {
      const current = this.findByReplacement(authorized.replacementId);
      if (!current || !FIELDS.every(key => current[key as keyof RepostRecord] === authorized[key as keyof RepostRecord])) return false;
      try {
        // Keep the existing notice when the source cannot be fetched or no longer matches.
        const source = await this.options.fetchMessage(current.channelId, current.sourceId);
        if (!source || !sameSource(current, source) || source.author.id !== current.authorId || typeof source.content !== 'string') return false;
        await this.schedule(current, true);
        return await this.process(current.sourceId, regenerate);
      } catch (error) { this.report(error); return false; }
    });
  }

  handleReplacementDelete(message: SourceMessage): Promise<void> {
    const record = this.findByReplacement(message.id);
    if (!record || record.channelId !== message.channelId || record.guildId !== message.guildId ||
      (message.author && message.author.id !== this.options.botUserId)) return Promise.resolve();
    return this.forSource(record.sourceId, async () => {
      const current = this.findByReplacement(message.id);
      if (!current) return;
      // Self-generated deletion events must leave an existing regeneration job intact.
      await this.schedule(current, this.journal.refresh.includes(current.replacementId));
      await this.process(current.sourceId);
    });
  }

  handleSourceDelete(source: SourceMessage): Promise<void> {
    return this.forSource(source.id, async () => {
      const record = this.findBySource(source.id);
      if (!record || record.mode !== 'reply' || !sameSource(record, source)) return;
      await this.schedule(record, false);
      await this.process(source.id);
    });
  }

  handleSourceUpdate(before: SourceMessage, after: SourceMessage, regenerate: Regenerate): Promise<void> {
    return this.forSource(after.id, async () => {
      const record = this.findBySource(after.id);
      if (record && sameSource(record, before) && sameSource(record, after) && after.author?.id === record.authorId &&
        this.ownEmbedSuppression(before, after, record)) {
        // A Gateway event can confirm an edit even when its REST response fails ambiguously.
        await this.markSourceEmbedsSuppressed(record.replacementId);
        return;
      }
      if (!record || record.mode !== 'reply' || !sameSource(record, before) || !sameSource(record, after) ||
        after.author?.id !== record.authorId || (!this.journal.refresh.includes(record.replacementId) && !changed(before, after, record))) return;
      await this.schedule(record, true);
      await this.process(after.id, regenerate);
    });
  }

  sweep(): Promise<void> {
    if (this.sweepPending) return this.sweepPending;
    const operation = (async () => {
      await this.change(next => this.prune(next));
      const records = this.journal.records;
      const pending = records.filter(r => this.removeSet.has(r.replacementId) || this.refreshSet.has(r.replacementId));
      const ordinary = records.filter(r => r.mode === 'reply' && !this.removeSet.has(r.replacementId) && !this.refreshSet.has(r.replacementId));
      const take = (entries: RepostRecord[], offset: number, count: number) =>
        Array.from({ length: Math.min(entries.length, count) }, (_, i) => entries[(offset + i) % entries.length]);
      const retries = take(pending, this.pendingCursor, ordinary.length ? 50 : 100);
      const checks = take(ordinary, this.cursor, 100 - retries.length);
      this.pendingCursor = (this.pendingCursor + retries.length) % Math.max(1, pending.length);
      this.cursor = (this.cursor + checks.length) % Math.max(1, ordinary.length);
      const selected = [...retries, ...checks];
      for (const record of selected) await this.forSource(record.sourceId, async () => {
        const current = this.findByReplacement(record.replacementId);
        if (!current) return;
        let failure: { error: unknown } | undefined;
        try {
          if (!this.journal.remove.includes(current.replacementId) && !this.journal.refresh.includes(current.replacementId)) {
            let source: RepostMessage | null;
            try { source = await this.options.fetchMessage(current.channelId, current.sourceId); }
            catch (error) { if (missing(error)) source = null; else throw error; }
            if (!source) await this.schedule(current, false);
            else if (sameSource(current, source) && source.author.id === current.authorId &&
              (source.editedTimestamp ?? 0) > createdAt(current.replacementId)) await this.schedule(current, true);
          }
          await this.process(current.sourceId, this.options.regenerate, error => { failure = { error }; });
        } catch (error) { failure = { error }; }
        // Only consecutive permission-failing sweeps count. Other errors and successful checks reset the clock.
        const detail = cleanupFailure('', failure?.error);
        const permission = failure && ([50001, 50013].includes(detail.code ?? 0) || detail.status === 403);
        const terminal = (permission || this.permissionFailures[current.replacementId] !== undefined) && await this.change((next, failures) => {
          if (!next.records.some(r => r.replacementId === current.replacementId)) return false;
          if (!permission) { delete failures[current.replacementId]; return false; }
          const since = failures[current.replacementId];
          if (since !== undefined && this.now() - since >= PERMISSION_RETRY_MS) {
            this.drop(next, current.replacementId);
            return true;
          }
          failures[current.replacementId] = since ?? this.now();
          return false;
        }).catch(error => { this.report(error); return false; });
        if (failure) this.report(failure.error, terminal);
      });
    })();
    this.sweepPending = operation.finally(() => { this.sweepPending = undefined; });
    return this.sweepPending;
  }

  start(): void {
    if (this.timer) return;
    void this.sweep().catch(error => this.report(error));
    this.timer = setInterval(() => { void this.sweep().catch(error => this.report(error)); }, 5 * 60_000);
    this.timer.unref();
  }

  stop(): void { clearInterval(this.timer); this.timer = undefined; }
}
