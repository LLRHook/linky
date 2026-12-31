import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { validDate } from './UsageCounts';
import type { PersonalTotals } from './WrappedAccount';

export interface WrappedEntry { since: string; years: Record<string, PersonalTotals> }
/** A null value is a durable off preference. Existing LW01 active entries are unchanged. */
export type WrappedRecords = Map<string, WrappedEntry | null>;
export const MAX_ACCOUNTS = 10_000;
export const MAX_WRAPPED_BYTES = 8 * 1_024 * 1_024;
const HEADER = Buffer.from('LW01');
const IV_BYTES = 12, TAG_BYTES = 16;
const PREFIX = HEADER.length + IV_BYTES + TAG_BYTES;
const KEY_FORMAT = /^[a-fA-F0-9]{64}$/;
const REFERENCE = /^[A-Za-z0-9_-]{43}$/;
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));

export function emptyTotals(): PersonalTotals {
  return { slash: 0, message: 0, button: 0, select: 0, modal: 0, automatic: 0, manual: 0, confirmed: 0 };
}
const fields = Object.keys(emptyTotals());

function validTotals(value: unknown): value is PersonalTotals {
  return object(value) && Object.keys(value).length === fields.length &&
    fields.every(k => typeof value[k] === 'number' && Number.isSafeInteger(value[k]) && value[k] >= 0 && value[k] <= 1_000_000_000) &&
    Number(value.confirmed) <= Number(value.automatic) + Number(value.manual);
}

function validEntry(value: unknown, today: string): value is WrappedEntry {
  if (!object(value) || Object.keys(value).length !== 2 || typeof value.since !== 'string' ||
    !validDate(value.since) || value.since > today || !object(value.years)) return false;
  const since = value.since.slice(0, 4), current = today.slice(0, 4);
  const years = Object.entries(value.years);
  return years.length > 0 && years.length <= 2 && years.every(([year, totals]) =>
    /^\d{4}$/.test(year) && year >= since && year <= current && validTotals(totals));
}

/** A keyed lookup is still personal data. Encrypt the whole map, including preferences and start dates. */
export class WrappedSnapshot {
  private readonly lookup: Buffer;
  private readonly encryption: Buffer;

  constructor(secret: string) {
    if (!KEY_FORMAT.test(secret)) throw Error('invalid_key');
    const master = Buffer.from(secret, 'hex');
    const derive = (info: string) => Buffer.from(hkdfSync('sha256', master, HEADER, info, 32));
    this.lookup = derive('Linky personal Wrapped account v1');
    this.encryption = derive('Linky personal Wrapped snapshot v1');
    master.fill(0);
  }

  reference(accountId: string): string {
    return createHmac('sha256', this.lookup).update(accountId).digest('base64url');
  }

  seal(records: WrappedRecords): Buffer {
    if (records.size > MAX_ACCOUNTS) throw Error('capacity');
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.encryption, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(HEADER);
    const data = cipher.update(JSON.stringify([...records]), 'utf8');
    const tail = cipher.final();
    const payload = Buffer.concat([HEADER, iv, cipher.getAuthTag(), data, tail]);
    if (payload.length > MAX_WRAPPED_BYTES) throw Error('capacity');
    return payload;
  }

  open(payload: Buffer, today: string): WrappedRecords {
    if (payload.length <= PREFIX || payload.length > MAX_WRAPPED_BYTES ||
      !payload.subarray(0, HEADER.length).equals(HEADER)) throw Error('invalid_snapshot');
    const ivEnd = HEADER.length + IV_BYTES;
    const decipher = createDecipheriv('aes-256-gcm', this.encryption, payload.subarray(HEADER.length, ivEnd),
      { authTagLength: TAG_BYTES });
    decipher.setAAD(HEADER);
    decipher.setAuthTag(payload.subarray(ivEnd, PREFIX));
    const plain = Buffer.concat([decipher.update(payload.subarray(PREFIX)), decipher.final()]);
    const rows: unknown = JSON.parse(plain.toString('utf8'));
    if (!Array.isArray(rows) || rows.length > MAX_ACCOUNTS) throw Error('invalid_snapshot');
    const records: WrappedRecords = new Map();
    for (const item of rows) {
      if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string' || !REFERENCE.test(item[0]) ||
        records.has(item[0]) || (item[1] !== null && !validEntry(item[1], today))) throw Error('invalid_record');
      records.set(item[0], item[1]);
    }
    return records;
  }
}
