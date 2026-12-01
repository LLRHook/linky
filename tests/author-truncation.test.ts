import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlueskyAuthor } from '../src/services/BlueskyPost';
import { tweetPanelComponents } from '../src/services/TweetPanel';

for (const prefix of [98, 99, 100]) {
  const input = 'a'.repeat(prefix) + '😀tail';
  const expected = Array.from(input).slice(0, 100).join('');
  test(`Bluesky author truncates code points at boundary ${prefix}`, () => {
    const author = parseBlueskyAuthor({ did: 'did:plc:abcdefghijklmnopqrstuvwx', handle: 'test.bsky.social', displayName: input });
    assert.equal(author?.name, expected);
    assert.equal(Buffer.from(author!.name).toString('utf8'), author!.name);
  });
  test(`X panel author truncates code points at boundary ${prefix}`, () => {
    const panel = tweetPanelComponents({ text: '', language: 'English', author: { name: input, url: 'https://x.com/test' },
      photos: ['https://pbs.twimg.com/media/test.jpg'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/test.jpg' }],
      hasMedia: true, hasVideo: false }, '');
    const rendered = JSON.stringify(panel);
    assert.ok(rendered.includes(`**${expected}**`));
    assert.ok(!/\\ud[89ab][0-9a-f]{2}/i.test(rendered));
  });
}
