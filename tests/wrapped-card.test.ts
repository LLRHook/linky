import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PersonalTotals } from '../src/services/WrappedAccount';
import { annualCard, canShareYear } from '../src/commands/WrappedCard';

const ZERO: Readonly<PersonalTotals> = Object.freeze({
  slash: 0,
  message: 0,
  button: 0,
  select: 0,
  modal: 0,
  automatic: 0,
  manual: 0,
  confirmed: 0,
});

function totals(overrides: Partial<PersonalTotals> = {}): Readonly<PersonalTotals> {
  return Object.freeze({ ...ZERO, ...overrides });
}

function utc(iso: string): number {
  return Date.parse(iso);
}

describe('canShareYear', () => {
  it('enforces UTC midnight boundaries for current and previous years', () => {
    const active = totals({ slash: 1 });

    // End of November UTC: current year not yet shareable, previous year shareable.
    const novEnd = utc('2026-11-30T23:59:59.999Z');
    assert.equal(canShareYear(active, 2026, novEnd), false);
    assert.equal(canShareYear(active, 2025, novEnd), true);

    // Exact Dec 1 UTC midnight: current year becomes shareable; previous year remains shareable.
    const decStart = utc('2026-12-01T00:00:00.000Z');
    assert.equal(canShareYear(active, 2026, decStart), true);
    assert.equal(canShareYear(active, 2025, decStart), true);

    // Last millisecond of December UTC: both current and previous remain shareable.
    const decEnd = utc('2026-12-31T23:59:59.999Z');
    assert.equal(canShareYear(active, 2026, decEnd), true);
    assert.equal(canShareYear(active, 2025, decEnd), true);

    // Exact Jan 1 UTC midnight rollover: 2026 becomes previous year, 2025 expires, 2027 waits for December.
    const janStart = utc('2027-01-01T00:00:00.000Z');
    assert.equal(canShareYear(active, 2027, janStart), false);
    assert.equal(canShareYear(active, 2026, janStart), true);
    assert.equal(canShareYear(active, 2025, janStart), false);

    // Previous year remains shareable throughout the entire following year.
    assert.equal(canShareYear(active, 2026, utc('2027-06-15T12:00:00.000Z')), true);
    assert.equal(canShareYear(active, 2026, utc('2027-12-31T23:59:59.999Z')), true);
    assert.equal(canShareYear(active, 2026, utc('2028-01-01T00:00:00.000Z')), false);

    // Future years and invalid inputs are rejected.
    assert.equal(canShareYear(active, 2028, janStart), false);
    assert.equal(canShareYear(active, 2026.5, decStart), false);
    assert.equal(canShareYear(active, 2026, Number.NaN), false);
  });

  it('rejects null, empty, and confirmed-only totals without requests or preview attempts', () => {
    const dec = utc('2026-12-15T00:00:00.000Z');
    const jan = utc('2027-01-15T00:00:00.000Z');

    assert.equal(canShareYear(null, 2026, dec), false);
    assert.equal(canShareYear(null, 2026, jan), false);
    assert.equal(canShareYear(ZERO, 2026, dec), false);
    assert.equal(canShareYear(ZERO, 2026, jan), false);
    assert.equal(canShareYear(totals({ confirmed: 3 }), 2026, dec), false);
    assert.equal(canShareYear(totals({ confirmed: 3 }), 2026, jan), false);
  });

  it('allows sharing when any single request or preview attempt counter is positive', () => {
    const dec = utc('2026-12-01T00:00:00.000Z');
    const fields: Array<keyof PersonalTotals> = [
      'slash', 'message', 'button', 'select', 'modal', 'automatic', 'manual',
    ];
    for (const field of fields) {
      assert.equal(canShareYear(totals({ [field]: 1 }), 2026, dec), true, `expected ${field}=1 to be shareable`);
    }
  });
});

