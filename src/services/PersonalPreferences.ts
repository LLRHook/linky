import { closeSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { DISCORD_ID } from './LinkConfiguration';

export const PERSONAL_PREFERENCE_LIMIT = 10_000;
const MAX_FILE_BYTES = 1024 * 1024;
const SIZE_LIMIT_ERROR = 'Personal preference file exceeds the size limit.';
const INVALID_PREFERENCES_ERROR = 'Invalid personal auto-fix preferences.';

type PreferenceMap = Map<string, Set<string>>;

function isDiscordId(value: unknown): value is string {
  return typeof value === 'string' && DISCORD_ID.test(value);
}

function readPreferences(path: string): unknown {
  const file = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    let length = 0;
    for (;;) {
      const count = readSync(file, buffer, length, buffer.length - length, null);
      length += count;
      if (length > MAX_FILE_BYTES) throw new Error(SIZE_LIMIT_ERROR);
      if (!count) break;
    }
    return JSON.parse(buffer.subarray(0, length).toString('utf8')) as unknown;
  } finally { closeSync(file); }
}

function checkCapacity(values: PreferenceMap): void {
  let records = 0;
  for (const users of values.values()) records += users.size;
  if (records > PERSONAL_PREFERENCE_LIMIT) throw new Error('Personal preference record limit reached; existing choices were retained.');
}

function parsePreferences(saved: unknown): PreferenceMap {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error(INVALID_PREFERENCES_ERROR);
  const values: PreferenceMap = new Map();
  for (const [guildId, users] of Object.entries(saved)) {
    if (!isDiscordId(guildId) || !Array.isArray(users) || !users.length || !users.every(isDiscordId)) {
      throw new Error(INVALID_PREFERENCES_ERROR);
    }
    const uniqueUsers = new Set(users);
    if (uniqueUsers.size !== users.length) throw new Error(INVALID_PREFERENCES_ERROR);
    values.set(guildId, uniqueUsers);
  }
  checkCapacity(values);
  return values;
}

function serializePreferences(values: PreferenceMap): string {
  const content = `${JSON.stringify(Object.fromEntries([...values].map(([guild, users]) => [guild, [...users]])), null, 2)}\n`;
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error(SIZE_LIMIT_ERROR);
  return content;
}

/** Only opted-out server/account IDs are retained. Re-enabling or removing the bot deletes them. */
export class PersonalPreferences {
  private values: PreferenceMap = new Map();
  private pending = Promise.resolve();
  private readonly path: string;

  constructor(path: string, private readonly write = atomicWrite) {
    this.path = resolve(path);
    let saved: unknown;
    try { saved = readPreferences(this.path); }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('Could not load personal auto-fix preferences.', { cause });
    }
    this.values = parsePreferences(saved);
  }

  /** Read current durable state again before publishing or removing an automatic replacement. */
  isOptedOut(guildId: string, userId: string): boolean {
    return this.values.get(guildId)?.has(userId) ?? false;
  }

  setOptedOut(guildId: string, userId: string, optedOut: boolean): Promise<void> {
    if (!isDiscordId(guildId) || !isDiscordId(userId) || typeof optedOut !== 'boolean') {
      return Promise.reject(new Error('Personal preferences require Discord server/account IDs and a boolean.'));
    }
    return this.change(next => {
      if ((next.get(guildId)?.has(userId) ?? false) === optedOut) return false;
      const users = new Set(next.get(guildId));
      if (optedOut) users.add(userId); else users.delete(userId);
      if (users.size) next.set(guildId, users); else next.delete(guildId);
      return true;
    });
  }

  removeGuild(guildId: string): Promise<void> {
    if (!isDiscordId(guildId)) return Promise.reject(new Error('Invalid Discord server ID.'));
    return this.change(next => next.delete(guildId));
  }

  /** Remove records for guilds the bot left while offline, using the complete ready-time guild list. */
  retainGuilds(guildIds: Iterable<string>): Promise<void> {
    const retained = new Set<string>();
    for (const id of guildIds) {
      if (!isDiscordId(id)) return Promise.reject(new Error('Invalid Discord server IDs.'));
      retained.add(id);
    }
    return this.change(next => {
      let changed = false;
      for (const guildId of next.keys()) if (!retained.has(guildId)) { next.delete(guildId); changed = true; }
      return changed;
    });
  }

  /** Wait for already queued writes before shutdown. Individual failures are reported to their callers. */
  flush(): Promise<void> { return this.pending; }

  private change(update: (next: PreferenceMap) => boolean): Promise<void> {
    const saved = this.pending.then(async () => {
      const next = new Map(this.values);
      if (!update(next)) return;
      checkCapacity(next);
      await this.write(this.path, serializePreferences(next));
      this.values = next;
    });
    this.pending = saved.catch(() => {});
    return saved;
  }
}
