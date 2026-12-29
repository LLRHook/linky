import { closeSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { DISCORD_ID, type RewritePlatform } from './LinkConfiguration';
import type { ServerPreferences } from './ServerSettings';

// Only manual previews belong here. New server features must opt in to DMs explicitly.
export const DIRECT_PLATFORMS = ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch',
  'facebook', 'articles', 'pixiv', 'qbdimes'] as const satisfies readonly RewritePlatform[];
export const DIRECT_DEFAULTS = { replies: true, translateTweets: true, youtubeDisplay: 'counts-and-comment' } as const;
export const DIRECT_PREFERENCE_LIMIT = 10_000;
const MAX_BYTES = 4 * 1024 * 1024;
type Choices = Pick<ServerPreferences, keyof typeof DIRECT_DEFAULTS> & {
  platforms?: Partial<Record<typeof DIRECT_PLATFORMS[number], boolean>>;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validate(userId: string, value: unknown): Choices {
  if (typeof userId !== 'string' || !DISCORD_ID.test(userId)) throw new Error('Invalid Discord account ID.');
  if (!record(value) || Reflect.ownKeys(value).some(key => key !== 'platforms' && !Object.hasOwn(DIRECT_DEFAULTS, key))) {
    throw new Error('Invalid DM preferences.');
  }
  const choices: Choices = {};
  for (const key of ['replies', 'translateTweets'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    if (typeof value[key] !== 'boolean') throw new Error('Expected a boolean DM preference.');
    choices[key] = value[key];
  }
  if (Object.hasOwn(value, 'youtubeDisplay')) {
    const display = value.youtubeDisplay;
    if (display !== 'preview' && display !== 'counts' && display !== 'counts-and-comment') {
      throw new Error('Invalid YouTube display.');
    }
    choices.youtubeDisplay = display;
  }
  if (Object.hasOwn(value, 'platforms')) {
    const platforms = value.platforms;
    if (!record(platforms) || Reflect.ownKeys(platforms).some(key => typeof key !== 'string' ||
      !(DIRECT_PLATFORMS as readonly string[]).includes(key) || typeof platforms[key] !== 'boolean')) {
      throw new Error('Invalid DM platform preference.');
    }
    choices.platforms = { ...platforms };
  }
  return choices;
}

/** A missing field follows the default, including platforms enabled by the operator. */
function deviations(previous: Choices, patch: Choices): Choices {
  const merged = { ...previous, ...patch };
  const result: Choices = {};
  if (merged.replies === false) result.replies = false;
  if (merged.translateTweets === false) result.translateTweets = false;
  if (merged.youtubeDisplay && merged.youtubeDisplay !== DIRECT_DEFAULTS.youtubeDisplay) result.youtubeDisplay = merged.youtubeDisplay;
  const platforms = { ...previous.platforms, ...patch.platforms };
  for (const platform of DIRECT_PLATFORMS) {
    if (platforms[platform] === false) (result.platforms ??= {})[platform] = false;
  }
  return result;
}

function readPreferences(path: string): unknown {
  const file = openSync(path, 'r');
  try {
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length <= MAX_BYTES) {
      const count = readSync(file, bytes, length, bytes.length - length, null);
      if (!count) return JSON.parse(bytes.toString('utf8', 0, length));
      length += count;
    }
    throw new Error('DM preference file exceeds the size limit.');
  } finally { closeSync(file); }
}

/** Per-requester DM choices only. The server auto-fix opt-out store is independent. */
export class DirectPreferences {
  private values = new Map<string, Choices>();
  private pending = Promise.resolve();
  private readonly path: string;

  constructor(path: string, private readonly write = atomicWrite) {
    this.path = resolve(path);
    let saved: unknown;
    try { saved = readPreferences(this.path); }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('Could not load DM preferences.', { cause });
    }
    if (!record(saved) || Object.keys(saved).length > DIRECT_PREFERENCE_LIMIT) throw new Error('Invalid DM preference store.');
    for (const [userId, entry] of Object.entries(saved)) {
      const choices = deviations({}, validate(userId, entry));
      if (Object.keys(choices).length) this.values.set(userId, choices);
    }
  }

  get(userId: string): ServerPreferences {
    const saved = this.values.get(userId);
    return { ...DIRECT_DEFAULTS, ...saved, ...(saved?.platforms && { platforms: { ...saved.platforms } }) };
  }

  async update(userId: string, patch: Choices): Promise<void> {
    return this.change(userId, validate(userId, patch));
  }

  async reset(userId: string): Promise<void> {
    validate(userId, {});
    return this.change(userId, undefined);
  }

  flush(): Promise<void> { return this.pending; }

  private change(userId: string, patch: Choices | undefined): Promise<void> {
    const saved = this.pending.then(async () => {
      const previous = this.values.get(userId) ?? {};
      const choices = patch ? deviations(previous, patch) : {};
      if (JSON.stringify(previous) === JSON.stringify(choices)) return;
      const next = new Map(this.values);
      if (Object.keys(choices).length) next.set(userId, choices);
      else next.delete(userId);
      if (next.size > DIRECT_PREFERENCE_LIMIT) throw new Error('DM preference record limit reached.');
      const content = JSON.stringify(Object.fromEntries(next)) + '\n';
      if (Buffer.byteLength(content) > MAX_BYTES) throw new Error('DM preference file exceeds the size limit.');
      await this.write(this.path, content);
      this.values = next;
    });
    this.pending = saved.catch(() => {});
    return saved;
  }
}
