import assert from 'node:assert/strict';
import { test } from 'node:test';
import { articleVideoComponents } from '../src/services/ArticlePosts';
import { formatArticlePreview } from '../src/services/ArticlePreview';
import { blueskyPanelComponents } from '../src/services/BlueskyPanel';
import { blueskyText, parseBlueskyAuthor } from '../src/services/BlueskyPost';
import { instagramPanelComponents } from '../src/services/InstagramPresentation';
import { formatLinkedInPost } from '../src/services/LinkedIn';
import { escapeAuthorText, inlineLink } from '../src/services/MaskedLink';
import { formatTruthSocialPost } from '../src/services/TruthSocial';
import { tweetPanelComponents } from '../src/services/TweetPanel';
import { translateRepost } from '../src/services/TweetPresentation';
import { formatProse } from '../src/services/TweetTranslation';
import type { TweetTranslation } from '../src/services/TweetTranslation';
import { formatYouTubeCommunityPost } from '../src/services/YouTubeCommunity';

// Names, headings, labels and prose from providers stay literal text, whole and inert in every card and block.

function texts(value: unknown): string {
  if (Array.isArray(value)) return value.map(texts).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const c = value as { content?: string; components?: unknown };
  return c.content ?? texts(c.components);
}

const videoCard = { source: 'https://publisher.com/post', embeds: [{ url: 'https://publisher.com/post', title: 'Title', author: { name: 'Author', url: 'https://publisher.com/author' }, footer: { text: 'Publisher' } }], files: [{ name: 'post.mp4', url: 'https://cdn.example/video', data: new Uint8Array([1]) }] };

const cases = [
  ['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['*x*', '\\*x\\*'],
  ['~~y~~', '\\~\\~y\\~\\~'], ['`z`', '\\`z\\`'], ['[q]', '\\[q\\]'], ['\\', '\\\\'],
] as const;

test('BUG-1795648788: video author names stay literal with a fixed Profile link', () => {
  for (const [name, escaped] of cases) {
    const card = { ...videoCard.embeds[0], author: { name, url: 'https://publisher.com/author' } };
    const output = texts(articleVideoComponents([{ ...videoCard, embeds: [card] }], ''));
    assert(output.startsWith(`-# ${escaped} [Profile](<https://publisher.com/author>)\n`), output);
    const plain = texts(articleVideoComponents([{ ...videoCard, embeds: [{ ...card, author: { name } }] }], ''));
    assert(plain.startsWith(`-# ${escaped}\n`), plain);
    assert(!plain.includes('[Profile]'));
  }
});

test('BUG-1795648785: unsafe facet labels are literal text with fixed links; safe labels keep their flow', () => {
  const target = 'https://example.com/full?q=kept';
  const facet = (s: string) => [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(s) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: target }] }];
  for (const [raw, escaped] of cases) {
    assert.equal(blueskyText(raw, facet(raw)), `${escaped} [Link](<${target}>)`);
    assert.equal(blueskyText(`${raw} ${raw}`, facet(raw)), `${escaped} [Link](<${target}>) ${escaped}`, 'only the facet is linked');
  }
  for (const safe of ['example.com/docs', 'é 中文 123', "a.,:/?=&%+@#'!-b"]) {
    assert.equal(blueskyText(safe, facet(safe)), `[${safe}](<${target}>)`);
  }
  assert.equal(blueskyText('_abc_', []), '\\_abc\\_', 'no facet stays ordinary text');
});

test('long facet labels preserve safe shortened flow and retain unsafe literal fallback', () => {
  const target = 'https://example.com/full';
  for (const [raw, shown, safe] of [['a'.repeat(80), 'a'.repeat(59) + '…', true],
    ['_'.repeat(80), '\\_'.repeat(59) + '…', false]] as const) {
    const facet = [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(raw) },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: target }] }];
    assert.equal(blueskyText(raw, facet), safe ? `[${shown}](<${target}>)` : `${shown} [Link](<${target}>)`);
  }
});

