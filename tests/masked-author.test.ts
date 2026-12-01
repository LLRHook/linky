import assert from 'node:assert/strict';
import test from 'node:test';
import { articleVideoComponents } from '../src/services/ArticlePosts';

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}

const base = { source: 'https://publisher.com/post', embeds: [{ url: 'https://publisher.com/post', title: 'Title', author: { name: 'Author', url: 'https://publisher.com/author' }, footer: { text: 'Publisher' } }], files: [{ name: 'post.mp4', url: 'https://cdn.example/video', data: new Uint8Array([1]) }] };

const cases = [
  ['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['*x*', '\\*x\\*'],
  ['~~y~~', '\\~\\~y\\~\\~'], ['`z`', '\\`z\\`'], ['[q]', '\\[q\\]'], ['\\', '\\\\'],
] as const;

test('BUG-1795648788: video author names stay literal with a fixed Profile link', () => {
  for (const [name, escaped] of cases) {
    const card = { ...base.embeds[0], author: { name, url: 'https://publisher.com/author' } };
    const output = texts(articleVideoComponents([{ ...base, embeds: [card] }], ''));
    assert(output.startsWith(`-# ${escaped} [Profile](<https://publisher.com/author>)\n`), output);
    const plain = texts(articleVideoComponents([{ ...base, embeds: [{ ...card, author: { name } }] }], ''));
    assert(plain.startsWith(`-# ${escaped}\n`), plain);
    assert(!plain.includes('[Profile]'));
  }
});
