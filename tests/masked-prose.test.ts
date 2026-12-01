import assert from 'node:assert/strict';
import test from 'node:test';
import { formatProse } from '../src/services/TweetTranslation';

test('BUG-1795648787: significant URL paths stay literal beside a fixed Link; safe paths remain masked', () => {
  for (const [path, escaped] of [['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['*x*', '\\*x\\*'], ['~~y~~', '\\~\\~y\\~\\~'], ['[q]', '\\[q\\]']]) {
    const target = `https://example.com/${path}?keep=1`;
    const expected = `example.com/${escaped} [Link](<${target}>)`;
    assert.equal(formatProse(target), expected);
    assert.equal(formatProse(`${target} ${target}`), `${expected} ${expected}`, 'repeat links keep both targets');
  }
  assert.equal(formatProse('https://example.com/docs?q=1'), '[example.com/docs](<https://example.com/docs?q=1>)');
  assert.equal(formatProse('plain _abc_'), 'plain \\_abc\\_');
});

test('long prose URL labels preserve safe shortened flow and retain unsafe literal fallback', () => {
  for (const safe of [true, false]) {
    const target = `https://example.com/${(safe ? 'a' : '_').repeat(80)}?full=kept`;
    const shown = 'example.com/' + (safe ? 'a' : '\\_').repeat(47) + '…';
    assert.equal(formatProse(target), safe ? `[${shown}](<${target}>)` : `${shown} [Link](<${target}>)`);
  }
});
