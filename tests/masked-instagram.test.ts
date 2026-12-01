import assert from 'node:assert/strict';
import test from 'node:test';
import { instagramPanelComponents } from '../src/services/InstagramPresentation';

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}

test('BUG-1795648786: Instagram underscores render as literal username beside a fixed Profile link', () => {
  for (const [username, escaped] of [['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['plain', 'plain']]) {
    const media = [{ type: 'photo' as const, url: 'https://oginstagram.com/photo' }];
    const post = { username, shortcode: 'ABC', sourceUrl: 'https://www.instagram.com/p/ABC/', mediaTypes: ['GraphImage'] };
    assert.equal(texts(instagramPanelComponents({ post, media }, '')), `**@${escaped}** [Profile](<https://www.instagram.com/${username}/>)`);
    assert.equal(instagramPanelComponents({ post, media }, 'x'.repeat(4000)), null);
  }
});
