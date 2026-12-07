import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapLinks, strictHttpsUrl, visibleLink } from '../src/services/LinkTokens';
import { rewriteSocialLinks, SOCIAL_PROVIDERS } from '../src/services/SocialProviders';
import { bypassLinky } from '../src/services/RepostEligibility';

// This model is deliberately test-local: no config or network adapter is shipped.
const approvedPairs = [
  { source: 'photos.publisher.example', destination: 'cards.preview.example', pattern: 'post' },
  { source: 'notes.publisher.example', destination: 'notes.preview.example', pattern: 'entry' },
] as const;
type Mapping = typeof approvedPairs[number];
const routes = {
  post: { source: /^\/posts\/([A-Za-z0-9_-]{1,32})$/, destination: /^\/preview\/([A-Za-z0-9_-]{1,32})$/, prefix: '/preview/' },
  entry: { source: /^\/entry\/([A-Za-z0-9_-]{1,32})$/, destination: /^\/render\/([A-Za-z0-9_-]{1,32})$/, prefix: '/render/' },
};
const builtInHosts = new Set<string>([
  ...SOCIAL_PROVIDERS.flatMap(provider => [...provider.hosts]),
  'x.com', 'instagram.com', 'tiktok.com', 'youtube.com', 'bsky.app', 'reddit.com', 'twitch.tv', 'facebook.com',
]);

function loadMappings(input: unknown): readonly Mapping[] {
  if (!Array.isArray(input) || input.length > 2) throw new Error('Invalid mapping list');
  const sources = new Set<string>();
  return input.map((value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('Invalid mapping');
    const fields = value as Record<string, unknown>;
    if (Object.keys(fields).sort().join(',') !== 'destination,pattern,source') throw new Error('Unknown fields');
    if (typeof fields.source !== 'string' || typeof fields.destination !== 'string' ||
      builtInHosts.has(fields.source) || builtInHosts.has(fields.destination)) throw new Error('Built-in conflict');
    const pair = approvedPairs.find(candidate => candidate.source === fields.source &&
      candidate.destination === fields.destination && candidate.pattern === fields.pattern);
    if (!pair || sources.has(pair.source)) throw new Error('Unapproved or duplicate mapping');
    sources.add(pair.source);
    return pair;
  });
}

