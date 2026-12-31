import { isDeepStrictEqual } from 'node:util';

// Compare writable fields only. Discord adds identifiers, version numbers and legacy defaults.
// Reject malformed inputs before deciding that a global replacement is necessary.
function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid Discord command definition');
}

function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (value == null) return [];
  check(Array.isArray(value));
  return value;
}

function flag(value: unknown, fallback = false): boolean {
  if (value == null) return fallback;
  check(typeof value === 'boolean');
  return value;
}

function scope(value: unknown): Set<number> | undefined {
  if (value == null) return;
  const values = new Set<number>();
  for (const n of list(value)) {
    check(typeof n === 'number' && Number.isInteger(n) && n >= 0 && !values.has(n));
    values.add(n);
  }
  return values;
}

function translations(value: unknown) {
  const entries = Object.entries(record(value ?? {})).filter(([, text]) => text != null);
  check(entries.every(([locale, text]) => locale && typeof text === 'string'));
  return Object.fromEntries(entries);
}

function choice(raw: unknown) {
  const { name, name_localizations, value } = record(raw);
  check(typeof name === 'string' && name && (typeof value === 'string' || Number.isFinite(value)));
  return { name, names: translations(name_localizations), value };
}

/** Keep option and choice order, including in nested subcommands. */
function options(input: unknown, depth = 0): unknown[] {
  const seen = new Set<string>();
  return list(input).map(raw => {
    const o = record(raw);
    check(depth < 3 && Number.isInteger(o.type) && Number(o.type) > 0);
    check(typeof o.name === 'string' && o.name && !seen.has(o.name));
    seen.add(o.name);
    check(typeof o.description === 'string' && o.description);
    for (const length of [o.min_length, o.max_length]) check(length == null || (Number.isInteger(length) && Number(length) >= 0));
    for (const bound of [o.min_value, o.max_value]) check(bound == null || Number.isFinite(bound));
    return {
      type: o.type, name: o.name, names: translations(o.name_localizations),
      description: o.description, descriptions: translations(o.description_localizations),
      required: flag(o.required), autocomplete: flag(o.autocomplete), channels: scope(o.channel_types),
      minLength: o.min_length ?? null, maxLength: o.max_length ?? null,
      minValue: o.min_value ?? null, maxValue: o.max_value ?? null,
      choices: list(o.choices).map(choice), options: options(o.options, depth + 1),
    };
  });
}

function index(commands: readonly unknown[]) {
  check(Array.isArray(commands));
  const result = new Map<string, unknown>();
  for (const raw of commands) {
    const c = record(raw);
    const type = c.type === undefined ? 1 : c.type;
    check(Number.isInteger(type) && Number(type) > 0 && typeof c.name === 'string' && c.name);
    const key = String(type) + ':' + c.name;
    check(!result.has(key));
    const description = c.description ?? '';
    check(typeof description === 'string' && (description || type === 2 || type === 3));
    const permission = c.default_member_permissions;
    check(permission == null || (typeof permission === 'string' && /^\d+$/.test(permission)));
    const contexts = scope(c.contexts);
    check(c.handler == null || (Number.isInteger(c.handler) && Number(c.handler) > 0));
    result.set(key, {
      names: translations(c.name_localizations), description, descriptions: translations(c.description_localizations),
      contexts, installations: scope(c.integration_types), nsfw: flag(c.nsfw), handler: c.handler ?? null,
      // Legacy dm_permission has no effect on a command with explicit contexts.
      dm: contexts ? undefined : flag(c.dm_permission, true),
      permission: permission == null ? null : BigInt(permission), options: options(c.options),
    });
  }
  return result;
}

export function commandsMatch(live: readonly unknown[], desired: readonly unknown[]): boolean {
  return isDeepStrictEqual(index(live), index(desired));
}
