import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatArticlePreview } from '../src/services/ArticlePreview';
import { formatYouTubeCommunityPost } from '../src/services/YouTubeCommunity';

test('publisher names stay plain while descriptions escape Markdown', () => {
  const [card] = formatArticlePreview({ source: 'https://example.com/story', url: 'https://example.com/story',
    title: 'Story', publisher: ' Foo-Bar_\\*\u0000 ', description: 'Foo-Bar' });
  assert.equal(card.author?.name, 'Publisher: Foo-Bar_\\*');
  assert.equal(card.description, 'Foo\\-Bar');
});
test('community author names stay plain and bounded while descriptions escape Markdown', () => {
  for (const name of [' Foo-Bar_\\*\u0000 ', '😀'.repeat(201)]) {
    const [card] = formatYouTubeCommunityPost({ id: 'Ugkxvw3nKUJFYnzgAx5YBGKZ5wuaHdkelGlO',
      url: 'https://www.youtube.com/post/Ugkxvw3nKUJFYnzgAx5YBGKZ5wuaHdkelGlO',
      author: { name, url: 'https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ' }, text: 'Foo-Bar', images: [] });
    assert.ok(card.author!.name.length <= 200);
    assert.equal(Buffer.from(card.author!.name).toString('utf8'), card.author!.name);
    if (name.includes('Foo')) assert.equal(card.author?.name, 'Foo-Bar_\\*');
    assert.equal(card.description, 'Foo\\-Bar');
  }
});
