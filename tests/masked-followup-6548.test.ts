import assert from 'node:assert/strict';
import test from 'node:test';
import { blueskyPanelComponents } from '../src/services/BlueskyPanel';
import { tweetPanelComponents } from '../src/services/TweetPanel';
import { translateRepost } from '../src/services/TweetPresentation';
import type { TweetTranslation } from '../src/services/TweetTranslation';

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}
const tweet: TweetTranslation = { text: 'Body', language: null, url: 'https://x.com/person/status/123',
  author: { name: 'Name', handle: 'person', url: 'https://x.com/person' }, photos: [], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }], hasMedia: true, hasVideo: false };

test('BUG-1796096548: author names are inert in main, quoted and fallback headings', async () => {
  for (const [name, escaped] of [['<:x _evil_ y_', '\\<:x \\_evil\\_ y\\_'],
    ['<a:x _evil_ y_', '\\<a:x \\_evil\\_ y\\_'],
    ['<@123> <@!123> <@&123> <t:123:f> @everyone @here', '\\<@\u200b123\\> \\<@\u200b!123\\> \\<@\u200b&123\\> \\<t:123:f\\> @\u200beveryone @\u200bhere']]) {
    const image = { type: 'photo' as const, url: 'https://cdn.bsky.app/photo', alt: '' };
    const part = { url: 'https://bsky.app/profile/person/post/123', author: { did: 'did:plc:test', handle: 'person', name }, text: '', images: [image] };
    const blue = texts(blueskyPanelComponents({ post: { ...part, quote: part }, media: [image], source: part.url }, ''));
    assert.equal(blue, `**${escaped}** @person [Profile](<https://bsky.app/profile/person>)\n> Quoting **${escaped}** @person [Post](<${part.url}>)`);
    const post = { ...tweet, author: { ...tweet.author, name } };
    assert.equal(texts(tweetPanelComponents({ ...post, quote: post }, '')),
      `**${escaped}** @person [Post](<${tweet.url}>)\nBody\n> Quoting **${escaped}** @person [Post](<${tweet.url}>)\n> Body`);
    assert.equal(texts(tweetPanelComponents({ ...post, url: undefined, author: { name, url: tweet.author.url } }, '')), `**${escaped}**\nBody`);
    const caption = await translateRepost(tweet.url! + ' https://example.com', ['x'], async () => ({ ...tweet, quote: post }), 2000);
    assert(caption?.content.includes(`**Quoted post by ${escaped}**\nBody`), caption?.content ?? 'missing caption');
  }
  assert.equal(tweetPanelComponents(tweet, 'x'.repeat(4000)), null);
});
