import assert from 'node:assert/strict';
import test from 'node:test';
import { blueskyText } from '../src/services/BlueskyPost';

test('BUG-1796096550: facet truncation counts code points at 59, 60 and 61', () => {
  for (const raw of ['a'.repeat(58) + '😀more', '😀'.repeat(59), '😀'.repeat(60), '😀'.repeat(61), 'a'.repeat(61)]) {
    const target = 'https://example.com/full?kept=1';
    const facets = [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(raw) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: target }] }];
    const points = Array.from(raw);
    const label = points.length > 60 ? points.slice(0, 59).join('') + '…' : raw;
    const expected = raw.includes('😀') ? `${label} [Link](<${target}>)` : `[${label}](<${target}>)`;
    const output = blueskyText(raw, facets);
    assert.equal(output, expected);
    assert.equal(Array.from(output).some(point => point.length === 1 && /[\uD800-\uDFFF]/.test(point)), false);
    assert.equal(blueskyText(raw + ' ' + raw, facets), expected + ' ' + raw);
  }
});
