import assert from 'node:assert/strict';
import test from 'node:test';
import { tweetPanelComponents } from '../src/services/TweetPanel';
import type { TweetTranslation } from '../src/services/TweetTranslation';

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}

test('BUG-1796094962: X handles and absent-handle names stay literal beside unchanged Post targets', () => {
  const url = 'https://x.com/a_b/status/123';
  const base: TweetTranslation = { text: '', language: null, url, author: { name: 'Name', url: 'https://x.com/a_b' },
    photos: [], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }], hasMedia: true, hasVideo: false };
  for (const [handle, escaped] of [['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['plain', 'plain']]) {
    const post = { ...base, author: { ...base.author, handle } };
    assert.equal(texts(tweetPanelComponents({ ...post, quote: post }, '')),
      `**Name** @${escaped} [Post](<${url}>)\n> Quoting **Name** @${escaped} [Post](<${url}>)`);
    assert.equal(texts(tweetPanelComponents({ ...post, url: undefined }, '')), `**Name** @${escaped}`);
  }
  for (const [name, escaped] of [['a_b', 'a\\_b'], ['*x*', '\\*x\\*'], ['[q]', '\\[q\\]'], ['\\', '\\\\']]) {
    const post = { ...base, author: { ...base.author, name } };
    assert.equal(texts(tweetPanelComponents(post, '')), `**${escaped}** [Post](<${url}>)`);
    assert.equal(texts(tweetPanelComponents({ ...post, url: undefined }, '')), `**${escaped}**`);
  }
  assert.equal(tweetPanelComponents(base, 'x'.repeat(4000)), null);
});
