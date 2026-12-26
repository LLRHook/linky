import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { atomicWrite } from './AtomicWrite';
import { DISCORD_ID } from './LinkConfiguration';

export const LEETIFY_KEY = /^[A-Za-z0-9_-]{16,128}$/;

/** Each server's own Leetify API key. Keys are only ever sent to Leetify: never shown, logged or put in an error. */
export class LeetifyKeys {
  private values = new Map<string, string>();
  private pending = Promise.resolve();
  private readonly path: string;

  constructor(path: string, private readonly write = atomicWrite) {
    this.path = resolve(path);
    let saved: unknown;
    try { saved = JSON.parse(readFileSync(this.path, 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('Could not load the servers\' Leetify keys.');
    }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
        Object.entries(saved).some(([id, key]) => !DISCORD_ID.test(id) || typeof key !== 'string' || !LEETIFY_KEY.test(key))) {
      throw new Error('Invalid Leetify key file.');
    }
    this.values = new Map(Object.entries(saved));
  }

  get(guildId: string): string | undefined { return this.values.get(guildId); }

  set(guildId: string, key: string): Promise<void> {
    if (!DISCORD_ID.test(guildId) || !LEETIFY_KEY.test(key)) return Promise.reject(new Error('Invalid server ID or Leetify key.'));
    return this.change(next => { next.set(guildId, key); return true; });
  }

  remove(guildId: string): Promise<void> { return this.change(next => next.delete(guildId)); }

  /** Forget the keys of servers the bot left while offline, using the complete ready-time server list. */
  retainGuilds(guildIds: Iterable<string>): Promise<void> {
    const retained = new Set(guildIds);
    return this.change(next => [...next.keys()].filter(id => !retained.has(id) && next.delete(id)).length > 0);
  }

  flush(): Promise<void> { return this.pending; }

  private change(update: (next: Map<string, string>) => boolean): Promise<void> {
    const saved = this.pending.then(async () => {
      const next = new Map(this.values);
      if (!update(next)) return;
      await this.write(this.path, `${JSON.stringify(Object.fromEntries(next), null, 2)}\n`);
      this.values = next;
    });
    this.pending = saved.catch(() => {});
    return saved;
  }
}

/** Ask Leetify whether it accepts a key. Null when Leetify could not be reached. */
export async function checkLeetifyKey(key: string, request: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const response = await request('https://api-public.cs-prod.leetify.com/api-key/validate', {
      headers: { Authorization: `Bearer ${key}` }, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(5_000) });
    void response.body?.cancel().catch(() => {});
    return response.ok ? true : response.status === 401 || response.status === 403 ? false : null;
  } catch { return null; }
}
