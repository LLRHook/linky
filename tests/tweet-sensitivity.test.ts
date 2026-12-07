import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchTweetStatus, createTweetLookup, type TweetTranslation } from '../src/services/TweetTranslation';
import { prepareTweetDelivery, withTweetSensitivity } from '../src/services/TweetSensitivity';
import { translationEmbeds, translateRepost } from '../src/services/TweetPresentation';
import { tweetPanelComponents, tweetPanelMedia } from '../src/services/TweetPanel';
import { inspectPreviews, nextProviderContent, verifyPublishedPreviews, waitForPreviews,
  type ExpectedPreview } from '../src/services/PreviewRecovery';

const source = 'https://x.com/public/status/20';
const raw = { id: '20', type: 'status', text: 'Synthetic caption https://untrusted.example/private', lang: 'en',
  author: { name: 'Public', url: 'https://x.com/public' },
  media: { all: [{ type: 'photo', url: 'https://untrusted.example/photo.jpg' }] } };
const fetchStatus = (status: unknown) => fetchTweetStatus('20', { translate: false }, async (url, options) => {
  assert.equal(url, 'https://api.fxtwitter.com/2/status/20');
  assert.equal(options?.credentials, 'omit');
  assert.equal(options?.redirect, 'error');
  return new Response(JSON.stringify({ code: 200, status }));
});

test('X status labels distinguish true, false and unknown independently of renderability', async () => {
  for (const possibly_sensitive of [true, false, undefined, null, 'true', 0]) {
    for (const unsupported of [false, true]) {
      const status = await fetchStatus({ ...raw, possibly_sensitive, ...(unsupported ? { poll: {} } : {}) });
      assert.equal(status.sensitivity, possibly_sensitive === true ? 'sensitive' : possibly_sensitive === false ? 'clear' : 'unknown');
      if (possibly_sensitive === true) {
        assert.equal(status.post, null);
        assert.equal(status.translation, null);
        assert(!JSON.stringify(status).includes('untrusted.example'));
      } else if (!unsupported) assert.equal(status.post?.text.includes('Synthetic caption'), true);
    }
  }
  assert.equal((await fetchStatus(null)).sensitivity, 'unknown');
});

test('a sensitive quote wins over a clear outer status even when its shape is unsupported', async () => {
  for (const quote of [{ possibly_sensitive: true }, { ...raw, possibly_sensitive: true },
    { ...raw, possibly_sensitive: false, quote: { possibly_sensitive: true } }]) {
    const status = await fetchStatus({ ...raw, possibly_sensitive: false, quote });
    assert.deepEqual(status, { post: null, translation: null, sensitivity: 'sensitive' });
  }
  assert.equal((await fetchStatus({ ...raw, possibly_sensitive: false, quote: { ...raw } })).sensitivity, 'unknown');
  assert.equal((await fetchStatus({ ...raw, possibly_sensitive: false, quote: { ...raw, possibly_sensitive: false } })).sensitivity, 'clear');
  const partiallyLabelled = await prepareTweetDelivery(source, {
    lookupTweetStatus: () => fetchStatus({ ...raw, quote: { ...raw, possibly_sensitive: false } }),
  }, false);
  assert.equal(partiallyLabelled.sensitivity.get('20'), 'unknown', 'a clear quote cannot certify an unlabelled outer post');
});

test('cached sensitive decisions retain their label without cached captions or media', async () => {
  let requests = 0;
  const lookup = createTweetLookup(async () => {
    requests++;
    return new Response(JSON.stringify({ code: 200, status: { ...raw, possibly_sensitive: true } }));
  });
  const first = await lookup('20', { translate: false });
  first.sensitivity = 'clear';
  assert.deepEqual(await lookup('20', { translate: false }), { post: null, translation: null, sensitivity: 'sensitive' });
  assert.equal(requests, 1);
});

const tweet: TweetTranslation = { text: 'Synthetic caption', language: 'English', url: source,
  author: { name: 'Public', url: 'https://x.com/public' }, photos: ['https://pbs.twimg.com/a.jpg'],
  media: [{ type: 'photo', url: 'https://pbs.twimg.com/a.jpg' }], hasMedia: true, hasVideo: false };

test('a positive alternate label wins and the delivery snapshot cannot be overwritten by later lookups', async () => {
  let posts = 0, translations = 0;
  const prepared = await prepareTweetDelivery(source, {
    lookupTweet: async () => { posts++; return { ...tweet, sensitivity: 'clear' }; },
    translateTweet: async () => { translations++; return { ...tweet, quote: { ...tweet, sensitivity: 'sensitive' } }; },
  }, true);
  assert.equal(prepared.blocked, true);
  assert.equal(prepared.sensitivity.get('20'), 'sensitive');
  assert.equal(await prepared.lookupTweet!('20'), null);
  assert.equal(await prepared.translateTweet!('20'), null);
  assert.deepEqual([posts, translations], [1, 1]);
});

