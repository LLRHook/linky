import assert from 'node:assert/strict';
import test from 'node:test';
import { blueskyPanelComponents } from '../src/services/BlueskyPanel';

const cases = [
  ['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['*x*', '\\*x\\*'],
  ['~~y~~', '\\~\\~y\\~\\~'], ['`z`', '\\`z\\`'], ['[q]', '\\[q\\]'], ['\\', '\\\\'],
] as const;

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}

test('BUG-1795648784: Bluesky handles are ordinary literal text beside fixed profile and post links', () => {
  for (const [handle, escaped] of [...cases, ['elric-mtl.bsky.social', 'elric\\-mtl.bsky.social']]) {
    const image = { type: 'photo' as const, url: 'https://cdn.bsky.app/photo', alt: '' };
    const part = { url: 'https://bsky.app/profile/person/post/123', author: { did: 'did:plc:test', handle, name: '' }, text: '', images: [image] };
    const output = texts(blueskyPanelComponents({ post: { ...part, quote: part }, media: [image], source: part.url }, ''));
    assert.equal(output, `**@${escaped}** [Profile](<https://bsky.app/profile/${handle}>)\n> Quoting **@${escaped}** [Post](<${part.url}>)`);
  }
});
