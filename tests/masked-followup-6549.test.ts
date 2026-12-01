import assert from 'node:assert/strict';
import test from 'node:test';
import { articleVideoComponents } from '../src/services/ArticlePosts';

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}
test('BUG-1796096549: video heading collapses title whitespace and preserves description', () => {
  for (const title of ['First\nsecond', ' First\r\n\tsecond  ', 'First\u2028second']) {
    const post = { source: 'https://publisher.com/post', embeds: [{ url: 'https://publisher.com/post', title,
      description: 'Body\nkeeps\nlines', footer: { text: 'Publisher' } }],
      files: [{ name: 'post.mp4', url: 'https://cdn.example/video', data: new Uint8Array([1]) }] };
    const output = texts(articleVideoComponents([post], ''));
    assert(output.startsWith('### First second [Post](<https://publisher.com/post>)\nBody\nkeeps\nlines'), output);
    assert.equal(articleVideoComponents([post], 'x'.repeat(4000)), null);
  }
});
