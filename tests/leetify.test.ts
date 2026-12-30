import assert from 'node:assert/strict';
import type { RequestOptions } from 'node:https';
import test from 'node:test';
import { prepareArticlePosts } from '../src/services/ArticlePosts';
import { createArticleLookup, formatArticlePreview, type ArticleLookupOptions } from '../src/services/ArticlePreview';
import { formatLeetifyMatch, parseLeetifyMatch, parseLeetifyUrl } from '../src/services/Leetify';
import { expectedPreviews, inspectPreviews } from '../src/services/PreviewRecovery';

const id = '0a1b2c3d-1111-4222-8333-444455556666', user = '9f8e7d6c-1111-4222-8333-444455556666', key = 'synthetic-leetify-key';
const url = `https://leetify.com/public/match-details/${id}/overview`;
const link = parseLeetifyUrl(url)!;
const player = (team: number, name: string, overrides: Record<string, unknown> = {}) => ({ initial_team_number: team, name,
  total_kills: 19, total_deaths: 7, total_assists: 4, dpr: 78.87, leetify_rating: 0.0591, rounds_won: team === 2 ? 13 : 10, ...overrides });
/** The documented response shape, with invented players. */
const match = (overrides: Record<string, unknown> = {}) => ({ id, finished_at: '2026-12-20T05:32:10.000Z', data_source: 'matchmaking',
  map_name: 'de_cache', has_banned_player: false, team_scores: [{ team_number: 3, score: 10 }, { team_number: 2, score: 13 }],
  stats: [player(3, 'Delta', { leetify_rating: -0.1196, total_kills: 5, dpr: 104.5 }), player(2, 'Alpha', { leetify_rating: -0.0062 }),
    player(2, 'Bravo'), player(3, 'Charlie', { leetify_rating: 0 })], ...overrides });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function fixture(respond: () => Response = () => json(match()), extra: ArticleLookupOptions = { leetifyKey: () => key }) {
  const calls: RequestOptions[] = [];
  const lookup = createArticleLookup({ resolve4: async () => ['1.1.1.1'], ...extra, connect: async settings => { calls.push(settings); return respond(); } });
  return { lookup, calls };
}

test('Leetify links accept public and signed-in match pages on any tab and feed posts, and reject everything else', () => {
  for (const raw of [url, `https://leetify.com/public/match-details/${id}`, `https://leetify.com/app/match-details/${id}/rating-breakdown`,
    `https://www.leetify.com/app/match-details/${id.toUpperCase()}/?utm=1#top`,
    `https://leetify.com/home/feed/cs/${id}/${user}`, `https://www.leetify.com/home/feed/cs/${id.toUpperCase()}/${user}/?utm=1#top`]) assert.deepEqual(parseLeetifyUrl(raw), { id, url }, raw);
  for (const raw of [url.replace('https:', 'http:'), url.replace('leetify.com', 'leetify.com.evil.com'), url.replace('leetify.com', 'evil-leetify.com'),
    url.replace('leetify.com', 'u@leetify.com'), url.replace('leetify.com', 'leetify.com:443'), url.replace(id, '../x'), url.replace(id, id.slice(1)),
    `${url}/extra`, `https://leetify.com/home/feed/cs/${id}`, `https://leetify.com/home/feed/cs/${id}/overview`,
    `https://leetify.com/home/feed/cs/${id}/${user}/extra`, `https://leetify.com/home/feed/other/${id}/${user}`, `https://leetify.com/public/feed/cs/${id}/${user}`,
    'https://leetify.com/home/feed', 'https://leetify.com/app/profile/76561190000000000', 'https://leetify.com/']) assert.equal(parseLeetifyUrl(raw), null, raw);
});

test('a match becomes one scoreboard card that delivery can confirm, and only the key and match ID are sent', async () => {
  const shared = `https://leetify.com/app/match-details/${id}/rating-breakdown`, f = fixture();
  const posts = await prepareArticlePosts([shared], f.lookup);
  const [card] = posts![0].embeds;
  assert.deepEqual(card, { title: 'Cache · 13–10 · Premier', url, color: 0xf84982, author: { name: 'Leetify', url: 'https://leetify.com/' },
    description: ['**Won 13**', '```',
      ' K  D  A ADR Rating Player',
      '19  7  4  79  +5.91 Bravo',
      '19  7  4  79  -0.62 Alpha', '```', '**Lost 10**', '```',
      ' K  D  A ADR Rating Player',
      '19  7  4  79  +0.00 Charlie',
      ' 5  7  4 105 -11.96 Delta', '```', `Rating is Leetify Rating · **[View on Leetify](${url})**`].join('\n'),
    footer: { text: 'Data Provided by Leetify' }, timestamp: '2026-12-20T05:32:10.000Z' });
  const expected = expectedPreviews(shared, `<${shared}>`, [], posts!);
  assert.equal(inspectPreviews([card], expected).ok, true);
  assert.equal(inspectPreviews([{ ...card, description: 'Leetify' }], expected).ok, false);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].hostname, 'api-public.cs-prod.leetify.com');
  assert.equal(f.calls[0].path, `/v2/matches/${id}`);
  const headers = f.calls[0].headers as Record<string, string>;
  assert.equal(headers.authorization, `Bearer ${key}`);
  assert.equal(headers.cookie, undefined);
  await f.lookup(shared);
  assert.equal(f.calls.length, 1, 'the scoreboard is cached');
});

