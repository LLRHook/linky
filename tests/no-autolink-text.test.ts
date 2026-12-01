import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeAuthorText, inlineLink } from '../src/services/MaskedLink';
import { blueskyText } from '../src/services/BlueskyPost';
import { tweetPanelComponents } from '../src/services/TweetPanel';
import { articleVideoComponents } from '../src/services/ArticlePosts';
import { blueskyPanelComponents } from '../src/services/BlueskyPanel';

test('unsafe URL labels are literal code spans beside the unchanged masked Link', () => {
  for (const label of ['https://example.com/a_b', 'https://example.com/a\\_b', 'https://example.com/a`https://other.example/b', 'www.example.com/a_b']) {
    const result = inlineLink(label, 'https://example.org/');
    assert.ok(result.endsWith(' [Link](<https://example.org/>)'));
    for (const url of label.match(/(?:https?:\/\/|www\.)[^\s`]+/g) ?? []) assert.ok(result.includes('`' + url + '`'));
    if (label.includes('`')) assert.ok(result.includes('\\`'));
    const facet = [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(label) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.org/' }] }];
    assert.equal(blueskyText(label, facet), result);
  }
});
test('URL author names cannot autolink, including X without a handle', () => {
  const name = 'https://example.com/a_b';
  assert.equal(escapeAuthorText(name), '`' + name + '`');
  const panel = tweetPanelComponents({ text: '', language: 'English', author: { name, url: 'https://x.com/test' },
    photos: ['https://pbs.twimg.com/media/test.jpg'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/test.jpg' }],
    hasMedia: true, hasVideo: false }, '');
  assert.ok(JSON.stringify(panel).includes('**`' + name + '`**'));
  const post = { url: 'https://bsky.app/profile/test.bsky.social/post/abc', author: {
    did: 'did:plc:abcdefghijklmnopqrstuvwx', handle: 'test.bsky.social', name }, text: '',
    images: [{ type: 'photo' as const, url: 'https://cdn.bsky.app/img/feed_fullsize/plain/image', alt: '' }] };
  assert.ok(JSON.stringify(blueskyPanelComponents({ post, media: post.images, source: post.url }, '')).includes('**`' + name + '`**'));
  for (const author of [name, name + 'x'.repeat(250), name + '`' + name]) {
    const rendered = JSON.stringify(articleVideoComponents([{ source: 'https://example.com/a',
      embeds: [{ url: 'https://example.com/a', title: 'Title', author: { name: author }, footer: { text: 'Footer' } }],
      files: [{ name: 'linkedin-1234567890123456789.mp4', url: 'https://dms.licdn.com/video.mp4', data: Buffer.from('video') }] }], ''));
    assert.ok(rendered.includes('`https://example.com/a_b'));
    const heading = JSON.parse(rendered)[1].components[0].content as string;
    assert.ok(heading.split('\n')[0].length <= 203);
    assert.ok(!heading.includes('\\_'));
    // Truncation must close every code span: an open span would let the URL autolink again.
    assert.equal((heading.split('\n')[0].replace(/\\`/g, '').match(/`/g) ?? []).length % 2, 0);
  }
});
test('scheme-bearing labels stay literal while scheme-less labels stay masked', () => {
  // Live Discord, 2026-12-01: [https://example.com/ab](<…>) rendered as raw Markdown; www./bare-host labels rendered masked.
  for (const label of ['https://other.example/ab', 'HTTP://other.example/ab', 'ftp://other.example/ab', 'see https://other.example/ab']) {
    const result = inlineLink(label, 'https://target.example/');
    assert.ok(!result.startsWith('['), label);
    assert.ok(result.endsWith(' [Link](<https://target.example/>)'), label);
    assert.ok(/`(?:https?|ftp):\/\/other\.example\/ab`/i.test(result), label);
    const facet = [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(label) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://target.example/' }] }];
    assert.equal(blueskyText(label, facet), result);
  }
  for (const label of ['www.example.com/ab', 'example.com/ab', 'bsky.app/settings/bet…', 'https', 'Read: the report']) {
    assert.equal(inlineLink(label, 'https://target.example/'), `[${label}](<https://target.example/>)`);
  }
});
test('a backtick right after the scheme still closes the code span', () => {
  // Live Discord, 2026-12-01: an unspanned https://\`@evil.example/path autolinked to evil.example.
  const label = 'https://`@evil.example/path';
  assert.equal(inlineLink(label, 'https://example.org/'), '`https://`\\`@evil.example/path [Link](<https://example.org/>)');
  assert.equal(escapeAuthorText(label), '`https://`\\`@​evil.example/path');
  assert.equal(escapeAuthorText('www.`x'), '`www.`\\`x');
});