const namedTweet: TweetTranslation = { text: 'Body', language: null, url: 'https://x.com/person/status/123',
  author: { name: 'Name', handle: 'person', url: 'https://x.com/person' }, photos: [], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }], hasMedia: true, hasVideo: false };

test('BUG-1796096548: author names are inert in main, quoted and fallback headings', async () => {
  for (const [name, escaped] of [['<:x _evil_ y_', '\\<:x \\_evil\\_ y\\_'],
    ['<a:x _evil_ y_', '\\<a:x \\_evil\\_ y\\_'],
    ['<@123> <@!123> <@&123> <t:123:f> @everyone @here', '\\<@\u200b123\\> \\<@\u200b!123\\> \\<@\u200b&123\\> \\<t:123:f\\> @\u200beveryone @\u200bhere']]) {
    const image = { type: 'photo' as const, url: 'https://cdn.bsky.app/photo', alt: '' };
    const part = { url: 'https://bsky.app/profile/person/post/123', author: { did: 'did:plc:test', handle: 'person', name }, text: '', images: [image] };
    const blue = texts(blueskyPanelComponents({ post: { ...part, quote: part }, media: [image], source: part.url }, ''));
    assert.equal(blue, `**${escaped}** @person [Profile](<https://bsky.app/profile/person>)\n> Quoting **${escaped}** @person [Post](<${part.url}>)`);
    const post = { ...namedTweet, author: { ...namedTweet.author, name } };
    assert.equal(texts(tweetPanelComponents({ ...post, quote: post }, '')),
      `**${escaped}** @person [Post](<${namedTweet.url}>)\nBody\n> Quoting **${escaped}** @person [Post](<${namedTweet.url}>)\n> Body`);
    assert.equal(texts(tweetPanelComponents({ ...post, url: undefined, author: { name, url: namedTweet.author.url } }, '')), `**${escaped}**\nBody`);
    const caption = await translateRepost(namedTweet.url! + ' https://example.com', ['x'], async () => ({ ...namedTweet, quote: post }), 2000);
    assert(caption?.content.includes(`**Quoted post by ${escaped}**\nBody`), caption?.content ?? 'missing caption');
  }
  assert.equal(tweetPanelComponents(namedTweet, 'x'.repeat(4000)), null);
});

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

test('BUG-1796096550: facet truncation counts code points at 59, 60 and 61', () => {
  for (const raw of ['a'.repeat(58) + '😀more', '😀'.repeat(59), '😀'.repeat(60), '😀'.repeat(61), 'a'.repeat(61)]) {
    const target = 'https://example.com/full?kept=1';
    const facets = [{ index: { byteStart: 0, byteEnd: Buffer.byteLength(raw) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: target }] }];
    const points = Array.from(raw);
    const label = points.length > 60 ? points.slice(0, 59).join('') + '…' : raw;
    const expected = raw.includes('😀') ? `${label} [Link](<${target}>)` : `[${label}](<${target}>)`;
    const output = blueskyText(raw, facets);
    assert.equal(output, expected);
    assert.equal(Array.from(output).some(point => point.length === 1 && /[\uD800-\uDFFF]/.test(point)), false);
    assert.equal(blueskyText(raw + ' ' + raw, facets), expected + ' ' + raw);
  }
});

test('BUG-1795648784: Bluesky handles are ordinary literal text beside fixed profile and post links', () => {
  for (const [handle, escaped] of [...cases, ['elric-mtl.bsky.social', 'elric\\-mtl.bsky.social']]) {
    const image = { type: 'photo' as const, url: 'https://cdn.bsky.app/photo', alt: '' };
    const part = { url: 'https://bsky.app/profile/person/post/123', author: { did: 'did:plc:test', handle, name: '' }, text: '', images: [image] };
    const output = texts(blueskyPanelComponents({ post: { ...part, quote: part }, media: [image], source: part.url }, ''));
    assert.equal(output, `**@${escaped}** [Profile](<https://bsky.app/profile/${handle}>)\n> Quoting **@${escaped}** [Post](<${part.url}>)`);
  }
});