test('extending a delivery checks only new IDs and retains prior posts, translations and sticky sensitive labels', async () => {
  for (const sensitivity of ['sensitive', 'clear', 'unknown'] as const) {
    const original = await prepareTweetDelivery(source, {
      lookupTweetStatus: async () => ({ post: { ...tweet, sensitivity }, translation: { ...tweet, text: 'English translation', sensitivity }, sensitivity }),
    }, true);
    const checked: string[] = [];
    const extended = await prepareTweetDelivery('https://x.com/alias/status/20 https://x.com/public/status/21', {
      lookupTweetStatus: async id => {
        checked.push(id);
        return { post: { ...tweet, text: 'New post', sensitivity: 'clear' }, translation: null, sensitivity: 'clear' };
      },
    }, true, original);
    assert.deepEqual(checked, ['21'], 'never reread a checked ID with a potentially conflicting label');
    assert.equal(extended.sensitivity.get('20'), sensitivity);
    assert.equal(extended.sensitivity.get('21'), 'clear');
    assert.equal(original.sensitivity.size, 1, 'extending must not mutate the earlier snapshot');
    assert.deepEqual(extended.sourceUrls, [source, 'https://x.com/alias/status/20', 'https://x.com/public/status/21']);
    assert.equal(extended.blocked, sensitivity === 'sensitive');
    assert.equal((await extended.lookupTweet!('20'))?.text ?? null, sensitivity === 'sensitive' ? null : tweet.text);
    assert.equal((await extended.translateTweet!('20'))?.text ?? null, sensitivity === 'sensitive' ? null : 'English translation');
    assert.equal((await extended.lookupTweet!('21'))?.text ?? null, sensitivity === 'sensitive' ? null : 'New post');
  }
});

test('hidden X URLs never trigger a label lookup and unknown remains explicit in fallback expectations', async () => {
  const hidden = `||${source}|| <${source}> \`${source}\` https://x.com.evil.test/public/status/20`;
  const prepared = await prepareTweetDelivery(hidden, { lookupTweetStatus: async () => assert.fail('hidden or untrusted lookup') }, true);
  assert.equal(prepared.blocked, false);
  assert.equal(prepared.sensitivity.size, 0);
  assert.deepEqual(withTweetSensitivity([{ source, url: source.replace('x.com', 'fixupx.com'), platform: 'x', providerId: 'fxembed' }], prepared.sensitivity)
    .map(item => item.sensitivity), ['unknown']);
});

test('sensitive hand-built posts cannot create panels, translated cards, captions or attachments', async () => {
  for (const sensitive of [{ ...tweet, sensitivity: 'sensitive' as const }, { ...tweet, quote: { ...tweet, sensitivity: 'sensitive' as const } }]) {
    assert.equal(tweetPanelMedia(sensitive), null);
    assert.equal(tweetPanelComponents(sensitive, ''), null);
    assert.equal(translationEmbeds(sensitive, source), undefined);
    assert.equal(await translateRepost(source, ['x'], async () => sensitive, 1800), null);
  }
});

test('recovery refuses sensitive confirmations and alternates without new fetches', async () => {
  const expected: ExpectedPreview = { source, url: source.replace('x.com', 'fixupx.com'), platform: 'x', providerId: 'fxembed', sensitivity: 'sensitive' };
  const embeds = [{ url: expected.url, title: 'Alternate says clear', description: 'Synthetic caption', image: { url: 'https://untrusted.example/a.jpg' } }];
  assert.equal(inspectPreviews(embeds, [expected]).ok, false);
  const message = { embeds: embeds.map(embed => ({ toJSON: () => embed })), fetch: async () => assert.fail('must not fetch Discord or media') };
  assert.equal((await verifyPublishedPreviews(message, [expected], { contentVerified: true,
    verifyNative: async () => assert.fail('no native confirmation') })).ok, false);
  assert.equal((await waitForPreviews(message, [expected])).ok, false);
  const conflicting = { ...expected, sensitivity: 'clear' as const };
  const attempted = new Set<string>();
  const blocked = nextProviderContent(expected.url, [expected, conflicting], attempted, () => assert.fail('no alternate selection'));
  assert.equal(blocked, `<${source}>`);
  assert.equal(nextProviderContent(blocked, [expected], attempted), blocked);
  assert.equal(attempted.size, 0);
});
