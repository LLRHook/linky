import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { DISCORD_ID } from './LinkConfiguration';

/** One member in one server whose messages are sometimes removed. */
export interface RareDeleteTarget { guildId: string; userId: string; percent: number; enabled: boolean }
export interface PrankAuthor { id: string; name: string }
export interface PrankEvent { at: string; guildId: string; userId: string; channelId: string; result: 'deleted' | 'failed' }

export const MAX_TARGETS = 100;
const MAX_FILE_BYTES = 64 * 1024;
const key = (guildId: string, userId: string) => `${guildId}:${userId}`;

/** Whole-number chance from 1 to 100 percent, plus valid server and member IDs. */
export function isRareDeleteTarget(value: unknown): value is RareDeleteTarget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const target = value as Record<string, unknown>;
  const percent = target['percent'];
  return typeof target['guildId'] === 'string' && DISCORD_ID.test(target['guildId']) &&
    typeof target['userId'] === 'string' && DISCORD_ID.test(target['userId']) &&
    typeof percent === 'number' && Number.isInteger(percent) && percent >= 1 && percent <= 100 &&
    typeof target['enabled'] === 'boolean';
}

/** Saved prank targets; the file holds only server IDs, member IDs, chances and on/off flags. */
export class RareDeleteTargets {
  private values = new Map<string, RareDeleteTarget>();
  private pending = Promise.resolve();
  private readonly path: string;

  constructor(path: string, private readonly write = atomicWrite) {
    this.path = resolve(path);
    let text: string;
    try { text = readFileSync(this.path, 'utf8'); }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('Could not load prank targets.', { cause });
    }
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error('Prank target file exceeds the size limit.');
    let saved: unknown;
    try { saved = JSON.parse(text); } catch (cause) { throw new Error('Invalid prank target file.', { cause }); }
    const list = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>)['targets'] : undefined;
    if (!Array.isArray(list) || list.length > MAX_TARGETS || !list.every(isRareDeleteTarget)) throw new Error('Invalid prank target file.');
    for (const { guildId, userId, percent, enabled } of list) {
      if (this.values.has(key(guildId, userId))) throw new Error('Invalid prank target file.');
      this.values.set(key(guildId, userId), { guildId, userId, percent, enabled });
    }
  }

  list(): RareDeleteTarget[] { return [...this.values.values()].map(target => ({ ...target })); }

  /** True when the author is an enabled target in this server and the roll lands under its chance; nobody else is rolled. */
  select(message: { guildId: string | null; author: { id: string } }, random: () => number = Math.random): boolean {
    if (!message.guildId) return false;
    const target = this.values.get(key(message.guildId, message.author.id));
    return Boolean(target?.enabled && random() * 100 < target.percent);
  }

  set(target: RareDeleteTarget): Promise<void> {
    if (!isRareDeleteTarget(target)) {
      return Promise.reject(new Error('A target needs server and member IDs, a whole-number chance from 1 to 100 and an on/off flag.'));
    }
    const { guildId, userId, percent, enabled } = target;
    return this.change(next => {
      if (!next.has(key(guildId, userId)) && next.size >= MAX_TARGETS) throw new Error(`At most ${MAX_TARGETS} people can be targeted.`);
      next.set(key(guildId, userId), { guildId, userId, percent, enabled });
      return true;
    });
  }

  remove(guildId: string, userId: string): Promise<void> {
    return this.change(next => next.delete(key(guildId, userId)));
  }

  /** Wait for already queued writes before shutdown. */
  flush(): Promise<void> { return this.pending; }

  private change(update: (next: Map<string, RareDeleteTarget>) => boolean): Promise<void> {
    const saved = this.pending.then(async () => {
      const next = new Map(this.values);
      if (!update(next)) return;
      await this.write(this.path, `${JSON.stringify({ targets: [...next.values()] }, null, 2)}\n`);
      this.values = next;
    });
    this.pending = saved.catch(() => {});
    return saved;
  }
}

/** The parts of a guild message the prank reads. */
export interface PrankMessage {
  guildId: string; channelId: string; deletable: boolean;
  author: { id: string; bot: boolean; username: string };
  member?: { displayName: string } | null;
  delete(): Promise<unknown>;
}

/**
 * Note the poster for the panel, then roll. Returns true when deletion started, so normal handling stops.
 * A message Linky cannot delete is never rolled and keeps its ordinary link handling.
 */
export function takePrankMessage(prank: { targets: Pick<RareDeleteTargets, 'select'>; activity: Pick<RareDeleteActivity, 'seen' | 'record'> },
  message: PrankMessage, botUserId: string | undefined, random: () => number = Math.random): boolean {
  if (message.author.id === botUserId) return false;
  if (!message.author.bot) prank.activity.seen(message.guildId, { id: message.author.id, name: message.member?.displayName ?? message.author.username });
  if (!message.deletable || !prank.targets.select(message, random)) return false;
  const event = { guildId: message.guildId, userId: message.author.id, channelId: message.channelId };
  void message.delete().then(() => prank.activity.record({ ...event, result: 'deleted' }),
    () => prank.activity.record({ ...event, result: 'failed' }));
  return true;
}

/** In-memory only: who posted recently in each server, for picking, and the latest deletions. Nothing is saved. */
export class RareDeleteActivity {
  private readonly authors = new Map<string, PrankAuthor[]>();
  private readonly events: PrankEvent[] = [];

  constructor(private readonly limits = { authors: 25, guilds: 200, events: 50 }, private readonly now = () => new Date()) {}

  seen(guildId: string, author: PrankAuthor): void {
    const list = [author, ...(this.authors.get(guildId) ?? []).filter(entry => entry.id !== author.id)].slice(0, this.limits.authors);
    this.authors.delete(guildId);
    this.authors.set(guildId, list);
    if (this.authors.size > this.limits.guilds) this.authors.delete(this.authors.keys().next().value!);
  }

  recent(guildId: string): PrankAuthor[] { return [...(this.authors.get(guildId) ?? [])]; }

  record(event: Omit<PrankEvent, 'at'>): void {
    this.events.unshift({ at: this.now().toISOString(), ...event });
    this.events.length = Math.min(this.events.length, this.limits.events);
  }

  log(): PrankEvent[] { return this.events.map(event => ({ ...event })); }
}
