import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createArticleLookup } from '../src/services/ArticlePreview';
import { formatLinkedInPost, parseLinkedInPost } from '../src/services/LinkedIn';
import { parseLinkedInComments } from '../src/services/LinkedInComments';
import golden from './fixtures/linkedin-comments-golden.json';

const url = golden.ld['@id'], id = '7500000000000000000', other = url.replace(id, '7500000000000000001');
const person = (name: string) => ({ '@type': 'Person', name });
const liked = (count: unknown) => ({ interactionType: 'https://schema.org/LikeAction', userInteractionCount: count });
const comment = (extra = {}) => ({ '@type': 'Comment', author: person('Sample Member'), text: 'Synthetic comment',
  datePublished: '2026-11-01T12:00:00Z', interactionStatistic: liked(2), ...extra });
const ld = (comments: unknown[] = [comment()], address = url) => ({ ...golden.ld, '@id': address, comment: comments });
const html = (value: unknown = ld()) => `<html><head><meta property="og:url" content="${url}"><script type="application/ld+json">${JSON.stringify(value)}</script></head><body></body></html>`;
const page = (value?: unknown) => new Response(html(value), { headers: { 'content-type': 'text/html' } });

test('the most liked LinkedIn comment is picked and page order decides a tie', () => {
  assert.deepEqual(parseLinkedInComments([ld([comment({ text: 'first' }), comment({ text: 'second' }),
    comment({ text: 'third', author: person('Third Member'), interactionStatistic: [{}, liked(9)] }), comment({ text: 'fourth', interactionStatistic: liked(9) })])], url),
  { name: 'Third Member', text: 'third', likes: 9 });
  assert.equal(parseLinkedInComments([ld([comment({ text: 'first' }), comment({ text: 'second' })])], url)!.text, 'first');
});

test('unusable LinkedIn comments are skipped', () => {
  for (const bad of [{ author: person('') }, { author: person('a'.repeat(301)) }, { author: { '@type': 'Organization', name: 'Org' } }, { author: undefined },
    { '@type': 'Person' }, { text: ' ' }, { text: 'a'.repeat(3001) }, { interactionStatistic: {} }, { interactionStatistic: liked(-1) }, { interactionStatistic: liked('99') },
    { interactionStatistic: { interactionType: { toString: null, valueOf: null }, userInteractionCount: 1 } }]) {
    const entry = comment({ interactionStatistic: liked(99), ...bad });
    assert.equal(parseLinkedInComments([ld([entry, comment({ text: 'usable' })])], url)?.text, 'usable', JSON.stringify(bad));
    assert.equal(parseLinkedInComments([ld([entry])], url), null);
  }
  assert.equal(parseLinkedInComments([ld([])], url), null);
  assert.equal(parseLinkedInComments([{ ...golden.ld, comment: undefined }], url), null);
});

test('only the comments of the requested LinkedIn post count, and video posts name their writers as creators', () => {
  assert.equal(parseLinkedInComments([ld([comment({ text: 'wrong post' })], other), ld()], url)!.text, 'Synthetic comment');
  assert.equal(parseLinkedInComments([ld([comment()], other)], url), null);
  const video = { ...ld([comment({ text: 'no creator' }), comment({ text: 'video comment', creator: person('Video Member') })]), '@type': 'VideoObject',
    creator: { name: 'Synthetic Publisher' }, description: 'Synthetic video', contentUrl: 'https://dms.licdn.com/playlist/vid/sample?e=2147483647&v=beta&t=abcdefgh' };
  assert.deepEqual(parseLinkedInComments([video], url), { name: 'Video Member', text: 'video comment', likes: 2 });
});

test('the comment comes with the post page in one request and never changes the card', async () => {
  for (const [value, expected] of [[ld(), 'Synthetic comment'], [ld([]), undefined],
    [ld([comment({ interactionStatistic: { interactionType: { toString: null, valueOf: null } } })]), undefined]] as const) {
    let calls = 0;
    const lookup = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: async () => { calls++; return page(value); } });
    const card = await lookup(url);
    assert.deepEqual(formatLinkedInPost(card!.linkedIn!), golden.card); assert.equal(card!.topComment?.text, expected);
    await lookup(url); assert.equal(calls, 1, 'the cached page carries its comment');
  }
  assert.deepEqual(formatLinkedInPost(parseLinkedInPost([ld()], url)!), golden.card);
});