test('BUG-1795648786: Instagram underscores render as literal username beside a fixed Profile link', () => {
  for (const [username, escaped] of [['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['plain', 'plain']]) {
    const media = [{ type: 'photo' as const, url: 'https://oginstagram.com/photo' }];
    const post = { username, shortcode: 'ABC', sourceUrl: 'https://www.instagram.com/p/ABC/', mediaTypes: ['GraphImage'] };
    assert.equal(texts(instagramPanelComponents({ post, media }, '')), `**@${escaped}** [Profile](<https://www.instagram.com/${username}/>)`);
    assert.equal(instagramPanelComponents({ post, media }, 'x'.repeat(4000)), null);
  }
});

test('BUG-1795648787: significant URL paths stay literal beside a fixed Link; safe paths remain masked', () => {
  for (const [path, escaped] of [['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['*x*', '\\*x\\*'], ['~~y~~', '\\~\\~y\\~\\~'], ['[q]', '\\[q\\]']]) {
    const target = `https://example.com/${path}?keep=1`;
    const expected = `example.com/${escaped} [Link](<${target}>)`;
    assert.equal(formatProse(target), expected);
    assert.equal(formatProse(`${target} ${target}`), `${expected} ${expected}`, 'repeat links keep both targets');
  }
  assert.equal(formatProse('https://example.com/docs?q=1'), '[example.com/docs](<https://example.com/docs?q=1>)');
  assert.equal(formatProse('plain _abc_'), 'plain \\_abc\\_');
});

test('long prose URL labels preserve safe shortened flow and retain unsafe literal fallback', () => {
  for (const safe of [true, false]) {
    const target = `https://example.com/${(safe ? 'a' : '_').repeat(80)}?full=kept`;
    const shown = 'example.com/' + (safe ? 'a' : '\\_').repeat(47) + '…';
    assert.equal(formatProse(target), safe ? `[${shown}](<${target}>)` : `${shown} [Link](<${target}>)`);
  }
});

test('BUG-1795648789: already escaped video titles stay literal beside a fixed Post link', () => {
  for (const [, escaped] of [...cases, ['plain', 'plain']]) {
    const output = texts(articleVideoComponents([{ ...videoCard, embeds: [{ ...videoCard.embeds[0], title: escaped }] }], ''));
    assert(output.includes(`### ${escaped} [Post](<https://publisher.com/post>)`), output);
  }
});

test('BUG-1796094962: X handles and absent-handle names stay literal beside unchanged Post targets', () => {
  const url = 'https://x.com/a_b/status/123';
  const base: TweetTranslation = { text: '', language: null, url, author: { name: 'Name', url: 'https://x.com/a_b' },
    photos: [], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }], hasMedia: true, hasVideo: false };
  for (const [handle, escaped] of [['a_b', 'a\\_b'], ['_abc_', '\\_abc\\_'], ['plain', 'plain']]) {
    const post = { ...base, author: { ...base.author, handle } };
    assert.equal(texts(tweetPanelComponents({ ...post, quote: post }, '')),
      `**Name** @${escaped} [Post](<${url}>)\n> Quoting **Name** @${escaped} [Post](<${url}>)`);
    assert.equal(texts(tweetPanelComponents({ ...post, url: undefined }, '')), `**Name** @${escaped}`);
  }
  for (const [name, escaped] of [['a_b', 'a\\_b'], ['*x*', '\\*x\\*'], ['[q]', '\\[q\\]'], ['\\', '\\\\']]) {
    const post = { ...base, author: { ...base.author, name } };
    assert.equal(texts(tweetPanelComponents(post, '')), `**${escaped}** [Post](<${url}>)`);
    assert.equal(texts(tweetPanelComponents({ ...post, url: undefined }, '')), `**${escaped}**`);
  }
  assert.equal(tweetPanelComponents(base, 'x'.repeat(4000)), null);
});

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
    const heading = JSON.parse(rendered)[0].components[0].content as string;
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
