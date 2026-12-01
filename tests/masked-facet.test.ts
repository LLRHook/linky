import assert from 'node:assert/strict';
import test from 'node:test';
import { blueskyText } from '../src/services/BlueskyPost';

const cases = [
  ['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['*x*', '\\*x\\*'],
  ['~~y~~', '\\~\\~y\\~\\~'], ['`z`', '\\`z\\`'], ['[q]', '\\[q\\]'], ['\\', '\\\\'],
] as const;

test('BUG-1795648785: unsafe facet labels are literal text with fixed links; safe labels keep their flow', () => {
  const target = 'https://example.com/full?q=kept';
  const facet = (s: string) => [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(s) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: target }] }];
  for (const [raw, escaped] of cases) {
    assert.equal(blueskyText(raw, facet(raw)), `${escaped} [Link](<${target}>)`);
    assert.equal(blueskyText(`${raw} ${raw}`, facet(raw)), `${escaped} [Link](<${target}>) ${escaped}`, 'only the facet is linked');
  }
  for (const safe of ['example.com/docs', 'é 中文 123', "a.,:/?=&%+@#'!-b"]) {
    assert.equal(blueskyText(safe, facet(safe)), `[${safe}](<${target}>)`);
  }
  assert.equal(blueskyText('_abc_', []), '\\_abc\\_', 'no facet stays ordinary text');
});

test('long facet labels preserve safe shortened flow and retain unsafe literal fallback', () => {
  const target = 'https://example.com/full';
  for (const [raw, shown, safe] of [['a'.repeat(80), 'a'.repeat(59) + '…', true],
    ['_'.repeat(80), '\\_'.repeat(59) + '…', false]] as const) {
    const facet = [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(raw) },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: target }] }];
    assert.equal(blueskyText(raw, facet), safe ? `[${shown}](<${target}>)` : `${shown} [Link](<${target}>)`);
  }
});
