import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { DISCORD_ID, REWRITE_PLATFORMS, type RewritePlatform } from './LinkConfiguration';

export interface ServerPreferences {
  mode?: 'replace' | 'reply';
  /** Off by default; only fresh, confirmed single-link Reply deliveries may hide the source embed. */
  replySuppressEmbeds?: boolean;
  platforms?: Partial<Record<RewritePlatform, boolean>>;
  translateTweets?: boolean;
  /** Show the top reply or comment in the post. Absent means off. The name predates that display. */
  replies?: boolean;
  /** Additional channel restriction; absent inherits scope, empty disables every channel. */
  channelIds?: string[];
  /** Guild role deny list for automatic previews; empty is omitted on disk. */
  excludedRoleIds?: string[];
  youtubeDisplay?: 'preview' | 'counts' | 'counts-and-comment';
  /** Absent keeps the existing age restriction; this never changes server or channel enablement. */
  eromeChannels?: 'age-restricted' | 'all';
}

type ServerRecord = ServerPreferences & { enabled?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

// Retired Instagram caption choices that saved settings may still hold; loading ignores them and the next save drops them.
const RETIRED_FIELDS = ['translateInstagram', 'instagramPresentation'];

function parseRecord(value: unknown, allowEnabled: boolean, guildId: string): ServerRecord {
  const fields = ['replySuppressEmbeds', 'mode', 'platforms', 'translateTweets', 'replies', 'channelIds', 'excludedRoleIds', 'youtubeDisplay', 'eromeChannels',
    ...(allowEnabled ? ['enabled', ...RETIRED_FIELDS] : [])];
  if (!isRecord(value) || Reflect.ownKeys(value).some(key => typeof key !== 'string' || !fields.includes(key))) {
    throw new Error('Unknown server preference fields.');
  }
  const result: ServerRecord = {};
  if (Object.hasOwn(value, 'replySuppressEmbeds')) {
    if (typeof value.replySuppressEmbeds !== 'boolean') throw new Error('Reply embed suppression must be a boolean.');
    result.replySuppressEmbeds = value.replySuppressEmbeds;
  }
  if (Object.hasOwn(value, 'replies')) {
    if (typeof value.replies !== 'boolean') throw new Error('Replies must be a boolean.');
    result.replies = value.replies;
  }
  if (Object.hasOwn(value, 'enabled')) {
    if (typeof value.enabled !== 'boolean') throw new Error('Server enablement must be a boolean.');
    result.enabled = value.enabled;
  }
  if (Object.hasOwn(value, 'mode')) {
    if (value.mode !== 'replace' && value.mode !== 'reply') throw new Error('Server mode must be replace or reply.');
    result.mode = value.mode;
  }
  if (Object.hasOwn(value, 'translateTweets')) {
    if (typeof value.translateTweets !== 'boolean') throw new Error('Tweet translation must be a boolean.');
    result.translateTweets = value.translateTweets;
  }
  if (Object.hasOwn(value, 'youtubeDisplay')) {
    if (value.youtubeDisplay !== 'preview' && value.youtubeDisplay !== 'counts' && value.youtubeDisplay !== 'counts-and-comment') {
      throw new Error('YouTube display must be preview, counts, or counts-and-comment.');
    }
    result.youtubeDisplay = value.youtubeDisplay;
  }
  if (Object.hasOwn(value, 'eromeChannels')) {
    if (value.eromeChannels !== 'age-restricted' && value.eromeChannels !== 'all') {
      throw new Error('Erome channels must be age-restricted or all.');
    }
    result.eromeChannels = value.eromeChannels;
  }
  if (Object.hasOwn(value, 'channelIds')) {
    if (!Array.isArray(value.channelIds) || value.channelIds.length > 25 ||
        [...value.channelIds].some(id => typeof id !== 'string' || !DISCORD_ID.test(id)) ||
        new Set(value.channelIds).size !== value.channelIds.length) {
      throw new Error('Channel preferences require up to 25 unique Discord channel IDs.');
    }
    result.channelIds = [...value.channelIds];
  }
  if (Object.hasOwn(value, 'excludedRoleIds')) {
    if (!Array.isArray(value.excludedRoleIds) || value.excludedRoleIds.length > 25 ||
        [...value.excludedRoleIds].some(id => typeof id !== 'string' || DISCORD_ID.exec(id)?.[0] !== id || id === guildId)) {
      throw new Error('Role exclusions require up to 25 Discord role IDs.');
    }
    if (value.excludedRoleIds.length || !allowEnabled) result.excludedRoleIds = [...new Set(value.excludedRoleIds)];
  }
  if (Object.hasOwn(value, 'platforms')) {
    const platforms = value.platforms;
    if (!isRecord(platforms) || Reflect.ownKeys(platforms).some(key =>
      typeof key !== 'string' || !(REWRITE_PLATFORMS as readonly string[]).includes(key) || typeof platforms[key] !== 'boolean')) {
      throw new Error('Server platforms must contain known platform names and booleans.');
    }
    result.platforms = { ...platforms };
  }
  return result;
}

/** Explicit server choices override the operator's channel/server allowlists. */
export class ServerSettings {
  private values = new Map<string, ServerRecord>();
  private pending = Promise.resolve();
  private readonly path: string;

  constructor(path: string, private readonly write = atomicWrite) {
    this.path = resolve(path);
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(this.path, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`Could not load server settings at ${this.path}`, { cause: err });
    }
    try {
      if (!isRecord(saved)) throw new Error('Expected a JSON object.');
      this.values = new Map(Object.entries(saved).map(([id, value]) => {
        if (!DISCORD_ID.test(id)) throw new Error('Invalid Discord server ID.');
        return [id, typeof value === 'boolean' ? { enabled: value } : parseRecord(value, true, id)];
      }));
    } catch (cause) {
      throw new Error(`Invalid server settings at ${this.path}: expected server IDs with booleans or preference records.`, { cause });
    }
  }

  get(serverId: string): boolean | undefined {
    return this.values.get(serverId)?.enabled;
  }

  getPreferences(serverId: string): ServerPreferences {
    const { enabled: _enabled, ...preferences } = this.values.get(serverId) ?? {};
    return { ...preferences,
      ...(preferences.platforms ? { platforms: { ...preferences.platforms } } : {}),
      ...(preferences.channelIds ? { channelIds: [...preferences.channelIds] } : {}),
      ...(preferences.excludedRoleIds ? { excludedRoleIds: [...preferences.excludedRoleIds] } : {}),
    };
  }

  set(serverId: string, enabled: boolean): Promise<void> {
    if (typeof serverId !== 'string' || !DISCORD_ID.test(serverId) || typeof enabled !== 'boolean') {
      return Promise.reject(new Error('Server settings require a Discord server ID and a boolean.'));
    }
    return this.change(serverId, previous => ({ ...previous, enabled }));
  }

  update(serverId: string, patch: ServerPreferences): Promise<void> {
    let preferences: ServerPreferences;
    try {
      if (typeof serverId !== 'string' || !DISCORD_ID.test(serverId)) throw new Error('Server settings require a Discord server ID.');
      preferences = parseRecord(patch, false, serverId);
    } catch (err) {
      return Promise.reject(err);
    }
    return this.change(serverId, previous => ({
      ...previous, ...preferences,
      ...(preferences.platforms ? { platforms: { ...previous.platforms, ...preferences.platforms } } : {}),
    }));
  }

  /** Remove only the channel preference, preserving saved enablement and legacy operator scope. */
  resetChannelScope(serverId: string): Promise<void> {
    if (typeof serverId !== 'string' || !DISCORD_ID.test(serverId)) {
      return Promise.reject(new Error('Server settings require a Discord server ID.'));
    }
    return this.change(serverId, previous => {
      const { channelIds: _channelIds, ...rest } = previous;
      return rest;
    });
  }

  private change(serverId: string, update: (previous: ServerRecord) => ServerRecord): Promise<void> {
    const saved = this.pending.then(async () => {
      const record = update(this.values.get(serverId) ?? {});
      if (!record.excludedRoleIds?.length) delete record.excludedRoleIds;
      const next = new Map(this.values).set(serverId, record);
      const serializable = Object.fromEntries([...next].map(([id, record]) =>
        [id, Object.keys(record).length === 1 && record.enabled !== undefined ? record.enabled : record]));
      await this.write(this.path, `${JSON.stringify(serializable, null, 2)}\n`);
      this.values = next;
    });
    this.pending = saved.catch(() => {});
    return saved;
  }
}
