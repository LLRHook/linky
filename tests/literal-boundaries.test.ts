import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatArticlePreview } from '../src/services/ArticlePreview';
import { formatYouTubeCommunityPost } from '../src/services/YouTubeCommunity';
import { formatLinkedInPost } from '../src/services/LinkedIn';
import { formatTruthSocialPost } from '../src/services/TruthSocial';
import { articleVideoComponents } from '../src/services/ArticlePosts';

const article = (text: string) => formatArticlePreview({ source: 'https://example.com/a', url: 'https://example.com/a', title: text, publisher: 'Publisher' })[0].title!;
const community = (text: string) => formatYouTubeCommunityPost({ id: 'Ugkxvw3nKUJFYnzgAx5YBGKZ5wuaHdkelGlO',
  url: 'https://www.youtube.com/post/Ugkxvw3nKUJFYnzgAx5YBGKZ5wuaHdkelGlO', author: { name: 'Author',
    url: 'https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ' }, text, images: [] })[0].description!;
const linkedin = (text: string) => formatLinkedInPost({ url: 'https://www.linkedin.com/posts/test-post-activity-1234567890123456789-abcd',
  author: { name: 'Author' }, text, imageCount: 0 })[0].description!;
const truth = (text: string) => formatTruthSocialPost({ url: 'https://truthsocial.com/@test/123456789', author: { name: 'Author', handle: 'test' },
  text, video: false, mediaCount: 0, via: 'page' })[0].description!;
const video = (text: string) => JSON.stringify(articleVideoComponents([{ source: 'https://example.com/a',
  embeds: [{ url: 'https://example.com/a', title: 'Title', author: { name: text }, footer: { text: 'Footer' } }],
  files: [{ name: 'linkedin-1234567890123456789.mp4', url: 'https://dms.licdn.com/video.mp4', data: Buffer.from('video') }] }], ''));

for (const [label, render, limit, reserve] of [
  ['article', article, 256, 1], ['community', community, 3500, 2], ['linkedin', linkedin, 3000, 1],
  ['truth', truth, 2800, 1], ['video author', video, 200, 1],
] as const) {
  test(`${label} preserves complete escapes and code points at truncation boundaries`, () => {
    for (const offset of [0, 1, 2]) {
      const prefix = 'a'.repeat(limit - reserve - 2 - offset);
      const output = render(prefix + '\\' + 'z'.repeat(30));
      const expected = prefix + '\\\\';
      assert.ok(output.includes(label === 'video author' ? JSON.stringify(expected).slice(1, -1) : expected), label);
      if (label !== 'video author') {
        assert.ok(output.length <= limit);
        assert.ok(!/(?<!\\)(?:\\\\)*\\…$/.test(output));
        const emoji = render('a'.repeat(limit - reserve - 1) + '😀tail');
        assert.equal(Buffer.from(emoji).toString('utf8'), emoji);
      }
    }
    const short = render('a\\*');
    assert.ok(short.includes(label === 'video author' ? JSON.stringify('a\\\\\\*').slice(1, -1) : 'a\\\\\\*'));
  });
}