describe('annualCard', () => {
  it('labels current UTC year as year to date and previous UTC year as complete across UTC midnight', () => {
    const sample = totals({ slash: 2, automatic: 1, confirmed: 1 });

    const beforeMidnight = annualCard(sample, 2026, utc('2026-12-31T23:59:59.999Z')).toJSON();
    assert.equal(beforeMidnight.color, 0x455bea);
    assert.equal(beforeMidnight.title, 'My 2026 Linky Wrapped');
    assert.match(beforeMidnight.description ?? '', /2026 UTC · Year to date/);
    assert.doesNotMatch(beforeMidnight.description ?? '', /Complete year/i);

    const afterMidnight = annualCard(sample, 2026, utc('2027-01-01T00:00:00.000Z')).toJSON();
    assert.equal(afterMidnight.color, 0x455bea);
    assert.equal(afterMidnight.title, 'My 2026 Linky Wrapped');
    assert.match(afterMidnight.description ?? '', /2026 UTC · Complete year/);
    assert.doesNotMatch(afterMidnight.description ?? '', /Year to date/i);
  });

  it('shows scope, exact breakdowns, multiplicity, and keeps requests separate from previews', () => {
    const sample = totals({
      slash: 1,
      message: 0,
      button: 0,
      select: 0,
      modal: 0,
      automatic: 3,
      manual: 2,
      confirmed: 4,
    });
    const json = annualCard(sample, 2027, utc('2027-12-10T12:00:00.000Z')).toJSON();
    const fields = json.fields ?? [];

    assert.equal(fields.length, 2);
    assert.equal(fields[0].name, '1 request');
    assert.equal(fields[0].inline, true);
    assert.equal(fields[0].value, [
      '**1** Slash commands',
      '**0** Message actions',
      '**0** Buttons',
      '**0** Menus',
      '**0** Forms',
    ].join('\n'));

    assert.equal(fields[1].name, '5 preview attempts');
    assert.equal(fields[1].inline, true);
    assert.equal(fields[1].value, [
      '**4** of **5** deliveries confirmed',
      '',
      '**3** Automatic',
      '**2** Manual',
    ].join('\n'));

    // Never adds requests (1) to preview attempts (5) to produce 6.
    const serialized = JSON.stringify(json);
    assert.doesNotMatch(serialized, /\b6\b/);

    // Scope and methodology disclosures.
    assert.match(json.description ?? '', /across Linky/i);
    assert.match(json.footer?.text ?? '', /partial/i);
    assert.match(json.footer?.text ?? '', /Repeated requests and retries count/i);
    assert.match(json.footer?.text ?? '', /one request can trigger several previews/i);

    // Pure and identical for private preview and public share.
    assert.deepEqual(annualCard(sample, 2027, utc('2027-12-10T12:00:00.000Z')).toJSON(), json);
  });

  it('handles zero totals and singular preview attempt labels cleanly', () => {
    const emptyJson = annualCard(ZERO, 2027, utc('2027-12-01T00:00:00.000Z')).toJSON();
    assert.equal(emptyJson.fields?.[0].name, '0 requests');
    assert.equal(emptyJson.fields?.[1].name, '0 preview attempts');
    assert.match(emptyJson.fields?.[1].value ?? '', /\*\*0\*\* of \*\*0\*\* deliveries confirmed/);
    assert.match(emptyJson.description ?? '', /No activity recorded/i);

    const singleAttempt = annualCard(
      totals({ slash: 0, manual: 1, confirmed: 1 }),
      2026,
      utc('2027-02-01T00:00:00.000Z'),
    ).toJSON();
    assert.equal(singleAttempt.fields?.[0].name, '0 requests');
    assert.equal(singleAttempt.fields?.[1].name, '1 preview attempt');
    assert.match(singleAttempt.fields?.[1].value ?? '', /\*\*1\*\* of \*\*1\*\* deliveries confirmed/);
  });

  it('formats large counts cleanly within Discord embed limits', () => {
    const large = totals({
      slash: 1_234_567,
      message: 234_567,
      button: 34_567,
      select: 4_567,
      modal: 567,
      automatic: 9_876_543,
      manual: 123_457,
      confirmed: 9_500_000,
    });
    const json = annualCard(large, 2027, utc('2027-12-20T00:00:00.000Z')).toJSON();

    assert.equal(json.fields?.[0].name, '1,508,835 requests');
    assert.match(json.fields?.[0].value ?? '', /\*\*1,234,567\*\* Slash commands/);
    assert.match(json.fields?.[0].value ?? '', /\*\*234,567\*\* Message actions/);
    assert.match(json.fields?.[0].value ?? '', /\*\*34,567\*\* Buttons/);
    assert.match(json.fields?.[0].value ?? '', /\*\*4,567\*\* Menus/);
    assert.match(json.fields?.[0].value ?? '', /\*\*567\*\* Forms/);

    assert.equal(json.fields?.[1].name, '10,000,000 preview attempts');
    assert.match(json.fields?.[1].value ?? '', /\*\*9,500,000\*\* of \*\*10,000,000\*\* deliveries confirmed/);
    assert.match(json.fields?.[1].value ?? '', /\*\*9,876,543\*\* Automatic/);
    assert.match(json.fields?.[1].value ?? '', /\*\*123,457\*\* Manual/);

    // Discord embed character limits.
    const totalChars =
      (json.title?.length ?? 0) +
      (json.description?.length ?? 0) +
      (json.footer?.text.length ?? 0) +
      (json.fields ?? []).reduce((sum, f) => sum + f.name.length + f.value.length, 0);
    assert.ok(totalChars <= 6000, `embed length ${totalChars} exceeds 6000`);
  });

  it('omits links, personal dates, mentions, identifiers, decorative emojis, scores, and private controls', () => {
    const sample = totals({
      slash: 12,
      message: 3,
      button: 4,
      select: 2,
      modal: 1,
      automatic: 15,
      manual: 5,
      confirmed: 19,
    });
    const json = annualCard(sample, 2027, utc('2027-12-25T15:30:00.000Z')).toJSON();

    assert.equal(json.url, undefined);
    assert.equal(json.timestamp, undefined);
    assert.equal(json.author, undefined);
    assert.equal(json.thumbnail, undefined);
    assert.equal(json.image, undefined);
    assert.equal(json.footer?.icon_url, undefined);

    const text = [
      json.title ?? '',
      json.description ?? '',
      ...(json.fields ?? []).flatMap(f => [f.name, f.value]),
      json.footer?.text ?? '',
    ].join('\n');

    // No links, mentions, emojis, percentages, ranks/scores, personal dates, or private controls.
    assert.doesNotMatch(text, /https?:\/\/|linkybot\.dev/i);
    assert.doesNotMatch(text, /<[@#]|@everyone|@here/);
    assert.doesNotMatch(text, /\p{Extended_Pictographic}/u);
    assert.doesNotMatch(text, /%|\brank\b|\bscore\b|\bpercentile\b|\btop\s+\d/i);
    assert.doesNotMatch(text, /\b2027-12-25\b|\bDecember\b|\bopt[- ]?in\b|\bsince\b/i);
    assert.doesNotMatch(text, /\/wrapped|\/fix|Stop & delete|Share here|expire|settings|controls/i);
    assert.doesNotMatch(text, /twitter|tiktok|instagram|reddit|youtube|bluesky/i);
  });
});