function mapPost(raw: string, mappings: readonly Mapping[]) {
  const source = strictHttpsUrl(raw);
  if (!source || /[?#]/.test(raw)) return null;
  const pair = mappings.find(candidate => candidate.source === source.hostname);
  if (!pair) return null;
  const id = routes[pair.pattern].source.exec(source.pathname)?.[1];
  if (!id) return null;
  return { sourceUrl: raw, destinationUrl: `https://${pair.destination}${routes[pair.pattern].prefix}${id}`,
    postId: `${pair.source}:${id}`, canDeleteSource: false };
}

function matchesOutput(source: string, observed: string, mappings: readonly Mapping[]): boolean {
  const expected = mapPost(source, mappings);
  const output = strictHttpsUrl(observed);
  if (!expected || !output || /[?#]/.test(observed)) return false;
  const pair = mappings.find(candidate => candidate.source === new URL(source).hostname)!;
  const id = routes[pair.pattern].destination.exec(output.pathname)?.[1];
  return output.hostname === pair.destination && `${pair.source}:${id}` === expected.postId;
}

function rewrite(content: string, mappings: readonly Mapping[]): string {
  if (bypassLinky(content)) return content;
  const builtIn = rewriteSocialLinks(content);
  return mapLinks(builtIn, (raw, position) =>
    visibleLink(builtIn, position) && builtIn[position + raw.length] !== '?'
      ? mapPost(raw, mappings)?.destinationUrl ?? raw : raw);
}

test('registry evaluation: two approved exact pairs preserve identity and compiled-in rewriting', () => {
  const mappings = loadMappings(approvedPairs);
  const cases = [
    ['https://photos.publisher.example/posts/Photo_1', 'https://cards.preview.example/preview/Photo_1', 'photos.publisher.example:Photo_1'],
    ['https://notes.publisher.example/entry/Note-2', 'https://notes.preview.example/render/Note-2', 'notes.publisher.example:Note-2'],
  ];
  for (const [source, destination, postId] of cases) {
    assert.deepEqual(mapPost(source, mappings), { sourceUrl: source, destinationUrl: destination, postId, canDeleteSource: false });
    assert.equal(matchesOutput(source, destination, mappings), true);
    for (const wrong of [destination + '?track=fixture', destination + '#data', destination + 'other',
      destination.replace('.preview.example', '.attacker.example'), destination.replace('Photo_1', 'photo_1')]) {
      if (wrong !== destination) assert.equal(matchesOutput(source, wrong, mappings), false, wrong);
    }
    assert.equal(rewrite(`See ${source}!`, mappings), `See ${destination}!`);
  }
  assert.equal(rewrite('https://x.com/jack/status/20', mappings), 'https://fixupx.com/jack/status/20');
  assert.equal(rewriteSocialLinks(cases[0][0]), cases[0][0], 'production has no registry');
});

test('registry evaluation: configuration rejects conflicts, unsafe authorities and executable patterns', () => {
  const pair = approvedPairs[0];
  for (const host of [...builtInHosts, 'www.instagram.com', 'youtu.be', 'localhost', '127.0.0.1', '10.0.0.1',
    '169.254.169.254', '[::1]', 'preview.internal', 'bad..example', '-bad.example', 'bad.example.',
    'https://cards.preview.example', 'http://cards.preview.example', 'user@cards.preview.example',
    'cards.preview.example:443', 'cards.preview.example/path', '*.preview.example', 'cards.preview.example?data=fixture']) {
    assert.throws(() => loadMappings([{ ...pair, source: host }]), Error, host);
    assert.throws(() => loadMappings([{ ...pair, destination: host }]), Error, host);
  }
  for (const input of [null, {}, [pair, pair], [...approvedPairs, pair], [{ ...pair, pattern: '.*' }],
    [{ ...pair, pattern: '() => fetch()' }], [{ ...pair, script: 'process.exit()' }],
    [{ ...pair, destination: approvedPairs[1].destination }]]) assert.throws(() => loadMappings(input));
});

test('registry evaluation: no query, hidden content, authority normalization or unsupported path is exposed', () => {
  const mappings = loadMappings(approvedPairs);
  const source = 'https://photos.publisher.example/posts/Photo_1';
  for (const raw of [source + '?utm_source=fixture', source + '?url=https://private.example/data', source + '?',
    source + '#private', source + '#', source.replace('https:', 'http:'), source.replace('https:', 'javascript:'),
    source.replace('.example/', '.example:443/'), source.replace('https://', 'https://member@'),
    source.replace('/posts/', '/profiles/'), source.replace('/posts/', '/posts/../posts/'),
    source.replace('Photo_1', '%50hoto_1'), source + '/extra', source + '/',
    source.replace('photos.publisher.example', 'photos.publisher.example.attacker.example'),
    source.replace('/posts/', '\\posts\\')]) {
    assert.equal(mapPost(raw, mappings), null, raw);
    assert.equal(rewrite(raw, mappings), raw, raw);
  }
  for (const content of [`<${source}>`, `\`${source}\``, `||${source}||`, `!nolinky ${source}`]) {
    assert.equal(rewrite(content, mappings), content);
  }
});

test('registry evaluation: custom results never acquire source deletion authority', () => {
  for (const mode of ['reply', 'replace']) {
    const result = mapPost('https://photos.publisher.example/posts/Photo_1', loadMappings(approvedPairs));
    assert.equal(result?.canDeleteSource, false, mode);
    assert.equal(matchesOutput(result!.sourceUrl, result!.destinationUrl, loadMappings(approvedPairs)), true);
    assert.equal(result?.canDeleteSource, false, 'even a matching output cannot grant authority');
  }
});