test('a feed post becomes the card of its match, and the user ID is not sent', async () => {
  const shared = `https://leetify.com/home/feed/cs/${id}/${user}`, f = fixture();
  const posts = await prepareArticlePosts([shared], f.lookup);
  const [card] = posts![0].embeds;
  assert.equal(card.url, url);
  assert.equal(card.title, 'Cache · 13–10 · Premier');
  assert.equal(inspectPreviews([card], expectedPreviews(shared, `<${shared}>`, [], posts!)).ok, true);
  assert.deepEqual(f.calls.map(call => call.path), [`/v2/matches/${id}`]);
  assert.doesNotMatch(JSON.stringify([f.calls, posts![0].embeds]), new RegExp(user));
});

test('without a key a match link makes no request, and the key is never sent to another site', async () => {
  const none = fixture(undefined, {});
  assert.equal(await none.lookup(url), null);
  assert.equal(none.calls.length, 0);
  const other = fixture(() => new Response('<head></head>', { headers: { 'content-type': 'text/html' } }));
  await other.lookup('https://leetify.com/blog/post');
  await other.lookup('https://news.example.org/story');
  assert.equal(other.calls.length, 2);
  assert.ok(other.calls.every(call => !('authorization' in (call.headers as object))));
});

test('refused, unfinished and unexpected responses keep the source without a page fallback', async () => {
  const responses = [() => json({ error: 'A valid API key is required' }, 401), () => json({ error: 'Not found' }, 404), () => json({}, 429),
    () => json({ error: 'bot_check_required', challenge_url: '/challenge' }), () => new Response('{', { headers: { 'content-type': 'application/json' } }),
    () => new Response(null, { status: 302, headers: { location: 'https://evil.com/' } })];
  for (const respond of responses) {
    const f = fixture(respond);
    assert.equal(await prepareArticlePosts([url], f.lookup), null);
    assert.equal(f.calls.length, 1);
  }
  for (const overrides of [{ id: id.replace('0', '1') }, { map_name: '' }, { map_name: '[x](https://evil.com)' }, { team_scores: null }, { stats: [] },
    { team_scores: [{ team_number: 2, score: 13 }, { team_number: 2, score: 10 }] }, { team_scores: [{ team_number: 2, score: 13 }] },
    { stats: [player(2, 'Alpha'), player(2, 'Bravo')] }, { stats: [player(2, 'Alpha'), player(4, 'Bravo')] },
    { stats: [player(2, 'Alpha'), player(3, 'Bravo', { total_kills: -1 })] }, { stats: [player(2, 'Alpha'), player(3, 'Bravo', { dpr: null })] },
    { stats: [player(2, 'Alpha'), player(3, 'Bravo', { leetify_rating: 'high' })] }]) {
    assert.equal(parseLeetifyMatch(match(overrides), link), null, JSON.stringify(overrides));
  }
});

test('a wrong team total is corrected from the players, draws have no winner, and missing details are left out', () => {
  const faceit = parseLeetifyMatch(match({ data_source: 'faceit', team_scores: [{ team_number: 2, score: 0 }, { team_number: 3, score: 10 }] }), link)!;
  assert.equal(formatLeetifyMatch(faceit)[0].title, 'Cache · 13–10 · FACEIT');
  const [draw] = formatLeetifyMatch(parseLeetifyMatch(match({ data_source: 'toString', map_name: 'de_dust2', finished_at: 'yesterday',
    team_scores: [{ team_number: 2, score: 15 }, { team_number: 3, score: 15 }], stats: [player(2, 'Alpha', { leetify_rating: null }), player(3, 'Bravo')] }), link)!);
  assert.equal(draw.title, 'Dust 2 · 15–15');
  assert.equal(draw.timestamp, undefined);
  assert.equal(draw.description!.match(/\*\*Drew 15\*\*/g)?.length, 2);
  assert.match(draw.description!, /79 {6}- Alpha/);
});

test('player names cannot leave the scoreboard, mention anyone or add links', () => {
  const names = ['```@everyone', 'a\nb\u202ec', 'https://evil.com/x', '😀'.repeat(30), '   ', 42 as unknown as string];
  const parsed = parseLeetifyMatch(match({ stats: [...names.map(name => player(2, name)), player(3, 'Bravo')] }), link)!;
  assert.deepEqual(parsed.teams[0].players.map(entry => entry.name),
    ["'''@\u200beveryone", 'a b c', '[link]', `${'😀'.repeat(6)}…`, 'Unknown', 'Unknown']);
  assert.equal(formatLeetifyMatch(parsed)[0].description!.match(/```/g)?.length, 4);
});

test('a scoreboard renders only for the match its source names', () => {
  const leetify = parseLeetifyMatch(match(), link)!, article = { source: url, url, title: 'Leetify match', publisher: 'Leetify' };
  assert.equal(formatArticlePreview({ ...article, leetify }).length, 1);
  assert.deepEqual(formatArticlePreview(article), []);
  assert.deepEqual(formatArticlePreview({ ...article, source: url.replace(id, id.replace('0', '1')), leetify }), []);
});
