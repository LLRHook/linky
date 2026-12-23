import { readFileSync, statSync } from 'node:fs';
import { DISCORD_ID } from './LinkConfiguration';

const CAPACITY = 100_000;
const MAX_BYTES = 2_400_002;

/** Parent message IDs of the reply threads earlier versions opened. The file is only read; an unusable one is left in place. */
export function readReplyThreadHistory(path: string, warn: (reason: string) => void = () => {}): ReadonlySet<string> {
  try {
    if (statSync(path).size > MAX_BYTES) throw new Error('History exceeds byte limit');
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(value) || value.length > CAPACITY || value.some(id => typeof id !== 'string' || !DISCORD_ID.test(id))) {
      throw new Error('Invalid reply thread history');
    }
    return new Set(value as string[]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      warn('Reply thread history could not be read; old reply threads are found by their thread flag only');
    }
    return new Set();
  }
}
