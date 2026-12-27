import assert from 'node:assert/strict';
import { afterEach, test, type TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeliveryOutcome } from '../src/services/DeliveryContext';
import { DeliveryDiagnostics, type DeliveryRecord } from '../src/services/DeliveryDiagnostics';
import {
  Attachment,
  AttachmentBuilder,
  AttachmentFlags,
  AttachmentFlagsBitField,
  Collection,
  ComponentType,
  Message,
  MessageCreateOptions,
  MessageFlags,
  MessageFlagsBitField,
  MessageType,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import {
  createLinkRepostHandler,
  downloadAttachment,
  formatLinkRepost,
  parseDiscordIds,
  parseRewritePlatforms,
  rewriteSocialLinks,
} from '../src/services/SocialLinkService';

import { createTweetLookup, fetchTweetStatus, type TweetTranslation } from '../src/services/TweetTranslation';
import type { ServerPreferences } from '../src/services/ServerSettings';
import { mapLinks } from '../src/services/LinkTokens';
import { parseProviderUrl } from '../src/services/SocialProviders';
import { parseYouTubeUrl } from '../src/services/YouTube';
import type { YouTubeStatistics } from '../src/services/YouTube';
import type { RepostRecord } from '../src/services/RepostRegistry';
import type { APIEmbed } from 'discord.js';
import { createArticleLookup } from '../src/services/ArticlePreview';
import { myAnimeListHtml, myAnimeListImage, myAnimeListTitle, myAnimeListUrl } from './fixtures/myanimelist';
import { kitpPdf, pdfResponse, pdfTitle, pdfUrl } from './fixtures/pdf';
import { bingNewsFeed, telegraphBlocked, telegraphHeadline, telegraphThumbnail, telegraphUrl, telegraphUrlTitle } from './fixtures/telegraph';
import { botMessage, createForbidden, diagnosticsStub, reached, repostSource, sendableChannel } from './support/discord';

// The repost handler logs and swallows callback errors, so a throwing assertion inside a
// callback cannot fail a test. Forbidden callbacks are recorded and checked after each test.
const forbidden = createForbidden();
const forbid = forbidden.forbid;
afterEach(() => forbidden.assertNone());

const CHANNEL_ID = '123456789012345678';
const SECOND_CHANNEL_ID = '223456789012345678';
const AUTHOR_ID = '777777777777777777';
const PARENT_AUTHOR_ID = '666666666666666666';
const PARENT_MESSAGE_ID = '555555555555555555';
const OTHER_MENTION_ID = '444444444444444444';
const LINKY_ID = '1491240385031311470';
const QUOTED_CREDIT = `> **Shared by <@${AUTHOR_ID}>**`;
const YOUTUBE_ID = 'dQw4w9WgXcQ';
const YOUTUBE_STATS: YouTubeStatistics = { viewCount: '12', likeCount: '0', commentCount: '3',
  topComment: { author: 'Viewer', text: 'A useful video.' } };

test('quoted layout places plain leading context above a native URL', () => {
  const body = "Discord's May patch notes. https://x.com/discord/status/1";
  assert.equal(formatLinkRepost(rewriteSocialLinks(body), AUTHOR_ID),
    `${QUOTED_CREDIT}\n> Discord's May patch notes.\nhttps://fixupx.com/discord/status/1`);
  assert.equal(formatLinkRepost('https://fixupx.com/discord/status/1', AUTHOR_ID),
    `${QUOTED_CREDIT}\nhttps://fixupx.com/discord/status/1`);
  assert.equal(formatLinkRepost('Only context, with no URL.', AUTHOR_ID),
    `${QUOTED_CREDIT}\nOnly context, with no URL.`);
});

test('quoted layout preserves multiline context and all text after the first URL', () => {
  const body = 'First line\nSecond line\nhttps://x.com/a/status/1\nAfter the first link. https://x.com/b/status/1  \n';
  assert.equal(formatLinkRepost(rewriteSocialLinks(body), AUTHOR_ID),
    `${QUOTED_CREDIT}\n> First line\n> Second line\nhttps://fixupx.com/a/status/1\nAfter the first link. https://fixupx.com/b/status/1  \n`);
  assert.equal(formatLinkRepost(rewriteSocialLinks('Compare https://x.com/a/status/1 with https://x.com/b/status/1 then decide.'), AUTHOR_ID),
    `${QUOTED_CREDIT}\n> Compare\nhttps://fixupx.com/a/status/1 with https://fixupx.com/b/status/1 then decide.`);
});

test('quoted layout preserves an unrelated first URL and nested URLs in its query', () => {
  const body = 'Read http://example.test/?next=(https://x.com/a/status/1) then https://x.com/b/status/1';
  assert.equal(formatLinkRepost(rewriteSocialLinks(body), AUTHOR_ID),
    `${QUOTED_CREDIT}\n> Read\nhttp://example.test/?next=(https://x.com/a/status/1) then https://fixupx.com/b/status/1`);
});

test('quoted layout leaves existing Markdown and link wrappers intact beneath the credit', () => {
  for (const body of [
    '**Bold context** https://x.com/a/status/1', '_Emphasis_ https://x.com/a/status/1',
    '[Read this](https://x.com/a/status/1) and then https://x.com/b/status/1',
    'Code sample:\n```text\nhttps://x.com/a/status/1\n```\nAfter the fence.',
    '`https://x.com/a/status/1`', '> Existing quotation\nhttps://x.com/a/status/1',
    '> https://x.com/a/status/1', '>>> Existing multiline quotation\nhttps://x.com/a/status/1',
    '||Spoiler https://x.com/a/status/1||', 'Read <https://x.com/a/status/1>',
    '- List item\nhttps://x.com/a/status/1', '1. Ordered item\nhttps://x.com/a/status/1',
    '# Heading\nhttps://x.com/a/status/1', 'Escaped \\*asterisk https://x.com/a/status/1',
  ]) {
    const rewritten = rewriteSocialLinks(body);
    assert.equal(formatLinkRepost(rewritten, AUTHOR_ID), `${QUOTED_CREDIT}\n${rewritten}`, body);
  }
});

test('quoted layout preserves complex whitespace without trimming or reordering', () => {
  for (const body of [
    '  Indented context https://x.com/a/status/1', 'Context  https://x.com/a/status/1',
    'Context\n\nhttps://x.com/a/status/1', 'Context \nhttps://x.com/a/status/1',
    'Context\t https://x.com/a/status/1', 'Context\r\nhttps://x.com/a/status/1',
    'Context\u00a0https://x.com/a/status/1', '\nhttps://x.com/a/status/1',
  ]) {
    const rewritten = rewriteSocialLinks(body);
    assert.equal(formatLinkRepost(rewritten, AUTHOR_ID), `${QUOTED_CREDIT}\n${rewritten}`, body);
  }
});

test('reply attribution places a small literal excerpt under the sharer and referenced author', () => {
  const body = 'Context https://fixupx.com/user/status/1';
  assert.equal(formatLinkRepost(body, AUTHOR_ID, { authorId: PARENT_AUTHOR_ID, excerpt: '**hello**' }),
    `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *\\*\\*hello\\*\\**\n> Context\nhttps://fixupx.com/user/status/1`);
  assert.equal(formatLinkRepost(body, AUTHOR_ID, { excerpt: 'Original message unavailable.' }),
    `${QUOTED_CREDIT} (reply)\n-# *Original message unavailable.*\n> Context\nhttps://fixupx.com/user/status/1`);
  assert.equal(formatLinkRepost(body, AUTHOR_ID, undefined), formatLinkRepost(body, AUTHOR_ID));
});

test('decoding punctuation in a reply excerpt cannot recreate a URL or expose its path', () => {
  const body = 'https://fixupx.com/user/status/2';
  for (const excerpt of [String.raw`https\://fixupx.com/user/status/1`, String.raw`www\.example.com/private-token`]) {
    const formatted = formatLinkRepost(body, AUTHOR_ID, { excerpt });
    assert.equal(formatted.split('\n')[1], '-# *[link]*');
    assert(!formatted.includes('private-token'));
    assert(!formatted.includes('https://fixupx.com/user/status/1'));
    assert(!formatted.includes('www.example.com'));
  }
});

test('reply excerpts cap visible characters before Markdown escaping without splitting emoji', () => {
  const body = 'https://fixupx.com/user/status/1';
  const escaped = formatLinkRepost(body, AUTHOR_ID, { excerpt: '*word* '.repeat(22) + 'finish' }).split('\n')[1];
  assert.equal(escaped, `-# *${'\\*word\\* '.repeat(22)}finish*`);
  const repeatedMarkers = formatLinkRepost(body, AUTHOR_ID, { excerpt: '*'.repeat(160) }).split('\n')[1];
  assert.equal(repeatedMarkers, `-# *${'\\*'.repeat(160)}*`);
  const shortened = formatLinkRepost(body, AUTHOR_ID, { excerpt: '😀'.repeat(161) }).split('\n')[1];
  assert.equal(shortened, `-# *${'😀'.repeat(159)}…*`);
});

test('rewrites links while preserving text, punctuation, paths and fragments, and dropping queries', () => {
  const original = 'See [this](HTTPS://X.COM/user/status/1?a=%2F+b&c=2#part), ' +
    '<https://x.com/u/status/2> and https://x.com.\nKeep @everyone and **text**.';
  assert.equal(rewriteSocialLinks(original),
    'See [this](https://fixupx.com/user/status/1#part), ' +
    '<https://x.com/u/status/2> and https://x.com.\nKeep @everyone and **text**.');
  assert.equal(rewriteSocialLinks('[a](https://x.com/a/status/1)[b](https://x.com/b/status/1)'),
    '[a](https://fixupx.com/a/status/1)[b](https://fixupx.com/b/status/1)');
});

test('strips the tracking query string, including any share params or nested URLs within it', () => {
  const original = 'https://x.com/venturetwins/status/2097769059937047002?s=46&t=JnU-mg-_ruRIqJJQHP3cxg';
  assert.equal(rewriteSocialLinks(original), 'https://fixupx.com/venturetwins/status/2097769059937047002');
  for (const nested of ['(https://x.com/a/status/1)', '[https://x.com/a/status/1]', '{https://x.com/a/status/1}', '([https://x.com/a/status/1])']) {
    assert.equal(rewriteSocialLinks(`https://x.com/a/status/1?url=${nested}`), 'https://fixupx.com/a/status/1');
    // A query on an unrelated host is untouched — only x.com links have their query dropped.
    assert.equal(rewriteSocialLinks(`https://other.test/?url=${nested}`), `https://other.test/?url=${nested}`);
  }
  assert.equal(rewriteSocialLinks('[a](https://x.com/a/status/1?x=(https://x.com/b/status/1))[b](https://x.com/c/status/1)'),
    '[a](https://fixupx.com/a/status/1)[b](https://fixupx.com/c/status/1)');
});

test('preserves question marks in fragments when stripping queries', () => {
  for (const suffix of ['#part?detail', '?s=20#part?detail', '#part?one?two']) {
    assert.equal(rewriteSocialLinks(`https://x.com/u/status/1${suffix}`),
      `https://fixupx.com/u/status/1${suffix.slice(suffix.indexOf('#'))}`);
  }
});

test('preserves surrounding punctuation after stripped share queries', () => {
  for (const punctuation of ['.', ',', '!', '?', ':', ';', '...']) {
    assert.equal(rewriteSocialLinks(`Read https://x.com/u/status/1?s=20${punctuation} Next.`),
      `Read https://fixupx.com/u/status/1${punctuation} Next.`);
  }
  assert.equal(rewriteSocialLinks('(https://x.com/u/status/1?s=20).'),
    '(https://fixupx.com/u/status/1).');
  assert.equal(rewriteSocialLinks('https://x.com/u/status/1?data={value}'),
    'https://fixupx.com/u/status/1');
});

test('preserves closing Markdown around links when stripping queries', () => {
  for (const marker of ['*', '**', '***', '_', '__', '~~']) {
    for (const context of ['', 'Read ']) {
      assert.equal(rewriteSocialLinks(`${marker}${context}https://x.com/u/status/1?s=20${marker}.`),
        `${marker}${context}https://fixupx.com/u/status/1${marker}.`);
    }
  }
  assert.equal(rewriteSocialLinks('__**Read https://x.com/u/status/1?s=20.**__'),
    '__**Read https://fixupx.com/u/status/1.**__');
});

test('does not preserve query punctuation as Markdown without an unmatched opener', () => {
  for (const prefix of ['', '**Earlier** ', '\\**Literal ', '**Earlier\n\n']) {
    assert.equal(rewriteSocialLinks(`${prefix}https://x.com/u/status/1?t=abc**`),
      `${prefix}https://fixupx.com/u/status/1`);
  }
  assert.equal(rewriteSocialLinks('https://x.com/u/status/1?t=abc_'),
    'https://fixupx.com/u/status/1');
  assert.equal(rewriteSocialLinks('**Read https://x.com/u/status/1?t=abc\\**'),
    '**Read https://x.com/u/status/1?t=abc\\**');
});

for (const url of [
  'https://x.com.evil/status/1', 'https://www.x.com/status/1',
  'https://x.com@evil.test/a', 'https://evil@x.com/a',
  'https://x.com:443/a', 'https://x.com:8443/a', 'https://x.com./a',
  'https://х.com/a', 'https://x．com/a', 'https://x.com\\@evil.test',
  'http://x.com/a', 'ftp://x.com/a', 'x.com/a', 'https://fixupx.com/a/status/1',
  'https://other.test/?url=https://x.com/a/status/1',
  'http://other.test/?url=https://x.com/a/status/1',
  // Instagram and TikTok inherit the same authority rules.
  'https://instagram.com.evil/p/abc', 'https://evil@instagram.com/p/abc',
  'https://instagram.com@evil.test/p/abc', 'https://instagram.com:443/p/abc',
  'http://instagram.com/p/abc', 'https://oginstagram.com/p/abc',
  'https://tiktok.com.evil/@user/video/1', 'https://evil@tiktok.com/@user/video/1',
  'https://tiktok.com:443/@user/video/1', 'http://tiktok.com/@user/video/1',
  'https://tnktok.com/@user/video/1',
  // Profiles and index pages gain nothing from an embed fixer.
  'https://instagram.com/username', 'https://www.instagram.com/', 'https://instagram.com',
  'https://tiktok.com/@username', 'https://www.tiktok.com/', 'https://tiktok.com',
  'https://tiktok.com/@user/video/notanumber',
  'https://tiktok.com/@user/video/123oops',
  'https://tiktok.com/@user/video/123/extra',
  'https://tiktok.com/v/7412345678901234567',
  'https://tiktok.com/v/7412345678901234567.html',
  'https://instagram.com/p/code/extra',
  'https://instagram.com/p/code%2Fextra',
  'https://instagram.com/share/DAbc123',
  'https://www.instagram.com/share/reel/_69O6RoGd/',
]) {
  test(`leaves nonmatching URL untouched: ${url}`, () => {
    assert.equal(rewriteSocialLinks(url), url);
  });
}

for (const [original, expected] of [
  ['https://www.instagram.com/reels/DdFKS1ABmK4/', 'https://oginstagram.com/reels/DdFKS1ABmK4/'],
  ['https://instagram.com/p/DAbc-1_x/', 'https://oginstagram.com/p/DAbc-1_x/'],
  ['https://www.instagram.com/reel/DAbc123/', 'https://oginstagram.com/reel/DAbc123/'],
  ['https://m.instagram.com/reels/DAbc123', 'https://oginstagram.com/reels/DAbc123'],
  // OGInstagram has no /tv/ route; legacy IGTV links use its post route.
  ['https://mobile.instagram.com/tv/DAbc123', 'https://oginstagram.com/p/DAbc123'],
  // Mobile share links arrive as www with an igsh tracking param.
  ['https://www.instagram.com/reel/DAbc123/?igsh=MXY2cWZ4ZzZ4', 'https://oginstagram.com/reel/DAbc123/'],
  ['https://tiktok.com/@user.name/video/7412345678901234567',
    'https://tnktok.com/@user.name/video/7412345678901234567'],
  ['https://www.tiktok.com/@user/photo/7412345678901234567',
    'https://tnktok.com/@user/photo/7412345678901234567'],
  ['https://m.tiktok.com/t/ZGdFhBqWK', 'https://tnktok.com/t/ZGdFhBqWK'],
  ['https://vm.tiktok.com/ZGdFhBqWK/', 'https://tnktok.com/ZGdFhBqWK/'],
  ['https://vt.tiktok.com/ZGdFhBqWK', 'https://tnktok.com/ZGdFhBqWK'],
  ['https://vm.tiktok.com/ZGdFhBqWK/?share=1#part?detail', 'https://tnktok.com/ZGdFhBqWK/#part?detail'],
  ['https://vt.tiktok.com/ZGdFhBqWK#part', 'https://tnktok.com/ZGdFhBqWK#part'],
  ['https://www.tiktok.com/@user/video/7412345678901234567?is_from_webapp=1&sender_device=pc',
    'https://tnktok.com/@user/video/7412345678901234567'],
] as const) {
  test(`rewrites to the fixer host: ${original}`, () => {
    assert.equal(rewriteSocialLinks(original), expected);
  });
}

test('platform names select which hosts are rewritten', () => {
  const body = 'https://x.com/u/status/1 https://instagram.com/p/abc https://tiktok.com/@u/video/1';
  assert.equal(rewriteSocialLinks(body, ['x']),
    'https://fixupx.com/u/status/1 https://instagram.com/p/abc https://tiktok.com/@u/video/1');
  assert.equal(rewriteSocialLinks(body, ['instagram', 'tiktok']),
    'https://x.com/u/status/1 https://oginstagram.com/p/abc https://tnktok.com/@u/video/1');
  assert.equal(rewriteSocialLinks(body, []), body);
});

test('platform configuration defaults to every platform and rejects unknown names', () => {
  assert.deepEqual(parseRewritePlatforms(undefined), ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'erome', 'pixiv', 'qbdimes']);
  assert.deepEqual(parseRewritePlatforms('  '), ['x', 'instagram', 'tiktok', 'youtube', 'bluesky', 'reddit', 'twitch', 'facebook', 'articles', 'erome', 'pixiv', 'qbdimes']);
  assert.deepEqual(parseRewritePlatforms(' tiktok , x '), ['tiktok', 'x']);
  assert.deepEqual(parseRewritePlatforms('x,x'), ['x']);
  for (const invalid of ['twitter', 'x,', ',x', 'x,,tiktok', 'X', 'all']) {
    assert.throws(() => parseRewritePlatforms(invalid), /REWRITE_PLATFORMS/);
  }
});

test('channel configuration defaults off and rejects invalid scope', () => {
  assert.deepEqual(parseDiscordIds(undefined), []);
  assert.deepEqual(parseDiscordIds('  '), []);
  assert.deepEqual(parseDiscordIds(` ${CHANNEL_ID} `), [CHANNEL_ID]);
  for (const invalid of ['all', '*', '#general', '123']) {
    assert.throws(() => parseDiscordIds(invalid), /Channel IDs must/);
  }
});

test('channel list deduplicates IDs while preserving their order', () => {
  assert.deepEqual(parseDiscordIds(` ${CHANNEL_ID}, ${SECOND_CHANNEL_ID} `), [CHANNEL_ID, SECOND_CHANNEL_ID]);
  assert.deepEqual(parseDiscordIds(` ${SECOND_CHANNEL_ID}, ${CHANNEL_ID}, ${SECOND_CHANNEL_ID} `),
    [SECOND_CHANNEL_ID, CHANNEL_ID]);
});

test('malformed channel list entries fail closed', () => {
  for (const invalid of [
    ',', `,${CHANNEL_ID}`, `${CHANNEL_ID},`, `${CHANNEL_ID},,${SECOND_CHANNEL_ID}`,
    `${CHANNEL_ID}, ,${SECOND_CHANNEL_ID}`, `${CHANNEL_ID},all`, `${CHANNEL_ID},*`,
    `${CHANNEL_ID},#general`, `${CHANNEL_ID},123`, `${CHANNEL_ID};${SECOND_CHANNEL_ID}`,
  ]) {
    assert.throws(() => parseDiscordIds(invalid), /Channel IDs must/);
  }
});

function makeAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'file-1', name: 'photo.png', description: 'A photo', size: 3,
    spoiler: false, ephemeral: false, url: 'https://cdn.discordapp.com/test/photo.png',
    flags: new AttachmentFlagsBitField(),
    ...overrides,
  } as Attachment;
}

function fixture(translateTweet?: (statusId: string) => Promise<TweetTranslation | null>) {
  const events: string[] = [];
  const sent: MessageCreateOptions[] = [];
  const logs: unknown[] = [];
  const log = { info: (...args: unknown[]) => { logs.push(args); },
    warn: (...args: unknown[]) => { logs.push(args); },
    error: (...args: unknown[]) => { logs.push(args); } };
  const permissions = new PermissionsBitField(PermissionsBitField.All);
  const referenceLookup = { calls: 0, fetch: async (): Promise<{
    id: string; channelId: string; guildId: string | null; author: { id: string; bot?: boolean };
    content?: string; webhookId?: string | null; embeds?: APIEmbed[]; attachments?: Collection<string, Attachment>;
    flags?: MessageFlagsBitField; components?: { toJSON(): unknown }[];
  }> => { throw { code: 10008 }; } };
  const replacement = botMessage({
    id: 'replacement-1', attachments: new Collection<string, Attachment>(),
    embeds: [] as { toJSON(): APIEmbed }[],
    components: [] as { toJSON(): unknown }[],
    fetch: async () => replacement,
    delete: async () => { events.push('delete replacement'); },
  });
  const source = repostSource({
    id: '123456789012345679', channelId: CHANNEL_ID, guildId: '987654321098765432',
    content: 'Look https://x.com/user/status/1?q=%2F+ok#part @everyone <@&999> <@888>',
    author: { id: '777777777777777777', bot: false, username: 'sharer' },
    client: { user: { id: LINKY_ID } },
    guild: { members: { me: { id: 'bot-1' } } },
    fetchReference: async () => { referenceLookup.calls++; return referenceLookup.fetch(); },
    channel: sendableChannel({
      permissionsFor: () => permissions,
      send: async (options: MessageCreateOptions) => {
        events.push('send'); sent.push(options);
        const originals = [...source.attachments.values()];
        replacement.attachments = new Collection((options.files ?? []).map((_, index) =>
          [`uploaded-${index}`, originals[index] ?? makeAttachment({ name: 'translation.txt' })]));
        replacement.embeds = [];
        mapLinks(options.content ?? '', url => {
          if (parseProviderUrl(url) || parseYouTubeUrl(url)) replacement.embeds.push({
            // A provider gallery card (g.) shows media without the post text.
            toJSON: () => ({ url, title: 'Post preview', ...(new URL(url).hostname.startsWith('g.') ? {} : { description: 'Post text' }),
              video: { url: 'https://cdn.example/video.mp4' } }),
          });
          return url;
        });
        for (const embed of options.embeds ?? []) replacement.embeds.push({ toJSON: () => 'toJSON' in embed ? embed.toJSON() : embed });
        replacement.components = (options.components ?? []).map(component =>
          ({ toJSON: () => 'toJSON' in component ? component.toJSON() : component }));
        return replacement;
      },
    }),
    fetch: async (_force: boolean) => { events.push('fetch'); return source; },
    delete: async () => { events.push('delete original'); },
  });
  const handler = createLinkRepostHandler(CHANNEL_ID, log, undefined, { translateTweet });
  return { source, replacement, handler, log, logs, permissions, events, sent, referenceLookup,
    run: () => handler(source as unknown as Message) };
}

async function recordedDiagnostics(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'linky-sensitivity-'));
  const archived: unknown[] = [], writes: { attempts: DeliveryRecord[] }[] = [];
  const diagnostics = new DeliveryDiagnostics({ path: join(dir, 'diagnostics.json'),
    archive: { record: value => { archived.push(structuredClone(value)); return true; } },
    write: async (_path, value) => { writes.push(JSON.parse(value)); } });
  await diagnostics.ready;
  const begin = t.mock.method(diagnostics, 'begin');
  t.after(async () => { await diagnostics.close(); await rm(dir, { recursive: true, force: true }); });
  return { diagnostics, begin, archived, writes };
}

test('plain and unsupported messages skip diagnostics, archives and warnings in normal and restricted Replace channels', async t => {
  for (const restricted of [false, true]) for (const content of ['Just chatting.', 'https://x.com/public https://example.test/unrelated']) {
    const f = fixture(), d = await recordedDiagnostics(t);
    f.source.content = content;
    if (restricted) f.permissions.remove(PermissionFlagsBits.ManageMessages);
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => ({ mode: 'replace' }), diagnostics: d.diagnostics,
      normalizeMobileLinks: forbid('no mobile resolution for plain or unsupported messages'),
    })(f.source as unknown as Message);
    await d.diagnostics.flush();
    assert.equal(d.begin.mock.callCount(), 0, `${restricted}: ${content}`);
    assert.deepEqual(d.archived, []);
    assert.deepEqual(d.writes, []);
    assert.deepEqual(f.logs, []);
    assert.deepEqual(f.sent, []);
    assert(!f.events.includes('delete original'));
  }
});

for (const restricted of [false, true]) test(`unresolved mobile shares skip diagnostics and warnings in ${restricted ? 'restricted' : 'normal'} channels`, async t => {
  for (const share of [
    'https://www.reddit.com/r/public/s/Share123',
    'https://www.instagram.com/share/Share123',
    'https://www.facebook.com/share/r/Share123/',
  ]) {
    const f = fixture(), d = await recordedDiagnostics(t);
    f.source.content = share;
    if (restricted) f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages);
    let resolutions = 0;
    const handler = createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      diagnostics: d.diagnostics,
      normalizeMobileLinks: async content => { resolutions++; return { content, originals: new Map() }; },
    });
    await handler(f.source as unknown as Message);
    await handler(f.source as unknown as Message);
    await d.diagnostics.flush();
    assert.equal(resolutions, restricted ? 0 : 2, 'permissions gate resolution; unsuccessful work releases inFlight');
    assert.equal(d.begin.mock.callCount(), 0, `${restricted}: ${share}`);
    assert.deepEqual(d.archived, []);
    assert.deepEqual(d.writes, []);
    assert.deepEqual(f.logs, []);
    assert.deepEqual(f.sent, []);
    assert.equal(f.source.content, share);
    assert(!f.events.includes('delete original'));
  }
});

test('actionable links alongside mobile shares retain permission diagnostics without resolution', async t => {
  const f = fixture(), d = await recordedDiagnostics(t);
  f.source.content += ' https://www.instagram.com/share/Share123';
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages);
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    diagnostics: d.diagnostics, normalizeMobileLinks: forbid('permission denial must prevent resolution'),
  })(f.source as unknown as Message);
  await d.diagnostics.flush();
  assert.equal(d.begin.mock.callCount(), 1);
  assert.equal(d.begin.mock.calls[0].arguments[0].messageId, f.source.id, 'a problem report finds the attempt by its message');
  assert.deepEqual(d.archived.map(value => (value as DeliveryRecord).outcome), ['permission']);
  assert.match(JSON.stringify(f.logs), /missing channel permissions/);
  assert.deepEqual(f.sent, []);
  assert(!f.events.includes('delete original'));
});

test('concrete Reddit mobile aliases retain permission diagnostics in restricted channels without resolution', async t => {
  for (const link of [
    'https://redd.it/abc123',
    'https://m.reddit.com/r/public/comments/abc123/title/',
  ]) {
    const f = fixture(), d = await recordedDiagnostics(t);
    f.source.content = link;
    f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages);
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      diagnostics: d.diagnostics, normalizeMobileLinks: forbid('permission denial must prevent resolution'),
    })(f.source as unknown as Message);
    await d.diagnostics.flush();
    assert.equal(d.begin.mock.callCount(), 1, link);
    assert.deepEqual(d.archived.map(value => [((value as DeliveryRecord).platform), ((value as DeliveryRecord).outcome)]), [['reddit', 'permission']], link);
    assert.match(JSON.stringify(f.logs), /missing channel permissions/, link);
    assert.deepEqual(f.sent, []);
    assert(!f.events.includes('delete original'));
  }
});

test('sensitive X alongside a mobile share blocks resolution before any publication', async () => {
  const f = fixture();
  f.source.content += ' https://www.instagram.com/share/Share123';
  let checks = 0;
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    lookupTweetStatus: async () => { checks++; return { post: null, translation: null, sensitivity: 'sensitive' }; },
    normalizeMobileLinks: forbid('sensitive X must block mobile resolution'),
  })(f.source as unknown as Message);
  assert.equal(checks, 1);
  assert.deepEqual(f.sent, []);
  assert(!f.events.includes('delete original'));
});

test('concurrent mobile shares archive the original platform without extra resolution or duplicate delivery', async t => {
  const cases = [
    ['reddit', 'https://www.reddit.com/r/public/s/Share123', 'https://www.reddit.com/r/public/comments/abc123/title/'],
    ['instagram', 'https://www.instagram.com/share/Share123', 'https://www.instagram.com/p/Abc123/'],
    ['facebook', 'https://www.facebook.com/share/r/Share123/', 'https://www.facebook.com/reel/123456789/'],
  ] as const;
  await Promise.all(cases.map(async ([platform, share, canonical]) => {
    const f = fixture(), d = await recordedDiagnostics(t);
    f.source.content = share;
    let resolutions = 0;
    const handler = createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      diagnostics: d.diagnostics,
      normalizeMobileLinks: async content => {
        resolutions++;
        await new Promise<void>(resolve => setImmediate(resolve));
        return { content: content.replace(share, canonical), originals: new Map([[canonical, share]]) };
      },
      verifyPreview: async () => ({ ok: true, missing: [], videoMetadata: platform === 'facebook' }),
    });
    await Promise.all([handler(f.source as unknown as Message), handler(f.source as unknown as Message)]);
    await d.diagnostics.flush();
    assert.equal(resolutions, 1, platform);
    assert.equal(d.begin.mock.callCount(), 1, platform);
    assert.deepEqual(d.archived.map(value => {
      const record = value as DeliveryRecord;
      return { platform: record.platform, outcome: record.outcome };
    }), [{ platform, outcome: 'confirmed' }]);
    assert.equal(f.sent.length, 1, platform);
    assert(f.events.includes('delete original'), platform);
  }));
});

test('nine X links check every status without overflowing the lookup pool and retain a sensitive ninth source', async () => {
  const f = fixture(), ids = Array.from({ length: 9 }, (_, i) => String(i + 1));
  f.source.content = ids.map(id => `https://x.com/public/status/${id}`).join(' ');
  const requested: string[] = [], checked: string[] = [];
  let active = 0, peak = 0;
  const lookup = createTweetLookup(async url => {
    const id = String(url).split('/').at(-1)!;
    requested.push(id);
    peak = Math.max(peak, ++active);
    // Hold each request through a turn so unbounded preparation reaches the real eight-flight cap.
    await new Promise<void>(resolve => setImmediate(resolve));
    active--;
    return new Response(JSON.stringify({ code: 200, status: { possibly_sensitive: id === '9' } }));
  });
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    lookupTweetStatus: async (id, options) => {
      const status = await lookup(id, options);
      checked.push(id);
      return status;
    },
    verifyPreview: forbid('sensitive ninth status must prevent publication and fallback'),
  })(f.source as unknown as Message);
  assert.deepEqual([...requested].sort(), ids);
  assert.deepEqual([...checked].sort(), ids);
  assert(peak <= 4, `per-delivery lookup concurrency was ${peak}`);
  assert.deepEqual(f.sent, []);
  assert(!f.events.includes('delete original'));
  assert.deepEqual(f.logs, []);
});

test('withheld sensitive X posts discard diagnostics without cancelled archive outcomes', async t => {
  const f = fixture(), d = await recordedDiagnostics(t);
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    diagnostics: d.diagnostics,
    lookupTweetStatus: async () => ({ post: null, translation: null, sensitivity: 'sensitive' }),
    verifyPreview: forbid('withheld posts must not publish'),
  })(f.source as unknown as Message);
  await d.diagnostics.flush();
  assert.equal(d.begin.mock.callCount(), 1, 'exercise a real persisted diagnostic attempt');
  assert.deepEqual(d.archived, [], 'intentional withholding is not a cancelled delivery');
  assert(d.writes.length > 0);
  assert(d.writes.every(write => write.attempts.every(record => record.outcome !== 'cancelled')));
  assert.deepEqual(d.writes.at(-1)!.attempts, [], 'discard removes the unfinished diagnostic record');
  assert.deepEqual(f.sent, []);
  assert(!f.events.includes('delete original'));
});

test('positive X labels keep automatic Replace, Reply and explicit Retry sources without publishing or fetching media', async () => {
  for (const retry of [false, true]) for (const mode of ['replace', 'reply'] as const) {
    for (const multi of [false, true]) {
      const f = fixture();
      f.source.content = 'https://x.com/user/status/1' + (multi ? ' https://vm.tiktok.com/abc' : '');
      let lookups = 0;
      const handler = createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
        serverPreferences: () => ({ mode }),
        lookupTweetStatus: async (id, options) => {
          lookups++;
          assert.equal(id, '1');
          assert.equal(options.translate, false);
          return fetchTweetStatus(id, options, async url => {
            assert.equal(url, 'https://api.fxtwitter.com/2/status/1');
            return new Response(JSON.stringify({ code: 200, status: multi
              ? { possibly_sensitive: false, quote: { possibly_sensitive: true, text: 'Synthetic quote', media: { url: 'https://untrusted.example/a' } } }
              : { possibly_sensitive: true, text: 'Synthetic caption', poll: {} } }));
          });
        },
        normalizeMobileLinks: forbidden.forbid('no new URL resolution'),
        probeMedia: forbidden.forbid('no media fetch'),
        verifyPreview: forbidden.forbid('no preview verification or fallback'),
        isOptedOut: () => retry,
      });
      await handler(f.source as unknown as Message, { manualRetry: retry, forceReply: retry });
      assert.equal(lookups, 1);
      assert.deepEqual(f.sent, []);
      assert(!f.events.includes('delete original'));
    }
  }
});

test('conflicting X caption and panel adapters cannot override a positive label in automatic delivery', async () => {
  for (const panelSensitive of [false, true]) {
    const f = fixture();
    f.source.content = 'https://x.com/user/status/1';
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      lookupTweet: async () => ({ ...JAPANESE, sensitivity: panelSensitive ? 'sensitive' : 'clear' }),
      translateTweet: async () => ({ ...JAPANESE, sensitivity: panelSensitive ? 'clear' : 'sensitive' }),
      verifyPreview: forbidden.forbid('sensitive content must not reach a fixer'),
    })(f.source as unknown as Message);
    assert.equal(f.sent.length, 0);
    assert(!f.events.includes('delete original'));
  }
});

test('clear and unknown X metadata retain native fallback policy and carry the label to recovery', async () => {
  for (const sensitivity of ['clear', 'unknown'] as const) {
    const f = fixture();
    f.source.content = 'https://x.com/user/status/1';
    let checks = 0;
    const labels: unknown[] = [], urls: string[] = [];
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      lookupTweetStatus: async () => ({ post: null, translation: null, sensitivity }),
      verifyPreview: async (_message, expected) => {
        checks++;
        labels.push(expected[0].sensitivity);
        urls.push(expected[0].url);
        return { ok: checks > 1, missing: checks > 1 ? [] : [...expected], videoMetadata: false };
      },
    })(f.source as unknown as Message);
    assert.equal(checks, 2);
    assert.deepEqual(labels, [sensitivity, sensitivity]);
    assert(urls[1].includes('vxtwitter.com'));
    assert(f.events.includes('delete original'));
    assert(!f.replacement.content.includes('verified safe'));
  }
});

test('Instagram shows the caption-free gallery without any caption when X translation is disabled', async () => {
  const f = fixture();
  f.source.content = 'https://www.instagram.com/p/DdFwAIqgncQ/';
  const requests: string[] = [];
  const options = {
    platforms: ['instagram'] as const,
    // No provider media addresses, so no block: the gallery card is the whole post.
    lookupInstagram: async (sourceUrl: string) => {
      requests.push(sourceUrl);
      return { sourceUrl, shortcode: 'DdFwAIqgncQ', username: 'bustervro', mediaTypes: ['GraphImage'] };
    },
    verifyPreview: async () => ({ ok: true, missing: [], videoMetadata: false }),
  };
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, options)(f.source as unknown as Message);
  assert.deepEqual(requests, [f.source.content]);
  assert.equal(f.sent[0].content, `${QUOTED_CREDIT}\nhttps://g.oginstagram.com/p/DdFwAIqgncQ/`);
  assert.equal(f.sent[0].embeds, undefined);
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
  assert.ok(f.events.includes('delete original'));
});

test('replacement preserves an explicit source user mention as a notification recipient', async () => {
  const f = fixture();
  f.source.content = `<@${OTHER_MENTION_ID}> https://x.com/user/status/1`;
  f.source.mentions.users.set(OTHER_MENTION_ID, { id: OTHER_MENTION_ID });
  await f.run();
  assert(f.sent[0].content!.includes(`<@${OTHER_MENTION_ID}>`));
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID, OTHER_MENTION_ID], roles: [], repliedUser: false });
  assert(f.events.includes('delete original'));
});

test('Shared by notifies the source author without a self-tag while unresolved mentions stay disabled', async () => {
  const f = fixture();
  await f.run();
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  assert.equal(f.sent[0].content,
    `${QUOTED_CREDIT}\n> Look\nhttps://fixupx.com/user/status/1#part @everyone <@&999> <@888>`);
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
  assert.equal(f.sent[0].nonce, f.source.id);
  assert.equal(f.sent[0].enforceNonce, true);
  assert.equal(f.sent[0].reply, undefined);
  assert.equal(f.sent[0].embeds, undefined);
  assert.equal(f.sent[0].flags, undefined);
});

test('reply presentation shows the actual referenced text beneath both authors without a jump link', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'This is the message I meant.' });
  await f.run();
  assert.deepEqual(f.sent[0].content!.split('\n').slice(0, 2), [
    `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`, '-# *This is the message I meant.*',
  ]);
  assert.equal(f.referenceLookup.calls, 1);
  assert(!f.sent[0].content!.includes('discord.com/channels/'));
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
});

test('reply excerpts collapse whitespace, escape formatting and neutralize links without adding previews', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID },
    content: 'First\n\t**bold** _literal_ @everyone <@444444444444444444> https://instagram.com/p/ParentOnly/ www.example.com  last' });
  await f.run();
  const excerpt = f.sent[0].content!.split('\n')[1];
  assert(excerpt.startsWith('-# *First \\*\\*bold\\*\\* \\_literal\\_'));
  assert(excerpt.endsWith('[link] [link] last*'));
  assert(!f.sent[0].content!.includes('ParentOnly'));
  assert(!f.sent[0].content!.includes('www.example.com'));
  assert.equal(f.replacement.embeds.length, 1, 'Only the source share produces a preview');
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
});

test('reply excerpts never expose closed, unclosed or escaped-closing spoiler content', async () => {
  for (const [content, expected] of [
    ['Before ||private https://x.com/hidden/status/99|| after', '-# *Before [spoiler] after*'],
    ['Before ||private without a closing delimiter', '-# *Before [spoiler]*'],
    ['Before ||private \\|| still private|| after', '-# *Before [spoiler] after*'],
  ]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content });
    await f.run();
    assert.equal(f.sent[0].content!.split('\n')[1], expected);
    assert(!f.sent[0].content!.includes('private'));
    assert(!f.sent[0].content!.includes('/hidden/'));
  }
});

test('link-only parents use displayed embed text then title or a short fallback', async () => {
  for (const scenario of [
    { embeds: [{ description: 'A helpful caption.', title: 'Less useful title' }], expected: 'A helpful caption.' },
    { embeds: [{ title: 'A helpful title.' }], expected: 'A helpful title.' },
    { embeds: [{}, { description: 'The first readable card.' }], expected: 'The first readable card.' },
    { embeds: [], expected: 'Shared a link.' },
    { embeds: [{ description: 'Suppressed private metadata.' }], suppressed: true, expected: 'Shared a link.' },
  ]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'https://instagram.com/p/ParentOnly/',
      embeds: scenario.embeds, flags: new MessageFlagsBitField(scenario.suppressed ? MessageFlags.SuppressEmbeds : 0) });
    await f.run();
    assert.equal(f.sent[0].content!.split('\n')[1], `-# *${scenario.expected}*`);
    assert(!f.sent[0].content!.includes('ParentOnly'));
    assert(!f.sent[0].content!.includes('Suppressed private metadata'));
  }
});

test('parent preview punctuation is readable without exposing its Markdown escape backslashes', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'https://x.com/parent/status/2',
    embeds: [{ description: 'After its release \\(Early 2021\\) this still matters\\.' }] });
  await f.run();
  const excerpt = f.sent[0].content!.split('\n')[1];
  assert.equal(excerpt, '-# *After its release (Early 2021) this still matters.*');
  assert(!excerpt.includes('\\'));
});

test('many parent links followed by text finish promptly and do not select an embed fallback', { timeout: 1000 }, async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID },
    content: 'https://example.com/parent '.repeat(28) + 'This is meaningful text after the links.',
    embeds: [{ description: 'An embed fallback must not replace real parent text.' }] });
  await f.run();
  const excerpt = f.sent[0].content!.split('\n')[1];
  assert(excerpt.startsWith('-# *[link] [link]'));
  assert(excerpt.endsWith('…*'));
  assert(!excerpt.includes('embed fallback'));
  assert(!f.sent[0].content!.includes('example.com/parent'));
});

test('embed descriptions pass through the same spoiler and URL protection as message text', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'https://instagram.com/p/ParentOnly/',
    embeds: [{ description: '**Caption** ||private|| https://example.com/private-preview' }] });
  await f.run();
  assert.equal(f.sent[0].content!.split('\n')[1], '-# *\\*\\*Caption\\*\\* [spoiler] [link]*');
  assert(!f.sent[0].content!.includes('private'));
});

test('a reply to a Linky block quotes the sharer or the post, and names the sharer', async () => {
  const words = '**Ada** @ada\n-# Replying to @bob\nHello *there*\n-# ♥ 5 · 👁 12';
  const oldWords = '**Ada** @ada [Post](<https://x.com/ada/status/20>)\nHello *there*';
  const text = (content: string) => ({ type: ComponentType.TextDisplay, content });
  const quote = async (lead: string, first: object, authorId = LINKY_ID, accent_color = 0x637dff, row?: object) => {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID, guildId: f.source.guildId,
      author: { id: authorId }, content: '', flags: new MessageFlagsBitField(MessageFlags.IsComponentsV2),
      components: [...(lead ? [text(lead)] : []), { type: ComponentType.Container, accent_color, components: [first] }, ...(row ? [row] : [])].map(component => ({ toJSON: () => component })) });
    await f.run();
    return f.sent[0].content!.split('\n').slice(0, 2);
  };
  const credit = `> **Shared by <@${PARENT_AUTHOR_ID}>**`, by = `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`;
  assert.deepEqual(await quote(credit, text(words)), [by, '-# *Hello \\*there\\**']);
  assert.deepEqual(await quote(credit, { type: ComponentType.Section, components: [text(words)] }), [by, '-# *Hello \\*there\\**']);
  assert.deepEqual(await quote(`${credit}\nLook here`, text(words)), [by, '-# *Look here*'], 'the sharer\'s words come first');
  assert.deepEqual(await quote(credit, text(oldWords)), [by, '-# *Hello \\*there\\**'], 'a block from an earlier version');
  assert.deepEqual(await quote(credit, text(words), LINKY_ID, 0x1185fe), [by, '-# *Hello \\*there\\**'], 'a Bluesky block');
  assert.deepEqual(await quote(credit, text('**Some other**\npanel'), LINKY_ID, 0xff0069), [by, '-# *Original message unavailable.*']);
  const button = (id: string) => ({ type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, style: 2, label: 'Shared by Ada', custom_id: `linky:shared-by:${id}`, disabled: true }] });
  assert.deepEqual(await quote('', text('**u/ada** in r/test\n### A title\nBody'), LINKY_ID, 0xff4500, button(PARENT_AUTHOR_ID)), [by, '-# *A title Body*'], 'a Reddit block');
  assert.deepEqual(await quote('', text(words), LINKY_ID, 0x637dff, button(PARENT_AUTHOR_ID)), [by, '-# *Hello \\*there\\**'], 'the credit button names the sharer');
  assert.deepEqual(await quote('Look here', text(words), LINKY_ID, 0x637dff, button(PARENT_AUTHOR_ID)), [by, '-# *Look here*']);
  const [named] = await quote(`> **Shared by <@${OTHER_MENTION_ID}>**\nhi`, text(words), LINKY_ID, 0x637dff, button(PARENT_AUTHOR_ID));
  assert.equal(named, by, 'words that imitate a credit line do not name someone else');
  assert.deepEqual(await quote('', text(words), '666666666666666666', 0x637dff, button(PARENT_AUTHOR_ID)), [`${QUOTED_CREDIT} (reply to <@666666666666666666>)`, '-# *Original message unavailable.*'], 'only this bot\'s buttons count');
  assert.deepEqual(await quote(credit, text(words), '666666666666666666'), [`${QUOTED_CREDIT} (reply to <@666666666666666666>)`, '-# *Original message unavailable.*'],
    'another bot\'s copy of the credit is not trusted');
});

test('a reply to a Linky card names the sharer from its button, not from words that imitate a credit line', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID, guildId: f.source.guildId,
    author: { id: LINKY_ID }, content: `> **Shared by <@${OTHER_MENTION_ID}>**\nhi`, embeds: [{ title: 'Card' }],
    components: [{ toJSON: () => ({ type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, style: 2,
      label: 'Shared by Ada', custom_id: `linky:shared-by:${PARENT_AUTHOR_ID}`, disabled: true }] }) }] });
  await f.run();
  assert.equal(f.sent[0].content!.split('\n')[0], `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`);
});

test('a reply quote shows a masked link as its words, never as leftover brackets', async () => {
  const quote = async (content: string, embeds: { title?: string; description?: string }[] = []) => {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content, embeds });
    await f.run();
    return f.sent[0].content!.split('\n')[1];
  };
  const link = 'https://example.com/a/page';
  const cut = `[${link}](${link.slice(0, -2)}...`;
  assert.equal(await quote(`Read [the guide](${link}) first`), '-# *Read the guide first*');
  assert.equal(await quote(`Read [the guide](<${link}> "A title") first`), '-# *Read the guide first*');
  assert.equal(await quote(`See [${link}](${link}) today`), '-# *See [link] today*');
  assert.equal(await quote(`[Notes](${link}) and [${link}](${link})`), '-# *Notes and [link]*');
  assert.equal(await quote(`Some words ${cut}`), '-# *Some words [link]...*', 'a preview cut inside the address');
  assert.equal(await quote(`Some [words](<${link.slice(0, -2)}...`), '-# *Some words...*');
  assert.equal(await quote(`Some [words](${link} "A ti...`), '-# *Some words*');
  for (const joined of [`[https:]\\(${link})//example.org/hidden`, `[[https:](${link})](${link})//example.org/hidden`,
    `https:[//example.org/hidden]\\(${link})`]) {
    const line = await quote(`Words ${joined}`);
    assert(!line.includes('://') && !line.includes('example'), `removing brackets must not build an address: ${line}`);
  }
  assert.equal(await quote(link, [{ title: 'A post title', description: cut }]), '-# *A post title*');
  assert.equal(await quote(link, [{ title: link, description: cut }]), '-# *Shared a link.*');
  assert.equal(await quote(link, [{ description: cut }, { description: 'A second card.' }]), '-# *A second card.*');
  assert.equal(await quote('', [{ description: cut }]), '-# *Shared a link.*');
  for (const blank of [' ', '\u2800', '\u200b', '\u034f', '.']) {
    assert.equal(await quote(`[${blank}](${link})`), '-# *Shared a link.*', 'a link hidden behind an empty label');
  }
  assert.equal(await quote(`[a] (b) [c](d) ${link}`), '-# *[a] (b) [c](d) [link]*', 'other brackets stay');
});

test('attachment-only and empty parents have useful excerpts without copying files', async () => {
  for (const attached of [true, false]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: '',
      attachments: new Collection(attached ? [['photo', makeAttachment()]] : []) });
    await f.run();
    assert.equal(f.sent[0].content!.split('\n')[1], attached ? '-# *Shared an attachment.*' : '-# *Original message unavailable.*');
    assert.deepEqual(f.sent[0].files, []);
  }
});

test('a nested Linky reply quotes its actual body once and keeps persisted human ownership', async () => {
  for (const suffix of [` (reply to <@${OTHER_MENTION_ID}>)`, ' (reply)']) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: LINKY_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: LINKY_ID, bot: true }, webhookId: null,
      content: `> **Shared by <@${OTHER_MENTION_ID}>**${suffix}\n-# *Older context that must not repeat.*\n` +
        '> Actual parent caption.\nhttps://fixupx.com/user/status/2' });
    const record: RepostRecord = { guildId: f.source.guildId, channelId: CHANNEL_ID, sourceId: '333333333333333333',
      replacementId: PARENT_MESSAGE_ID, authorId: PARENT_AUTHOR_ID, mode: 'replace' };
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { findRepost: () => record })(f.source as unknown as Message);
    assert.deepEqual(f.sent[0].content!.split('\n').slice(0, 2), [
      `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`, '-# *Actual parent caption. [link]*',
    ]);
    assert.equal(f.referenceLookup.calls, 1);
    assert(!f.sent[0].content!.includes('Older context'));
  }
});

test('legacy Linky reply headers do not discard subtext written by the original sharer', async () => {
  for (const suffix of [
    ' (reply to https://discord.com/channels/1/2/3)',
    ` (reply to <@${OTHER_MENTION_ID}> · [message](https://discord.com/channels/1/2/3))`,
  ]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: LINKY_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: LINKY_ID, bot: true }, webhookId: null,
      content: `> **Shared by <@${PARENT_AUTHOR_ID}>**${suffix}\n-# *user-written subtext*\nhttps://fixupx.com/user/status/2` });
    await f.run();
    const excerpt = f.sent[0].content!.split('\n')[1];
    assert(excerpt.includes('user-written subtext'));
    assert(excerpt.includes('\\*user-written subtext\\*'));
    assert(!excerpt.includes('Shared by'));
    assert(!excerpt.includes('discord.com/channels/'));
  }
});

test('known attribution survives failed or mismatched reference fetches without exposing unrelated text', async () => {
  for (const mismatch of ['unavailable', 'message', 'channel', 'guild'] as const) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
    f.referenceLookup.fetch = async () => {
      if (mismatch === 'unavailable') throw { code: 50013 };
      return { id: mismatch === 'message' ? f.source.id : PARENT_MESSAGE_ID,
        channelId: mismatch === 'channel' ? SECOND_CHANNEL_ID : CHANNEL_ID,
        guildId: mismatch === 'guild' ? '887654321098765432' : f.source.guildId,
        author: { id: OTHER_MENTION_ID }, content: 'Private unrelated text.' };
    };
    await f.run();
    assert.deepEqual(f.sent[0].content!.split('\n').slice(0, 2), [
      `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`, '-# *Original message unavailable.*',
    ]);
    assert(!f.sent[0].content!.includes('Private unrelated text'));
  }
});

test('retains reply context in attribution without replying to the original', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: 'parent-1' };
  await f.run();
  assert.ok(f.sent[0].content?.startsWith(`${QUOTED_CREDIT} (reply)\n-# *Original message unavailable.*`));
  assert.ok(f.sent[0].content?.includes('\n> Look\nhttps://fixupx.com/'));
  assert.equal(f.sent[0].reply, undefined);
});

test('reference lookup attributes the parent author instead of the sharer or another mentioned user', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.source.content = `<@${OTHER_MENTION_ID}> Look https://x.com/user/status/1`;
  f.source.mentions.users.set(OTHER_MENTION_ID, { id: OTHER_MENTION_ID });
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID } });
  await f.run();
  assert.equal(f.referenceLookup.calls, 1);
  assert.equal(f.sent[0].content!.split('\n')[0], `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`);
  assert(f.sent[0].content!.includes(`<@${OTHER_MENTION_ID}> Look`));
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID, OTHER_MENTION_ID], roles: [], repliedUser: false });
  assert.equal(f.sent[0].reply, undefined);
  assert(f.events.includes('delete original'));
});

test('Discord’s known repliedUser author still fetches the excerpt without using arbitrary mentions', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
  f.source.mentions.users.set(OTHER_MENTION_ID, { id: OTHER_MENTION_ID });
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'The actual parent text.' });
  await f.run();
  assert.equal(f.referenceLookup.calls, 1);
  assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *The actual parent text.*`));
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
});

test('replying to a persisted Linky repost credits its original human author instead of Linky', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.source.mentions.repliedUser = { id: LINKY_ID };
  f.source.guild.members.me.id = LINKY_ID;
  const record: RepostRecord = { guildId: f.source.guildId, channelId: CHANNEL_ID,
    sourceId: '333333333333333333', replacementId: PARENT_MESSAGE_ID, authorId: PARENT_AUTHOR_ID, mode: 'replace' };
  const options = { findRepost: (replacementId: string) => {
    assert.equal(replacementId, PARENT_MESSAGE_ID); return record;
  } };
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, options)(f.source as unknown as Message);
  assert.equal(f.sent[0].content!.split('\n')[0], `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`);
  assert.equal(f.sent[0].content!.split('\n')[1], '-# *Original message unavailable.*');
  assert.equal(f.referenceLookup.calls, 1);
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
});

test('persisted cross-channel ownership retains attribution without copying another channel’s text', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID, channelId: SECOND_CHANNEL_ID };
  const record: RepostRecord = { guildId: f.source.guildId, channelId: SECOND_CHANNEL_ID,
    sourceId: '333333333333333333', replacementId: PARENT_MESSAGE_ID, authorId: PARENT_AUTHOR_ID, mode: 'reply' };
  f.referenceLookup.fetch = forbid('A cross-channel parent must not be fetched for an excerpt');
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { findRepost: () => record })(f.source as unknown as Message);
  assert.equal(f.referenceLookup.calls, 0);
  assert.equal(f.sent[0].content!.split('\n')[0], `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`);
  assert.equal(f.sent[0].content!.split('\n')[1], '-# *Original message unavailable.*');
});

test('mismatched or invalid persisted parent records never replace the known real author', async () => {
  for (const mismatch of ['message', 'channel', 'guild', 'invalid-author', 'self-author'] as const) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: OTHER_MENTION_ID };
    const record: RepostRecord = {
      guildId: mismatch === 'guild' ? '887654321098765432' : f.source.guildId,
      channelId: mismatch === 'channel' ? SECOND_CHANNEL_ID : CHANNEL_ID,
      sourceId: '333333333333333333', replacementId: mismatch === 'message' ? f.source.id : PARENT_MESSAGE_ID,
      authorId: mismatch === 'invalid-author' ? 'not-an-id' : mismatch === 'self-author' ? LINKY_ID : PARENT_AUTHOR_ID,
      mode: 'replace',
    };
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { findRepost: () => record })(f.source as unknown as Message);
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply to <@${OTHER_MENTION_ID}>)\n-# *`), mismatch);
    assert.equal(f.referenceLookup.calls, 1);
  }
});

test('ordinary human replies remain attributed to that human when no ownership record exists', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { findRepost: () => undefined })(f.source as unknown as Message);
  assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *`));
  assert.equal(f.referenceLookup.calls, 1);
});

test('an older same-bot repost recovers only its anchored original-author header', async () => {
  for (const suffix of ['', ` (reply to <@${OTHER_MENTION_ID}> · [message](https://discord.com/channels/1/2/3))`]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: LINKY_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: LINKY_ID, bot: true }, webhookId: null,
      content: `> **Shared by <@${PARENT_AUTHOR_ID}>**${suffix}\nhttps://fixupx.com/user/status/1` });
    await f.run();
    assert.equal(f.referenceLookup.calls, 1);
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *`));
    assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
  }
});

test('unknown self-bot output and untrusted header positions never invent a reply author', async () => {
  for (const content of [
    'Linky could not confirm a preview.', `Ordinary text\n> **Shared by <@${PARENT_AUTHOR_ID}>**\nA link`,
    `\`\`\`\n> **Shared by <@${PARENT_AUTHOR_ID}>**\n\`\`\``, '> **Shared by <@invalid>**\nA link',
    `> **Shared by <@${PARENT_AUTHOR_ID}>**`, `> **Shared by <@${PARENT_AUTHOR_ID}>** unrelated suffix\nA link`,
  ]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: LINKY_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: LINKY_ID, bot: true }, content });
    await f.run();
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *`), content);
  }
});

test('a quoted Linky-style header cannot override a human, another bot or a webhook author', async () => {
  for (const kind of ['human', 'other-bot', 'webhook'] as const) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID, guildId: f.source.guildId,
      author: { id: kind === 'webhook' ? LINKY_ID : OTHER_MENTION_ID, bot: kind !== 'human' },
      ...(kind === 'webhook' ? { webhookId: '222222222222222222' } : {}),
      content: `> **Shared by <@${PARENT_AUTHOR_ID}>**\nhttps://fixupx.com/user/status/1` });
    await f.run();
    assert(f.sent[0].content!.startsWith(kind === 'webhook' ? `${QUOTED_CREDIT} (reply)\n-# *` :
      `${QUOTED_CREDIT} (reply to <@${OTHER_MENTION_ID}>)\n-# *`), kind);
  }
});

test('legacy header recovery rejects a fetched parent with the wrong identity', async () => {
  for (const mismatch of ['message', 'channel', 'guild'] as const) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: LINKY_ID };
    f.referenceLookup.fetch = async () => ({ id: mismatch === 'message' ? f.source.id : PARENT_MESSAGE_ID,
      channelId: mismatch === 'channel' ? SECOND_CHANNEL_ID : CHANNEL_ID,
      guildId: mismatch === 'guild' ? '887654321098765432' : f.source.guildId, author: { id: LINKY_ID, bot: true },
      content: `> **Shared by <@${PARENT_AUTHOR_ID}>**\nhttps://fixupx.com/user/status/1` });
    await f.run();
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *`), mismatch);
  }
});

test('reply mode notifies the sharer while keeping parent attribution quiet', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
    guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID } });
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages);
  f.source.deletable = false;
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => ({ mode: 'reply' }),
  })(f.source as unknown as Message);
  assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *`));
  assert.deepEqual(f.sent[0].reply, { messageReference: f.source.id, failIfNotExists: true });
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
  assert(!f.events.includes('delete original'));
});

test('deleted or inaccessible references show an unavailable excerpt and continue fixing the source', async () => {
  for (const code of [10008, 50001, 50013]) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => { throw { code }; };
    await f.run();
    assert.equal(f.referenceLookup.calls, 1);
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *`));
    assert(f.sent[0].content!.includes('https://fixupx.com/user/status/1'));
    assert(f.events.includes('delete original'));
  }
});

test('a stalled reference lookup times out after 1500ms and contains a late rejection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  let rejectReference!: (reason: Error) => void;
  f.referenceLookup.fetch = () => new Promise((_resolve, reject) => { rejectReference = reject; });
  const run = f.run();
  assert.equal(f.referenceLookup.calls, 1);
  t.mock.timers.tick(1499);
  assert.equal(f.sent.length, 0);
  t.mock.timers.tick(1);
  await run;
  assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *`));
  assert(f.events.includes('delete original'));
  rejectReference(new Error('The timed-out reference request failed later'));
  await new Promise<void>(resolve => { setImmediate(resolve); });
  assert.equal(f.sent.length, 1);
  assert.equal(f.events.filter(event => event === 'delete original').length, 1);
});

test('a message without a reference never fetches or invents a parent author', async () => {
  const f = fixture();
  f.source.mentions.users.set(OTHER_MENTION_ID, { id: OTHER_MENTION_ID });
  f.referenceLookup.fetch = forbid('No parent reference was supplied');
  await f.run();
  assert.equal(f.referenceLookup.calls, 0);
  assert.equal(f.sent[0].content!.split('\n')[0], QUOTED_CREDIT);
});

test('cross-channel references without known ownership never copy text or fetch another channel', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID, channelId: SECOND_CHANNEL_ID, guildId: f.source.guildId };
  f.referenceLookup.fetch = forbid('The original channel may be private to readers here');
  await f.run();
  assert.equal(f.referenceLookup.calls, 0);
  assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *Original message unavailable.*`));
});

test('mismatched reference messages and invalid author IDs cannot supply attribution', async () => {
  for (const mismatch of ['message', 'channel', 'guild', 'author'] as const) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.referenceLookup.fetch = async () => ({
      id: mismatch === 'message' ? f.source.id : PARENT_MESSAGE_ID,
      channelId: mismatch === 'channel' ? SECOND_CHANNEL_ID : CHANNEL_ID,
      guildId: mismatch === 'guild' ? '887654321098765432' : f.source.guildId,
      author: { id: mismatch === 'author' ? 'not-a-discord-id' : PARENT_AUTHOR_ID },
    });
    await f.run();
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *`), mismatch);
  }
});

test('a declared cross-guild reference cannot provide a known or fetched parent author', async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID, guildId: '887654321098765432' };
  f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
  f.referenceLookup.fetch = forbid('Cross-guild author lookup is not allowed');
  await f.run();
  assert.equal(f.referenceLookup.calls, 0);
  assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply)\n-# *`));
});

for (const refresh of [false, true]) test(`a source edit during reference lookup cancels ${refresh ? 'refresh' : 'initial delivery'} before sending`, async () => {
  const f = fixture();
  f.source.type = MessageType.Reply;
  f.source.reference = { messageId: PARENT_MESSAGE_ID };
  let begin!: () => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  f.referenceLookup.fetch = async () => {
    begin(); await waiting;
    return { id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID, guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID } };
  };
  const run = f.handler(f.source as unknown as Message, { refresh });
  await reached(started, run, 'the reference lookup');
  f.source.content = 'An edited source https://x.com/user/status/2';
  f.source.editedTimestamp = Date.now();
  finish();
  assert.equal(await run, refresh ? 'retry' : undefined);
  assert.equal(f.sent.length, 0);
  assert(!f.events.includes('delete original'));
});

test('reply mode preserves the original, references it, and never notifies mentions', async () => {
  const f = fixture();
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages);
  f.source.deletable = false;
  const handler = createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => ({ mode: 'reply' }),
  });
  await handler(f.source as unknown as Message);
  await handler(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'fetch']);
  assert.deepEqual(f.sent[0].reply, { messageReference: f.source.id, failIfNotExists: true });
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
  assert.match(f.sent[0].content!, /https:\/\/fixupx\.com\/user\/status\/1/);
});

test('reply mode leaves source attachments in place without copying or Attach Files permission', async () => {
  const f = fixture();
  f.source.attachments.set('large-file', makeAttachment({ size: 50 * 1024 * 1024 }));
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.AttachFiles);
  await createLinkRepostHandler(CHANNEL_ID, f.log, forbid('Reply mode must not download original attachments'),
    { serverPreferences: () => ({ mode: 'reply' }) })(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'fetch']);
  assert.deepEqual(f.sent[0].files, []);
  assert.equal(f.source.attachments.size, 1);
});

test('replace mode with source attachments requires Attach Files before sending', async () => {
  const f = fixture();
  f.source.attachments.set('file', makeAttachment());
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.AttachFiles);
  // The handler catches copy failures, so count calls instead of failing inside the callback.
  let copies = 0;
  await createLinkRepostHandler(CHANNEL_ID, f.log, async attachment => {
    copies++;
    return new AttachmentBuilder(Buffer.from('x'), { name: attachment.name });
  })(f.source as unknown as Message);
  assert.equal(copies, 0);
  assert.deepEqual(f.events, []);
});

test('reply mode still requires access, history, embeds and the correct send permission', async () => {
  for (const permission of ['ViewChannel', 'ReadMessageHistory', 'EmbedLinks', 'SendMessagesInThreads'] as const) {
    const f = fixture();
    f.source.channel.isThread = () => true;
    f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits[permission]);
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => ({ mode: 'reply' }),
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, []);
  }
});

test('reply mode removes a stale reply when the source changes', async () => {
  const f = fixture();
  f.source.fetch = async () => { f.events.push('fetch'); f.source.content = 'Edited'; return f.source; };
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => ({ mode: 'reply' }),
  })(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete replacement']);
});

test('server platform choices take effect without overriding operator disables or channel scope', async () => {
  for (const [platforms, preferences, scoped, expected] of [
    [['instagram', 'x'], { platforms: { instagram: false } }, true, 'https://instagram.com/p/abc/ https://fixupx.com/a/status/1'],
    [['x'], { platforms: { instagram: true } }, true, 'https://instagram.com/p/abc/ https://fixupx.com/a/status/1'],
    [['instagram', 'x'], { mode: 'reply' }, false, undefined],
    [['instagram'], { platforms: { instagram: false } }, true, undefined],
  ] as const) {
    const f = fixture();
    f.source.content = 'https://instagram.com/p/abc/ https://x.com/a/status/1';
    await createLinkRepostHandler(scoped ? CHANNEL_ID : [], f.log, undefined, {
      platforms, serverPreferences: () => preferences,
    })(f.source as unknown as Message);
    assert.equal(f.sent[0]?.content, expected ? `${QUOTED_CREDIT}\n${expected}` : undefined);
  }
});

test('changing server preferences during translation or sending cancels the stale replacement', async () => {
  for (const stage of ['translation', 'send', 'fetch']) {
    const f = fixture();
    let preferences: ServerPreferences = {};
    const changed = () => { preferences = { mode: 'reply' }; };
    if (stage === 'send') {
      const send = f.source.channel.send;
      f.source.channel.send = async options => { const result = await send(options); changed(); return result; };
    }
    if (stage === 'fetch') {
      f.source.fetch = async () => { f.events.push('fetch'); changed(); return f.source; };
    }
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => preferences,
      translateTweet: async () => { if (stage === 'translation') changed(); return null; },
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, stage === 'translation' ? [] :
      stage === 'send' ? ['send', 'delete replacement'] : ['send', 'fetch', 'delete replacement']);
  }
});

test('a server can disable translation while retaining plain link fixing', async () => {
  const f = fixture();
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => ({ translateTweets: false }),
    translateTweet: forbid('Translation was disabled for this server'),
  })(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  assert.equal(f.sent[0].embeds, undefined);
});

for (const mode of ['replace', 'reply'] as const) {
  test(`YouTube sends the native video before attaching statistics controls in ${mode} mode`, async () => {
    const f = fixture();
    f.source.content = `https://youtu.be/${YOUTUBE_ID}?si=tracking&t=1m30s`;
    let cards: APIEmbed[] = [];
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => ({ mode }),
      lookupYouTube: async ids => { assert.deepEqual(ids, [YOUTUBE_ID]); return new Map([[YOUTUBE_ID, YOUTUBE_STATS]]); },
      publishYouTube: async (_message, value) => {
        f.events.push('stats'); cards = value;
        return { remove: async () => { f.events.push('delete stats'); } };
      },
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, ['send', 'stats', 'fetch', ...(mode === 'replace' ? ['delete original'] : [])]);
    assert.equal(f.sent[0].content, `${QUOTED_CREDIT}\nhttps://www.youtube.com/watch?v=${YOUTUBE_ID}&t=90`);
    assert.equal(f.sent[0].embeds, undefined);
    assert.deepEqual(cards[0].fields, [
      { name: 'Views', value: '**12**', inline: true },
      { name: 'Likes', value: '**0**', inline: true },
      { name: 'Comments', value: '**3**', inline: true },
      { name: 'Top comment', value: 'A useful video.\n\nBy Viewer', inline: false },
    ]);
    assert.equal(cards[0].url, `https://www.youtube.com/watch?v=${YOUTUBE_ID}&t=90`);
  });
}

test('YouTube leaves its original alone when lookup or durable publication fails', async () => {
  for (const failure of ['lookup', 'empty', 'publish']) {
    const f = fixture(); f.source.content = `https://www.youtube.com/watch?v=${YOUTUBE_ID}`;
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      lookupYouTube: async () => {
        if (failure === 'lookup') throw new Error('Unavailable');
        return failure === 'empty' ? new Map() : new Map([[YOUTUBE_ID, YOUTUBE_STATS]]);
      },
      publishYouTube: async () => null,
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, failure === 'publish' ? ['send', 'delete replacement'] : []);
  }
});

test('YouTube outage does not prevent Instagram replacement in a mixed message', async () => {
  const f = fixture(); f.source.content = `https://instagram.com/reel/abc/ https://youtu.be/${YOUTUBE_ID}?si=test`;
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    lookupYouTube: async () => new Map(), publishYouTube: forbid('No statistics are available'),
  })(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  assert.equal(f.sent[0].content, `${QUOTED_CREDIT}\nhttps://g.oginstagram.com/p/abc/ https://youtu.be/${YOUTUBE_ID}?si=test`);
});

test('hidden, disabled, inaccessible or unconfigured YouTube links make no API request', async () => {
  for (const kind of ['suppressed', 'angle', 'code', 'spoiler', 'platform', 'permission', 'scope']) {
    const f = fixture(); const url = `https://youtu.be/${YOUTUBE_ID}`;
    f.source.content = kind === 'angle' ? `<${url}>` : kind === 'code' ? `\`${url}\`` : kind === 'spoiler' ? `||${url}||` : url;
    if (kind === 'suppressed') f.source.flags.add(MessageFlags.SuppressEmbeds);
    if (kind === 'permission') f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.EmbedLinks);
    await createLinkRepostHandler(kind === 'scope' ? [] : CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => kind === 'platform' ? { platforms: { youtube: false } } : {},
      lookupYouTube: forbid('YouTube lookup is not permitted'),
      publishYouTube: forbid('YouTube publication is not permitted'),
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, []);
  }
});

test('source edits, deletion and scope changes remove the stale video and its statistics controls', async () => {
  for (const change of ['edit', 'delete', 'scope']) {
    const f = fixture(); f.source.content = `https://youtu.be/${YOUTUBE_ID}`;
    let enabled = true;
    if (change === 'delete') f.source.fetch = async () => {
      f.events.push('fetch'); throw Object.assign(new Error('Unknown message'), { code: 10008 });
    };
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverEnabled: () => enabled,
      lookupYouTube: async () => new Map([[YOUTUBE_ID, YOUTUBE_STATS]]),
      publishYouTube: async () => {
        if (change === 'edit') f.source.content = 'Edited while posting';
        if (change === 'scope') enabled = false;
        return { remove: async () => { f.events.push('delete stats'); } };
      },
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, ['send', 'fetch', 'delete stats', 'delete replacement'], change);
  }
});

test('a long YouTube message still gets details without consuming its content budget', async () => {
  const f = fixture(); f.source.content = 'a'.repeat(1850) + ` https://youtu.be/${YOUTUBE_ID}`;
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    lookupYouTube: async () => new Map([[YOUTUBE_ID, YOUTUBE_STATS]]),
    publishYouTube: async () => {
      f.events.push('stats'); return { remove: async () => { f.events.push('delete stats'); } };
    },
  })(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'stats', 'fetch', 'delete original']);
  assert(f.sent[0].content!.includes('a'.repeat(1850)));
});

test('statistics for multiple YouTube videos retain the native link order and video URLs', async () => {
  const f = fixture(); const ids = [YOUTUBE_ID, 'abcdefghijk', '0123456789_'];
  f.source.content = ids.map(id => `https://youtu.be/${id}`).join('\n');
  let cards: APIEmbed[] = [];
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    lookupYouTube: async () => new Map(ids.map(id => [id, YOUTUBE_STATS])),
    publishYouTube: async (_message, values) => { cards = values; return { remove: async () => {} }; },
  })(f.source as unknown as Message);
  assert.deepEqual(cards.map(card => card.url), ids.map(id => `https://www.youtube.com/watch?v=${id}`));
  assert.equal(f.sent[0].embeds, undefined);
  assert(!f.sent[0].content?.includes('Top comment'));
});

test('one handler processes two exact channels in different guilds and ignores unrelated channels', async () => {
  const first = fixture();
  const second = fixture();
  second.source.id = '223456789012345679';
  second.source.channelId = SECOND_CHANNEL_ID;
  second.source.guildId = '887654321098765432';
  second.source.type = MessageType.Reply;
  second.source.reference = { messageId: 'parent-2' };
  const unrelated = fixture();
  unrelated.source.id = '323456789012345679';
  unrelated.source.channelId = '323456789012345678';
  const handler = createLinkRepostHandler([CHANNEL_ID, SECOND_CHANNEL_ID], first.log);

  await handler(first.source as unknown as Message);
  await handler(second.source as unknown as Message);
  await handler(unrelated.source as unknown as Message);

  assert.deepEqual(first.events, ['send', 'fetch', 'delete original']);
  assert.deepEqual(second.events, ['send', 'fetch', 'delete original']);
  assert.deepEqual(unrelated.events, []);
  assert.ok(second.sent[0].content?.startsWith(`${QUOTED_CREDIT} (reply)\n-# *Original message unavailable.*`));
});

test('both configured channels use the same quoted layout', async () => {
  const first = fixture();
  const second = fixture();
  second.source.id = '223456789012345679';
  second.source.channelId = SECOND_CHANNEL_ID;
  second.source.guildId = '887654321098765432';
  const handler = createLinkRepostHandler([CHANNEL_ID, SECOND_CHANNEL_ID], first.log);
  await handler(first.source as unknown as Message);
  await handler(second.source as unknown as Message);
  assert.equal(first.sent[0].content, second.sent[0].content);
  assert.ok(first.sent[0].content?.startsWith(`${QUOTED_CREDIT}\n> Look\n`));
  assert.deepEqual(first.sent[0].allowedMentions, second.sent[0].allowedMentions);
});

test('server scope includes new channels and isolates other servers', async () => {
  const first = fixture();
  const handler = createLinkRepostHandler([], first.log, undefined, { serverIds: [first.source.guildId] });
  await handler(first.source as unknown as Message);

  // This channel was never supplied to the handler, including at construction.
  const added = fixture();
  added.source.id = '223456789012345679';
  added.source.channelId = SECOND_CHANNEL_ID;
  await handler(added.source as unknown as Message);

  const unrelated = fixture();
  unrelated.source.id = '323456789012345679';
  unrelated.source.guildId = '887654321098765432';
  await handler(unrelated.source as unknown as Message);
  assert.deepEqual(first.events, ['send', 'fetch', 'delete original']);
  assert.deepEqual(added.events, ['send', 'fetch', 'delete original']);
  assert.deepEqual(unrelated.events, []);
});

test('server scope preserves exact channel opt-ins in other servers', async () => {
  const server = fixture();
  const exact = fixture();
  exact.source.id = '223456789012345679';
  exact.source.channelId = SECOND_CHANNEL_ID;
  exact.source.guildId = '887654321098765432';
  const handler = createLinkRepostHandler([SECOND_CHANNEL_ID], server.log, undefined,
    { serverIds: [server.source.guildId] });
  await handler(server.source as unknown as Message);
  await handler(exact.source as unknown as Message);
  assert.deepEqual(server.events, ['send', 'fetch', 'delete original']);
  assert.deepEqual(exact.events, ['send', 'fetch', 'delete original']);
});

test('explicit server choices override legacy scopes without broadening other servers', async () => {
  for (const [channels, server, choice, expected] of [
    [[], false, undefined, false],
    [[CHANNEL_ID], false, undefined, true],
    [[], true, undefined, true],
    [[SECOND_CHANNEL_ID], false, undefined, false],
    [[CHANNEL_ID], true, false, false],
    [[], false, true, true],
  ] as const) {
    const f = fixture();
    await createLinkRepostHandler(channels, f.log, undefined, {
      serverIds: server ? [f.source.guildId] : [],
      serverEnabled: id => id === f.source.guildId ? choice : undefined,
    })(f.source as unknown as Message);
    assert.deepEqual(f.events, expected ? ['send', 'fetch', 'delete original'] : []);
  }
});

test('a running handler immediately respects setup changes in new channels and threads', async () => {
  let enabled: boolean | undefined;
  const first = fixture();
  const handler = createLinkRepostHandler([], first.log, undefined, { serverEnabled: () => enabled });
  await handler(first.source as unknown as Message);
  assert.deepEqual(first.events, []);
  enabled = true;
  first.source.channel.isThread = () => true;
  await handler(first.source as unknown as Message);
  assert.deepEqual(first.events, ['send', 'fetch', 'delete original']);
  enabled = false;
  const next = fixture();
  next.source.id = '223456789012345679';
  await handler(next.source as unknown as Message);
  assert.deepEqual(next.events, []);
});

test('server scope includes threads while enforcing thread permissions', async () => {
  for (const canSend of [true, false]) {
    const f = fixture();
    f.source.channelId = SECOND_CHANNEL_ID;
    f.source.channel.isThread = () => true;
    f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.SendMessages);
    if (!canSend) f.permissions.remove(PermissionFlagsBits.SendMessagesInThreads);
    await createLinkRepostHandler([], f.log, undefined, { serverIds: [f.source.guildId] })(
      f.source as unknown as Message);
    assert.deepEqual(f.events, canSend ? ['send', 'fetch', 'delete original'] : []);
  }
});

test('server IDs use the same strict parser with a distinct error label', () => {
  assert.deepEqual(parseDiscordIds(undefined, 'Server IDs'), []);
  assert.deepEqual(parseDiscordIds(` ${CHANNEL_ID}, ${CHANNEL_ID} `, 'Server IDs'), [CHANNEL_ID]);
  for (const invalid of ['*', 'all', '012345678901234567', '1234567890123456',
    '123456789012345678901', `${CHANNEL_ID},`, `${CHANNEL_ID},,${SECOND_CHANNEL_ID}`]) {
    assert.throws(() => parseDiscordIds(invalid, 'Server IDs'), /Server IDs must/);
  }
});

test('server scope still requires access, deletion and attachment permissions', async () => {
  for (const permission of ['ViewChannel', 'ManageMessages', 'AttachFiles'] as const) {
    const f = fixture();
    f.source.attachments.set('file-1', makeAttachment());
    f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits[permission]);
    await createLinkRepostHandler([], f.log, forbid('An inaccessible message must not download attachments.'),
      { serverIds: [f.source.guildId] })(f.source as unknown as Message);
    assert.deepEqual(f.events, []);
  }
});

test('direct messages are excluded even when scope IDs match', async () => {
  const f = fixture();
  f.source.inGuild = () => false;
  await createLinkRepostHandler([CHANNEL_ID], f.log, undefined, { serverIds: [f.source.guildId] })(
    f.source as unknown as Message);
  assert.deepEqual(f.events, []);
});

test('overlapping channel and server scopes produce only one repost', async () => {
  const f = fixture();
  const handler = createLinkRepostHandler([CHANNEL_ID], f.log, undefined,
    { serverIds: [f.source.guildId, f.source.guildId] });
  await Promise.all([handler(f.source as unknown as Message), handler(f.source as unknown as Message)]);
  await handler(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
});

test('the 2000-character limit includes credit and every quote prefix', async () => {
  const url = 'https://fixupx.com/a/status/1';
  const fixedText = `${QUOTED_CREDIT}\n> First line\n> \n${url}`;
  const padding = 'a'.repeat(2000 - fixedText.length);
  const fitting = fixture();
  fitting.source.content = `First line\n${padding}\nhttps://x.com/a/status/1`;
  await fitting.run();
  assert.deepEqual(fitting.events, ['send', 'fetch', 'delete original']);
  assert.equal(fitting.sent[0].content?.length, 2000);
  assert.equal(fitting.sent[0].content, `${QUOTED_CREDIT}\n> First line\n> ${padding}\n${url}`);

  const oversized = fixture();
  oversized.source.content = `First line\n${padding}a\nhttps://x.com/a/status/1`;
  await oversized.run();
  assert.deepEqual(oversized.events, []);
});

test('the escaped reply excerpt is included in the message-size limit', async () => {
  const fixed = 'https://fixupx.com/user/status/1';
  const attribution = `${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *A \\*literal\\* excerpt.*`;
  const padding = 'a'.repeat(2000 - `${attribution}\n> \n${fixed}`.length);
  for (const excess of ['', 'a']) {
    const f = fixture();
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'A *literal* excerpt.' });
    f.source.content = `${padding}${excess}\nhttps://x.com/user/status/1`;
    assert(formatLinkRepost(rewriteSocialLinks(f.source.content), AUTHOR_ID).length < 2000,
      'the same message would fit without the reply excerpt');
    await f.run();
    if (!excess) {
      assert.equal(f.sent[0].content!.length, 2000);
      assert(f.events.includes('delete original'));
    } else {
      assert.equal(f.sent.length, 0);
      assert(!f.events.includes('delete original'));
    }
  }
});

for (const [name, change] of Object.entries({
  'another channel': (f: ReturnType<typeof fixture>) => { f.source.channelId = 'other'; },
  'DM': (f: ReturnType<typeof fixture>) => { f.source.inGuild = () => false; },
  'bot': (f: ReturnType<typeof fixture>) => { f.source.author.bot = true; },
  'webhook': (f: ReturnType<typeof fixture>) => { f.source.webhookId = 'webhook-1'; },
  'partial': (f: ReturnType<typeof fixture>) => { f.source.partial = true; },
  'system message': (f: ReturnType<typeof fixture>) => { f.source.type = MessageType.ChannelPinnedMessage; },
  'poll': (f: ReturnType<typeof fixture>) => { f.source.poll = {}; },
  'sticker': (f: ReturnType<typeof fixture>) => { f.source.stickers.set('sticker-1', {}); },
  'forward': (f: ReturnType<typeof fixture>) => { f.source.messageSnapshots.set('snapshot-1', {}); },
  'components': (f: ReturnType<typeof fixture>) => { f.source.components.push({}); },
  'pinned message': (f: ReturnType<typeof fixture>) => { f.source.pinned = true; },
  'thread starter': (f: ReturnType<typeof fixture>) => { f.source.hasThread = true; },
  'voice message': (f: ReturnType<typeof fixture>) => { f.source.flags.add(MessageFlags.IsVoiceMessage); },
  'crossposted message': (f: ReturnType<typeof fixture>) => { f.source.flags.add(MessageFlags.Crossposted); },
  'ephemeral attachment': (f: ReturnType<typeof fixture>) => { f.source.attachments.set('file-1', makeAttachment({ ephemeral: true })); },
  'no matching link': (f: ReturnType<typeof fixture>) => { f.source.content = 'hello https://x.com.evil/a'; },
  'too much text': (f: ReturnType<typeof fixture>) => { f.source.content += 'a'.repeat(2000); },
  'too many bytes': (f: ReturnType<typeof fixture>) => { f.source.attachments.set('large', makeAttachment({ size: 26 * 1024 * 1024 })); },
  'not deletable': (f: ReturnType<typeof fixture>) => { f.source.deletable = false; },
})) {
  test(`keeps original without reposting: ${name}`, async () => {
    const f = fixture(); change(f); await f.run();
    assert.deepEqual(f.events, []);
  });
}

test('unset configuration disables all processing', async () => {
  const f = fixture();
  await createLinkRepostHandler(undefined, f.log)(f.source as unknown as Message);
  await createLinkRepostHandler([], f.log)(f.source as unknown as Message);
  assert.deepEqual(f.events, []);
});

test('a message is left alone when only a disabled platform matches', async () => {
  const disabled = fixture();
  disabled.source.content = 'Look https://instagram.com/p/DAbc123';
  await createLinkRepostHandler(CHANNEL_ID, disabled.log, undefined, { platforms: ['x', 'tiktok'] })(
    disabled.source as unknown as Message);
  assert.deepEqual(disabled.events, []);

  const enabled = fixture();
  enabled.source.content = 'Look https://instagram.com/p/DAbc123';
  await createLinkRepostHandler(CHANNEL_ID, enabled.log, undefined, { platforms: ['instagram'] })(
    enabled.source as unknown as Message);
  assert.deepEqual(enabled.events, ['send', 'fetch', 'delete original']);
  assert.equal(enabled.sent[0].content, `${QUOTED_CREDIT}\n> Look\nhttps://g.oginstagram.com/p/DAbc123/`);
});

for (const permission of ['ViewChannel', 'ReadMessageHistory', 'ManageMessages', 'SendMessages', 'EmbedLinks'] as const) {
  test(`missing ${permission} prevents a repost and deletion`, async () => {
    const f = fixture();
    f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits[permission]);
    await f.run(); assert.deepEqual(f.events, []);
  });
}

test('attachment permission is required only for messages with attachments', async () => {
  const f = fixture();
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.AttachFiles);
  f.source.attachments.set('file-1', makeAttachment());
  await f.run(); assert.deepEqual(f.events, []);
  f.source.attachments.clear();
  await f.run(); assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
});

test('exact thread ID uses SendMessagesInThreads and does not inherit parent scope', async () => {
  const f = fixture();
  f.source.channel.isThread = () => true;
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.SendMessages);
  await f.run(); assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  const denied = fixture();
  denied.source.channel.isThread = () => true;
  denied.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.SendMessagesInThreads);
  await denied.run(); assert.deepEqual(denied.events, []);
});

test('a failed send preserves the original and is contained', async () => {
  const f = fixture();
  f.source.channel.send = async () => { f.events.push('send failed'); throw new Error('Forbidden'); };
  await f.run(); assert.deepEqual(f.events, ['send failed']); assert.equal(f.logs.length, 1);
});

test('a failed deletion leaves the repost and suppresses repeated delivery', async () => {
  const f = fixture();
  f.source.delete = async () => { f.events.push('delete failed'); throw new Error('Forbidden'); };
  await f.run(); await f.run();
  assert.deepEqual(f.events, ['send', 'fetch', 'delete failed']);
});

test('concurrent delivery produces only one repost', async () => {
  const f = fixture();
  await Promise.all([f.run(), f.run(), f.run()]);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
});

test('an edit during copying preserves the newer original and removes the stale repost', async () => {
  const f = fixture();
  f.source.fetch = async () => { f.events.push('fetch'); f.source.content += ' new text'; return f.source; };
  await f.run(); assert.deepEqual(f.events, ['send', 'fetch', 'delete replacement']);
});

test('link warning flag updates do not discard an unchanged repost', async () => {
  const f = fixture();
  const originalContent = f.source.content;
  f.source.fetch = async () => {
    f.events.push('fetch');
    f.source.flags.add(MessageFlags.ShouldShowLinkNotDiscordWarning);
    return f.source;
  };
  await f.run();
  assert.equal(f.source.content, originalContent);
  assert.equal(f.source.editedTimestamp, null);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  assert.equal(f.source.flags.bitfield, MessageFlags.ShouldShowLinkNotDiscordWarning);
  assert.equal(f.sent[0].flags, undefined);
});

test('a changed SuppressEmbeds preference still preserves the original', async () => {
  const f = fixture();
  f.source.fetch = async () => {
    f.events.push('fetch');
    f.source.flags.add(MessageFlags.SuppressEmbeds);
    return f.source;
  };
  await f.run();
  assert.deepEqual(f.events, ['send', 'fetch', 'delete replacement']);
});

test('a link warning flag update does not hide a real content edit', async () => {
  const f = fixture();
  f.source.fetch = async () => {
    f.events.push('fetch');
    f.source.flags.add(MessageFlags.ShouldShowLinkNotDiscordWarning);
    f.source.content += ' changed by author';
    return f.source;
  };
  await f.run();
  assert.deepEqual(f.events, ['send', 'fetch', 'delete replacement']);
});

test('a failed final fetch never deletes the original', async () => {
  const f = fixture();
  f.source.fetch = async () => { f.events.push('fetch failed'); throw new Error('Not found'); };
  await f.run(); assert.deepEqual(f.events, ['send', 'fetch failed', 'delete replacement']);
});

test('preserves suppressed embed preference', async () => {
  const f = fixture(); f.source.flags.add(MessageFlags.SuppressEmbeds);
  await f.run(); assert.deepEqual(f.sent, []);
});

test('downloads and reuploads attachment bytes and metadata before deleting', async () => {
  const f = fixture();
  const attachment = makeAttachment({ name: 'SPOILER_photo.png', spoiler: true });
  f.source.attachments.set(attachment.id, attachment);
  const handler = createLinkRepostHandler(CHANNEL_ID, f.log, async (file) => {
    f.events.push('download');
    return downloadAttachment(file, async () => new Response(new Uint8Array([1, 2, 3])));
  });
  await handler(f.source as unknown as Message);
  assert.deepEqual(f.events, ['download', 'send', 'fetch', 'delete original']);
  const uploaded = f.sent[0].files![0] as AttachmentBuilder;
  assert.deepEqual(uploaded.attachment, Buffer.from([1, 2, 3]));
  assert.equal(uploaded.name, 'SPOILER_photo.png');
  assert.equal(uploaded.description, 'A photo'); assert.equal(uploaded.spoiler, true);
});

test('preserves a spoiler represented only by the Discord attachment flag', async () => {
  // The SDK constructor exists at runtime but is marked private in its typings.
  const attachment = Reflect.construct(Attachment, [{
    id: 'file-1', filename: 'photo.png', size: 3,
    url: 'https://cdn.discordapp.com/attachments/1/2/photo.png', flags: AttachmentFlags.IsSpoiler,
  }]) as Attachment;
  assert.equal(attachment.name, 'photo.png');
  const copy = await downloadAttachment(attachment, async () => new Response(new Uint8Array([1, 2, 3])));
  assert.equal(copy.spoiler, true);
  assert.equal(copy.name, 'SPOILER_photo.png');
});

for (const [name, response] of [
  ['HTTP error page', () => new Response('not found', { status: 404 })],
  ['short body', () => new Response(new Uint8Array([1, 2]))],
  ['oversized body', () => new Response(new Uint8Array([1, 2, 3, 4]))],
] as const) {
  test(`failed attachment download preserves original: ${name}`, async () => {
    const f = fixture(); f.source.attachments.set('file-1', makeAttachment());
    const handler = createLinkRepostHandler(CHANNEL_ID, f.log,
      (file) => downloadAttachment(file, async () => response()));
    await handler(f.source as unknown as Message);
    assert.deepEqual(f.events, []); assert.equal(f.logs.length, 1);
  });
}

test('an attachment omitted from Discord response prevents deletion', async () => {
  const f = fixture(); f.source.attachments.set('file-1', makeAttachment());
  f.source.channel.send = async (options) => { f.events.push('send'); f.sent.push(options); return f.replacement; };
  const handler = createLinkRepostHandler(CHANNEL_ID, f.log, async () => new AttachmentBuilder(Buffer.from('abc')));
  await handler(f.source as unknown as Message);
  assert.deepEqual(f.events, ['send', 'delete replacement']);
});

test('removes a stale repost if the original was deleted during upload', async () => {
  const f = fixture();
  f.source.fetch = async () => {
    f.events.push('original gone');
    throw Object.assign(new Error('Unknown Message'), { code: 10008 });
  };
  await f.run();
  assert.deepEqual(f.events, ['send', 'original gone', 'delete replacement']);
});

// ─── Translation ────────────────────────────────────────────────────────────

const JAPANESE: TweetTranslation = {
  text: 'The English translation.', language: 'Japanese',
  author: { name: 'Nintendo (@Nintendo)', url: 'https://x.com/Nintendo' },
  photos: [], hasMedia: false, hasVideo: false,
};

test('translated cards and video captions notify the sharer while retaining a quiet reply excerpt and parent credit', async () => {
  for (const hasVideo of [false, true]) {
    const f = fixture(async () => ({ ...JAPANESE, hasVideo, hasMedia: hasVideo }));
    f.source.type = MessageType.Reply;
    f.source.reference = { messageId: PARENT_MESSAGE_ID };
    f.source.mentions.repliedUser = { id: PARENT_AUTHOR_ID };
    f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID,
      guildId: f.source.guildId, author: { id: PARENT_AUTHOR_ID }, content: 'Please translate this.' });
    await f.run();
    assert(f.sent[0].content!.startsWith(`${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)\n-# *`));
    assert.equal(f.sent[0].content!.split('\n')[1], '-# *Please translate this.*');
    if (hasVideo) assert(f.sent[0].content!.includes(JAPANESE.text));
    else assert.equal((f.sent[0].embeds![0] as APIEmbed).description, JAPANESE.text);
    assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
  }
});

test('text-only translation replaces the native card with English and a small footer', async () => {
  const f = fixture(async () => JAPANESE);
  await f.run();
  assert.match(f.sent[0].content!, /https:\/\/fixupx.com\/user\/status\/1#part/);
  assert.doesNotMatch(f.sent[0].content!, /\/en|The English translation/);
  assert.deepEqual(f.sent[0].embeds, [{
    url: 'https://fixupx.com/user/status/1#part', author: JAPANESE.author,
    description: JAPANESE.text, color: 0x637dff, footer: { text: 'Translated from Japanese' },
  }]);
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  assert.deepEqual(f.sent[0].allowedMentions, { parse: [], users: [AUTHOR_ID], roles: [], repliedUser: false });
});

test('translated photo cards preserve every photo without repeating the caption', async () => {
  const photos = ['https://pbs.twimg.com/media/one.jpg', 'https://pbs.twimg.com/media/two.jpg'];
  const f = fixture(async () => ({ ...JAPANESE, photos, hasMedia: true }));
  await f.run();
  const embeds = f.sent[0].embeds as { description?: string; image?: { url: string } }[];
  assert.deepEqual(embeds.map((embed) => embed.image?.url), photos);
  assert.deepEqual(embeds.map((embed) => embed.description), [JAPANESE.text, undefined]);
});

test('video translation uses a native gallery and one English caption without an original-text card', async () => {
  const f = fixture(async () => ({ ...JAPANESE, hasMedia: true, hasVideo: true }));
  await f.run();
  assert.match(f.sent[0].content!, /https:\/\/g.fixupx.com\/user\/status\/1#part/);
  assert.ok(f.sent[0].content!.endsWith('The English translation.\n-# Translated from Japanese'));
  assert.equal(f.sent[0].embeds, undefined);
  assert.doesNotMatch(f.sent[0].content!, /\/en/);
});

test('mixed platforms keep native previews and suppress the untranslated text-only tweet card', async () => {
  const calls: string[] = [];
  const f = fixture(async (id) => { calls.push(id); return JAPANESE; });
  f.source.content = '**Read https://x.com/u/status/123?s=20#part?detail** https://www.instagram.com/p/abc/?igsh=1. https://vm.tiktok.com/ZN8eQCMCd/?share=1';
  await f.run();
  assert.deepEqual(calls, ['123']);
  assert.equal(f.sent[0].content, `${QUOTED_CREDIT}\n**Read <https://fixupx.com/u/status/123#part?detail>** https://g.oginstagram.com/p/abc/. https://tnktok.com/ZN8eQCMCd/\n\n${JAPANESE.text}\n-# Translated from Japanese`);
  assert.equal(f.sent[0].embeds, undefined);
});

test('disabled X or translation never requests a translation', async () => {
  for (const platforms of [undefined, ['instagram'] as const]) {
    const f = fixture();
    f.source.content = 'https://x.com/u/status/123?s=20 https://instagram.com/p/abc/?igsh=1';
    const handler = createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      platforms,
      ...(platforms ? { translateTweet: forbid('disabled X lookup') } : {}),
    });
    await handler(f.source as unknown as Message);
    assert.equal(f.sent[0].embeds, undefined);
    assert.match(f.sent[0].content!, /https:\/\/g\.oginstagram\.com\/p\/abc\//);
  }
});

test('unknown languages and failed translation lookups keep ordinary native previews', async () => {
  for (const lookup of [async () => null, async () => { throw new Error('timeout'); }]) {
    const f = fixture(lookup);
    await f.run();
    assert.equal(f.sent[0].embeds, undefined);
    assert.match(f.sent[0].content!, /https:\/\/fixupx.com\/user\/status\/1#part/);
    assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
  }
});

test('suppressed, code and spoiler links never expose translated text', async () => {
  for (const content of [
    '<https://x.com/u/status/123>', '`https://x.com/u/status/123`',
    '``https://x.com/u/status/123``', '```\nhttps://x.com/u/status/123\n```',
    '||https://x.com/u/status/123||',
    '\\\\||https://x.com/u/status/123||',
  ]) {
    const f = fixture(forbid('hidden link lookup'));
    f.source.content = content;
    await f.run();
    assert.deepEqual(f.sent, []);
  }
  const f = fixture(forbid('suppressed message lookup'));
  f.source.flags.add(MessageFlags.SuppressEmbeds);
  await f.run();
  assert.deepEqual(f.sent, []);
});

test('existing fixer and nested URLs stay untouched while valid media paths translate', async () => {
  const calls: string[] = [];
  const f = fixture(async (id) => { calls.push(id); return JAPANESE; });
  f.source.content = 'https://x.com/user/status/123 https://fixupx.com/user/status/456 https://other.test/?next=https://x.com/user/status/789 https://x.com/user/status/999/photo/1';
  await f.run();
  assert.deepEqual(calls, ['123', '999']);
  assert.match(f.sent[0].content!, /https:\/\/fixupx.com\/user\/status\/456/);
  assert.match(f.sent[0].content!, /next=https:\/\/x.com\/user\/status\/789/);
});

test('repeated status IDs share one translation lookup and caption', async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; return JAPANESE; });
  f.source.content = 'https://x.com/u/status/123 https://x.com/u/status/123';
  await f.run();
  assert.equal(calls, 1);
  assert.equal(f.sent[0].content!.split('Translated from').length - 1, 1);
});

test('a quoted video under a post without media plays in the shared post card with one link', async () => {
  const f = fixture(async () => ({ ...JAPANESE,
    url: 'https://x.com/u/status/1',
    quote: { ...JAPANESE, text: 'The quoted English translation.', language: 'Korean',
      url: 'https://x.com/quoted/status/2', hasMedia: true, hasVideo: true },
  }));
  await f.run();
  assert.equal(f.sent[0].embeds, undefined);
  const content = f.sent[0].content!;
  assert.equal(content.match(/https:\/\//g)?.length, 1, content);
  assert.match(content, /https:\/\/g.fixupx.com\/user\/status\/1#part/);
  assert.doesNotMatch(content, /<https:\/\/fixupx.com\/user\/status\/1#part>|quoted\/status\/2/);
  assert.match(content, /The English translation\.\n-# Translated from Japanese\n\n\*\*Quoted post by Nintendo/);
  assert.match(content, /The quoted English translation/);
  assert.match(content, /Translated from Korean/);
});

test('a post with its own media and a deeper quote keep separate galleries for media its card cannot show', async () => {
  const deeper = { ...JAPANESE, text: 'The deeper quote.', url: 'https://x.com/deeper/status/3', hasMedia: true, hasVideo: true };
  const cases: [string, TweetTranslation, string, string][] = [
    ['own media', { ...JAPANESE, hasMedia: true, hasVideo: true,
      quote: { ...JAPANESE, url: 'https://x.com/quoted/status/2', hasMedia: true, hasVideo: true } },
    'https://g.fixupx.com/user/status/1#part', 'https://g.fixupx.com/quoted/status/2'],
    // The direct quote has no media, so the parent card has nothing to show and stays suppressed.
    ['deeper quote', { ...JAPANESE, quote: { ...JAPANESE, url: 'https://x.com/quoted/status/2', quote: deeper } },
      '<https://fixupx.com/user/status/1#part>', 'https://g.fixupx.com/deeper/status/3'],
  ];
  for (const [name, translation, parent, gallery] of cases) {
    const f = fixture(async () => translation);
    await f.run();
    const content = f.sent[0].content!;
    assert.ok(content.includes(`${parent} `) && content.includes(`\n${gallery}\n\n`), `${name}: ${content}`);
    assert.equal(content.match(/https:\/\//g)?.length, 2, `${name}: ${content}`);
  }
});

test('long translations span cards without exceeding Discord limits or losing text', async () => {
  const text = 'A long translated paragraph. '.repeat(170);
  const f = fixture(async () => ({ ...JAPANESE, text }));
  await f.run();
  const embeds = f.sent[0].embeds as { description?: string }[];
  assert.ok(embeds.length > 1);
  assert.ok(embeds.every((embed) => (embed.description?.length ?? 0) <= 4096));
  assert.equal(embeds.map((embed) => embed.description ?? '').join(''), text);
});

test('translations beyond the combined embed limit retain the full text in an attachment', async () => {
  const text = 'A long translated paragraph. '.repeat(400);
  const f = fixture(async () => ({ ...JAPANESE, text }));
  await f.run();
  assert.ok(f.sent[0].content!.length <= 2000);
  const file = (f.sent[0].files as AttachmentBuilder[])[0];
  assert.equal(file.name, 'translation.txt');
  assert.ok(Buffer.isBuffer(file.attachment));
  assert.ok((file.attachment as Buffer).toString('utf8').includes(text));
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
});

test('an existing fixer for the same status remains unchanged', async () => {
  const f = fixture(async () => JAPANESE);
  f.source.content = 'https://x.com/u/status/123 https://fixupx.com/u/status/123';
  await f.run();
  assert.ok(f.sent[0].content!.includes('<https://fixupx.com/u/status/123> https://fixupx.com/u/status/123'));
});

test('captions follow tweet order when lookups finish in reverse order', async () => {
  let finishFirst!: (value: TweetTranslation) => void;
  const f = fixture(async (id) => {
    if (id === '123') return new Promise<TweetTranslation>((resolve) => { finishFirst = resolve; });
    finishFirst({ ...JAPANESE, text: 'First tweet.' });
    return { ...JAPANESE, text: 'Second tweet.' };
  });
  f.source.content = 'https://x.com/u/status/123 https://x.com/u/status/456';
  await f.run();
  assert.ok(f.sent[0].content!.indexOf('First tweet.') < f.sent[0].content!.indexOf('Second tweet.'));
});

test('long video translations keep the playable gallery and attach the full text', async () => {
  const f = fixture(async () => ({ ...JAPANESE, text: 'a'.repeat(2000), hasMedia: true, hasVideo: true }));
  await f.run();
  assert.match(f.sent[0].content!, /https:\/\/g.fixupx.com\/user\/status\/1#part/);
  assert.match(f.sent[0].content!, /Full English translation attached/);
  assert.equal(f.sent[0].embeds, undefined);
  assert.equal((f.sent[0].files as AttachmentBuilder[])[0].name, 'translation.txt');
  assert.deepEqual(f.events, ['send', 'fetch', 'delete original']);
});

test('keeps the original when source context and every quoted video cannot fit together', async () => {
  const f = fixture(async () => ({ ...JAPANESE, hasMedia: true, hasVideo: true,
    quote: { ...JAPANESE, url: 'https://x.com/quoted/status/2', hasMedia: true, hasVideo: true },
  }));
  const original = 'a'.repeat(1900) + ' https://x.com/user/status/1';
  f.source.content = original;
  await f.run();
  assert.deepEqual(f.events, []);
  assert.equal(f.sent.length, 0);
  assert.equal(f.source.content, original);
});

test('source attachments and a generated translation share the copy byte limit', async () => {
  const f = fixture();
  f.source.attachments.set('file-1', makeAttachment({ size: 25 * 1024 * 1024 - 32 }));
  const handler = createLinkRepostHandler(CHANNEL_ID, f.log, async () => {
    f.events.push('download');
    throw new Error('The combined byte budget must be checked before downloading.');
  }, { translateTweet: async () => ({ ...JAPANESE, text: 'a'.repeat(7000) }) });
  await handler(f.source as unknown as Message);
  assert.deepEqual(f.events, []);
  assert.equal(f.sent.length, 0);
});

test('a missing attachment permission preserves the original long tweet', async () => {
  const f = fixture(async () => ({ ...JAPANESE, text: 'a'.repeat(7000) }));
  f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.AttachFiles);
  await f.run();
  assert.deepEqual(f.events, []);
});

test('disabling a server during translation preserves the source without reposting', async () => {
  const f = fixture();
  let enabled = true;
  await createLinkRepostHandler([], f.log, undefined, {
    serverEnabled: () => enabled,
    translateTweet: async () => { enabled = false; return JAPANESE; },
  })(f.source as unknown as Message);
  assert.deepEqual(f.events, []);
});

for (const stage of ['send', 'fetch'] as const) {
  test(`disabling a server during ${stage} removes only the replacement`, async () => {
    const f = fixture();
    let enabled = true;
    if (stage === 'send') {
      const send = f.source.channel.send;
      f.source.channel.send = async options => { const result = await send(options); enabled = false; return result; };
    } else {
      f.source.fetch = async () => { f.events.push('fetch'); enabled = false; return f.source; };
    }
    await createLinkRepostHandler([], f.log, undefined, { serverEnabled: () => enabled })(f.source as unknown as Message);
    assert.deepEqual(f.events, stage === 'send' ? ['send', 'delete replacement'] : ['send', 'fetch', 'delete replacement']);
  });
}

test('edits made during translation keep the original without publishing a stale repost', async () => {
  const f = fixture(async () => {
    f.source.content = 'Updated context https://x.com/user/status/1';
    return JAPANESE;
  });
  await f.run();
  assert.deepEqual(f.events, []);
});

test('literal markers in earlier words or URLs do not leak tracking values into paths', () => {
  for (const prefix of ['my_name shared ', 'https://instagram.com/p/abc_def/ ', 'https://other.test/?key=* ']) {
    for (const marker of ['_', '*']) {
      assert.equal(rewriteSocialLinks(prefix + 'https://x.com/u/status/123?t=abc' + marker),
        prefix.replace('instagram.com', 'oginstagram.com') + 'https://fixupx.com/u/status/123');
    }
  }
});

test('preserves multiline and combined closing Markdown around stripped queries', () => {
  for (const [prefix, suffix] of [['**First line\n', '**'], ['*Read **', '***'], ['**Read *', '***']]) {
    assert.equal(rewriteSocialLinks(prefix + 'https://x.com/u/status/123?t=abc' + suffix),
      prefix + 'https://fixupx.com/u/status/123' + suffix);
  }
});

const buttonLabels = (options: { components?: readonly unknown[] }) => (options.components ?? [])
  .map(component => ((component as { toJSON?: () => unknown }).toJSON?.() ?? component) as { type: number; components?: { label?: string; custom_id?: string; disabled?: boolean }[] })
  .filter(component => component.type === ComponentType.ActionRow).flatMap(row => row.components ?? []);
const sharerButton = (options: { components?: readonly unknown[] }) => buttonLabels(options).find(button => button.custom_id === `linky:shared-by:${AUTHOR_ID}`);

const ARTICLE_URL = 'https://manhattan.institute/article/the-fiscal-impact-of-immigration-2025-update';
const articleLookup = async (source: string) => ({ source, url: source, title: 'A public article',
  publisher: 'Example publisher', description: 'Publisher-supplied excerpt.', image: 'https://images.publisher.com/hero.jpg' });

test('articles replace only after the complete authored card is echoed and preserve context and attribution', async () => {
  const f = fixture();
  f.source.content = `Read this ${ARTICLE_URL}`;
  const handler = createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: articleLookup,
    verifyPreview: forbid('Article cards must not wait for native unfurls') });
  await handler(f.source as unknown as Message);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].content, 'Read this');
  assert.equal(sharerButton(f.sent[0])?.disabled, true);
  assert.equal(f.sent[0].embeds?.length, 1);
  assert.equal(f.replacement.embeds[0].toJSON().author?.name, 'Publisher: Example publisher');
  assert.equal(f.replacement.embeds[0].toJSON().url, ARTICLE_URL);
  assert.deepEqual(f.sent[0].allowedMentions?.users, [AUTHOR_ID]);
  assert(f.events.includes('delete original'));
});

test('a lone card names the sharer right of Remove, and a reply or a second link keeps its text', async () => {
  const run = async (content: string, reply = false) => {
    const f = fixture(), edits: { components?: unknown[] }[] = [];
    f.source.content = content;
    if (reply) {
      f.source.type = MessageType.Reply;
      f.source.reference = { messageId: PARENT_MESSAGE_ID };
      f.referenceLookup.fetch = async () => ({ id: PARENT_MESSAGE_ID, channelId: CHANNEL_ID, guildId: f.source.guildId,
        author: { id: PARENT_AUTHOR_ID }, content: 'Earlier message' });
    }
    Object.assign(f.replacement, { edit: async (payload: { components?: unknown[] }) => { edits.push(payload); return f.replacement; } });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: articleLookup,
      rememberRepost: async () => true })(f.source as unknown as Message);
    assert.equal(f.sent.length, 1);
    return { sent: f.sent[0], final: edits.at(-1)! };
  };
  const bare = await run(ARTICLE_URL);
  assert.equal(bare.sent.content, '');
  const row = buttonLabels(bare.final);
  assert.equal(row.at(-2)?.label, 'Remove');
  assert.equal(row.at(-1)?.custom_id, `linky:shared-by:${AUTHOR_ID}`);
  assert.equal(row.at(-1)?.disabled, true);

  const reply = await run(ARTICLE_URL, true);
  assert(reply.sent.content!.startsWith(`${QUOTED_CREDIT} (reply to <@${PARENT_AUTHOR_ID}>)`));
  assert.equal(sharerButton(reply.final), undefined);

  const second = await run(`${ARTICLE_URL} from <https://example.com/list>`);
  assert.equal(second.sent.content, `<${ARTICLE_URL}> from <https://example.com/list>`);
  assert(sharerButton(second.final));
});

test('automatic blocked Telegraph cards require exact Discord confirmation before replacing the source', async () => {
  for (const mode of ['replace', 'reply'] as const) for (const confirmed of [true, false]) {
    const f = fixture(); f.source.content = `Read this ${telegraphUrl}`;
    if (!confirmed) {
      const send = f.source.channel.send;
      f.source.channel.send = async options => { const result = await send(options); result.embeds = []; return result; };
    }
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: async () => telegraphBlocked() });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle,
      serverPreferences: () => ({ mode }), verifyPreview: forbid('Telegraph link cards do not wait for native embeds') })(f.source as unknown as Message);
    assert.equal(f.sent.length, 1);
    const embed = f.sent[0].embeds?.[0]; assert(embed);
    const card = 'toJSON' in embed ? embed.toJSON() : embed;
    assert.equal(card.title, telegraphUrlTitle); assert.equal(card.footer?.text, 'www.telegraph.co.uk · Title from URL');
    assert.equal(card.author?.name, 'Site: The Telegraph');
    assert.equal(card.image, undefined);
    assert.equal(f.events.includes('delete original'), mode === 'replace' && confirmed);
    assert.equal(f.events.includes('delete replacement'), !confirmed);
  }
});

test('automatic Bing News Telegraph headlines and PDF document cards require exact Discord confirmation before replacing the source', async () => {
  const cases = [
    { url: telegraphUrl, title: telegraphHeadline, footer: 'www.telegraph.co.uk · Headline via Bing News', image: telegraphThumbnail,
      connect: async (settings: { hostname?: string | null }) => settings.hostname === 'www.bing.com' ? bingNewsFeed() : telegraphBlocked() },
    { url: pdfUrl, title: pdfTitle.replace('-', '\\-'), footer: 'www.kitp.ucsb.edu · Title from first page', image: undefined,
      connect: async () => pdfResponse(kitpPdf()) },
  ];
  for (const item of cases) for (const mode of ['replace', 'reply'] as const) for (const confirmed of [true, false]) {
    const f = fixture(); f.source.content = `Read this ${item.url}`;
    if (!confirmed) {
      const send = f.source.channel.send;
      f.source.channel.send = async options => { const result = await send(options); result.embeds = []; return result; };
    }
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: item.connect });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle,
      serverPreferences: () => ({ mode }), verifyPreview: forbid('Authored cards do not wait for native embeds') })(f.source as unknown as Message);
    assert.equal(f.sent.length, 1);
    const embed = f.sent[0].embeds?.[0]; assert(embed);
    const card = 'toJSON' in embed ? embed.toJSON() : embed;
    assert.equal(card.title, item.title); assert.equal(card.footer?.text, item.footer); assert.equal(card.image?.url, item.image);
    assert.equal(f.events.includes('delete original'), mode === 'replace' && confirmed);
    assert.equal(f.events.includes('delete replacement'), !confirmed);
  }
});

test('automatic MyAnimeList previews use bounded metadata and require an echoed card before replacement', async () => {
  for (const mode of ['replace', 'reply'] as const) for (const confirmed of [true, false]) {
    const f = fixture(); f.source.content = myAnimeListUrl;
    if (!confirmed) {
      const send = f.source.channel.send;
      f.source.channel.send = async options => {
        const result = await send(options);
        result.embeds = [];
        return result;
      };
    }
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'],
      connect: async () => new Response(myAnimeListHtml, { headers: { 'content-type': 'text/html' } }) });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle,
      serverPreferences: () => ({ mode }),
      verifyPreview: forbid('MyAnimeList must not wait for native player metadata') })(f.source as unknown as Message);
    assert.equal(f.sent.length, 1);
    const embed = f.sent[0].embeds?.[0]; assert(embed);
    const card = 'toJSON' in embed ? embed.toJSON() : embed;
    assert.equal(card.title, myAnimeListTitle); assert.equal(card.image?.url, myAnimeListImage);
    assert(card.description && card.description.length <= 300);
    assert.equal(f.events.includes('delete original'), mode === 'replace' && confirmed);
    assert.equal(f.events.includes('delete replacement'), !confirmed, `${mode}: only unverified cards are removed`);
  }
});

test('articles retain all originals when metadata is missing, partial or over the three-article limit', async () => {
  for (const content of [ARTICLE_URL, `${ARTICLE_URL} https://publisher.com/unavailable`,
    [1, 2, 3, 4].map(i => `https://publisher.com/article/${i}`).join(' ')]) {
    const f = fixture(); f.source.content = content;
    let calls = 0;
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: async source => {
      calls++; return content === ARTICLE_URL || source.endsWith('unavailable') ? null : articleLookup(source);
    } })(f.source as unknown as Message);
    assert.equal(f.sent.length, 0);
    assert(!f.events.includes('delete original'));
    if (content.includes('/article/4')) assert.equal(calls, 0);
  }
});

test('article lookup respects scope, permissions, bypass and platform preferences before fetching', async () => {
  const cases = ['scope', 'permission', 'disabled', 'operator', 'optout', 'angles', 'code', 'spoiler', 'nolinky', 'social'] as const;
  for (const scenario of cases) {
    const f = fixture(); f.source.content = ARTICLE_URL;
    if (scenario === 'permission') f.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.EmbedLinks);
    if (scenario === 'angles') f.source.content = `<${ARTICLE_URL}>`;
    if (scenario === 'code') f.source.content = '`' + ARTICLE_URL + '`';
    if (scenario === 'spoiler') f.source.content = `||${ARTICLE_URL}||`;
    if (scenario === 'nolinky') f.source.content += ' !nolinky';
    if (scenario === 'social') f.source.content = 'https://www.erome.com/a/abc123';
    await createLinkRepostHandler(scenario === 'scope' ? [] : CHANNEL_ID, f.log, undefined, {
      platforms: scenario === 'operator' ? ['x'] : ['articles'],
      isOptedOut: () => scenario === 'optout',
      serverPreferences: () => scenario === 'disabled' ? { platforms: { articles: false } } : {},
      lookupArticle: forbid(`No request expected: ${scenario}`),
    })(f.source as unknown as Message);
    assert.equal(f.sent.length, 0, scenario);
    assert(!f.events.includes('delete original'), scenario);
  }
});

test('article lookup cannot publish after source edits, deletion, opt-out or changed preferences', async () => {
  for (const scenario of ['edit', 'delete', 'preference', 'optout', 'shutdown']) {
    const f = fixture(); f.source.content = ARTICLE_URL;
    let changed = false;
    const controller = new AbortController();
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      platforms: ['articles'], signal: controller.signal,
      isOptedOut: () => scenario === 'optout' && changed,
      serverPreferences: () => scenario === 'preference' && changed ? { platforms: { articles: false } } : {},
      lookupArticle: async source => {
        changed = true;
        if (scenario === 'edit') f.source.content = 'Changed text ' + source;
        if (scenario === 'delete') f.source.fetch = async () => { throw { code: 10008 }; };
        if (scenario === 'shutdown') controller.abort();
        return articleLookup(source);
      },
    })(f.source as unknown as Message);
    assert.equal(f.sent.length, 0, scenario);
    assert(!f.events.includes('delete original'), scenario);
  }
});

test('unrelated or incomplete Discord article cards cannot authorize source deletion', async () => {
  for (const scenario of ['missing', 'wrong-title', 'wrong-image']) {
    const f = fixture(); f.source.content = ARTICLE_URL;
    const send = f.source.channel.send;
    f.source.channel.send = async options => {
      const result = await send(options);
      const card = result.embeds[0].toJSON();
      result.embeds = scenario === 'missing' ? [] : [{ toJSON: () => ({ ...card,
        ...(scenario === 'wrong-title' ? { title: 'Other article' } : { image: { url: 'https://publisher.com/other.jpg' } }) }) }];
      return result;
    };
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: articleLookup })(f.source as unknown as Message);
    assert(!f.events.includes('delete original'), scenario);
    assert(f.events.includes('delete replacement'), scenario);
  }
});

const TRUTH_URL = 'https://truthsocial.com/@realDonaldTrump/117497314507062631';
test('Leetify match cards replace a shared match, and a match without a scoreboard keeps its source', async () => {
  const id = '0a1b2c3d-1111-4222-8333-444455556666', url = `https://leetify.com/public/match-details/${id}/overview`;
  for (const scenario of ['ready', 'reply', 'processing', 'no key', 'disabled'] as const) {
    const f = fixture(); f.source.content = `gg ${url}`;
    let calls = 0;
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], ...(scenario === 'no key' ? {} : { leetifyKey: () => 'synthetic-key' }),
      connect: async () => {
        calls++;
        return new Response(JSON.stringify(scenario === 'processing' ? { error: 'Not found' } : { id, finished_at: '2026-12-20T05:32:10.000Z', data_source: 'faceit', map_name: 'de_nuke',
        team_scores: [{ team_number: 2, score: 13 }, { team_number: 3, score: 8 }], stats: [2, 3].map(team => ({ initial_team_number: team,
          name: '@everyone', total_kills: 20, total_deaths: 10, total_assists: 5, dpr: 90, leetify_rating: 0.05 })) }),
        { status: scenario === 'processing' ? 404 : 200, headers: { 'content-type': 'application/json' } });
      } });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle,
      serverPreferences: () => ({ mode: scenario === 'reply' ? 'reply' : 'replace', platforms: { articles: scenario !== 'disabled' } }),
    })(f.source as unknown as Message);
    assert.equal(calls, scenario === 'no key' || scenario === 'disabled' ? 0 : 1, scenario);
    assert.equal(f.events.includes('delete original'), scenario === 'ready', scenario);
    assert.equal(f.sent.length, scenario === 'ready' || scenario === 'reply' ? 1 : 0, scenario);
    if (!f.sent.length) continue;
    const embed = f.sent[0].embeds![0], card = 'toJSON' in embed ? embed.toJSON() : embed;
    assert.equal(card.title, 'Nuke · 13–8 · FACEIT');
    assert.doesNotMatch(card.description!, /@everyone/);
    assert.equal(f.sent[0].content, 'gg');
    assert(sharerButton(f.sent[0]));
    assert.deepEqual(f.sent[0].allowedMentions?.parse, []);
  }
});
test('Mastodon automatic cards honor Articles, disable mentions and preserve rejected sources', async () => {
  const url = 'https://mastodon.social/@Mastodon/117746010667745733';
  for (const scenario of ['public', 'unlisted', 'disabled', 'reply', 'unconfirmed'] as const) {
    const f = fixture(); f.source.content = url;
    if (scenario === 'unconfirmed') {
      const send = f.source.channel.send;
      f.source.channel.send = async options => {
        const result = await send(options);
        result.embeds = [];
        return result;
      };
    }
    let calls = 0;
    const lookupArticle = createArticleLookup({ resolve4: async () => ['1.1.1.1'], connect: async () => {
      calls++;
      return new Response(JSON.stringify({ id: '117746010667745733', url, visibility: scenario === 'unlisted' ? 'unlisted' : 'public',
        sensitive: false, spoiler_text: '', reblog: null, account: { acct: 'Mastodon' }, content: '<p>Hello @everyone</p>',
        media_attachments: [{ type: 'image', url: 'https://files.mastodon.social/media/photo.jpg' }] }),
      { headers: { 'content-type': 'application/json' } });
    } });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle,
      serverPreferences: () => ({ mode: scenario === 'reply' ? 'reply' : 'replace', platforms: { articles: scenario !== 'disabled' } }),
    })(f.source as unknown as Message);
    assert.equal(calls, scenario === 'disabled' ? 0 : 1);
    assert.equal(f.events.includes('delete original'), scenario === 'public', scenario);
    if (scenario === 'public' || scenario === 'reply') {
      assert.equal(f.sent.length, 1);
      assert.equal(f.sent[0].content, '');
      assert(sharerButton(f.sent[0]));
      assert.deepEqual(f.sent[0].allowedMentions?.parse, []);
      const embed = f.sent[0].embeds![0];
      assert.equal(('toJSON' in embed ? embed.toJSON() : embed).url, url);
    } else if (scenario !== 'unconfirmed') assert.equal(f.sent.length, 0);
  }
});
const truthImage = 'https://static-assets-1.truthsocial.com/tmtg:prime-ts-assets/media_attachments/files/117/497/original/d2c8ca4d0b00e832.jpg';
const truthLookup = async (source: string) => ({ source, url: source, title: 'Truth Social post', publisher: 'Truth Social', truthSocial: {
  url: source, author: { name: 'Donald J. Trump', handle: 'realDonaldTrump' }, text: 'Hello', image: truthImage, video: false, mediaCount: 1,
  files: [{ name: 'truth-117497314507062631.jpg', url: truthImage, data: new Uint8Array([1, 2, 3]) }] } });

test('Truth Social cards upload their image, and the echo at its Discord CDN address authorizes the replacement', async () => {
  const f = fixture(); f.source.content = TRUTH_URL;
  const send = f.source.channel.send;
  f.source.channel.send = async options => {
    const result = await send(options);
    // Discord hides uploads an embed references and reports them at their CDN address.
    result.attachments = new Collection();
    const card = result.embeds[0].toJSON();
    result.embeds = [{ toJSON: () => ({ ...card, image: { url:
      'https://cdn.discordapp.com/attachments/123456789012345678/223456789012345678/truth-117497314507062631.jpg?ex=1' } }) }];
    return result;
  };
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: truthLookup })(f.source as unknown as Message);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.sent[0].files?.map(file => (file as { name?: string }).name), ['truth-117497314507062631.jpg']);
  const embed = f.sent[0].embeds![0];
  assert.equal(('toJSON' in embed ? embed.toJSON() : embed).image?.url, 'attachment://truth-117497314507062631.jpg');
  assert(f.events.includes('delete original'));

  // Without Attach Files the card links the original image and uploads nothing.
  const plain = fixture(); plain.source.content = TRUTH_URL;
  plain.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.AttachFiles);
  await createLinkRepostHandler(CHANNEL_ID, plain.log, undefined, { platforms: ['articles'], lookupArticle: truthLookup })(plain.source as unknown as Message);
  assert.equal(plain.sent.length, 1);
  assert.equal(plain.sent[0].files?.length ?? 0, 0);
  const linked = plain.sent[0].embeds![0];
  assert.equal(('toJSON' in linked ? linked.toJSON() : linked).image?.url, truthImage);
  assert(plain.events.includes('delete original'));
});

const LINKEDIN_URL = 'https://lnkd.in/p/eMizdACP';
const linkedInPermalink = 'https://www.linkedin.com/posts/rtx_turn-bold-engineering-ideas-into-real-world-activity-7500720890129756160-lOHY';
const linkedInVideo = 'https://dms.licdn.com/playlist/vid/v2/D4E10AQGwmDk6ncG1cg/mp4-640p-30fp-crf28/B4EaBfptUzG4BI-/0/1788311170094?e=2147483647&v=beta&t=76k7toleEmMEweImIAQh26xjwzdppqZyX8kWMrWX4_w';
const linkedInLookup = async (source: string) => ({ source, url: linkedInPermalink, title: 'LinkedIn video', publisher: 'LinkedIn', linkedIn: {
  url: linkedInPermalink, author: { name: 'RTX' }, text: 'Ready to build what’s next?', video: linkedInVideo, imageCount: 0,
  files: [{ name: 'linkedin-7500720890129756160.mp4', url: linkedInVideo, data: new Uint8Array([1, 2, 3]) }] } });

const sentNames = (options: MessageCreateOptions) => options.files?.map(file => (file as { name?: string }).name);
const sentComponents = (options: { components?: readonly unknown[] }) => (options.components ?? [])
  .map(component => (component as { toJSON?: () => unknown }).toJSON?.() ?? component) as { type: number; content?: string; components?: unknown[] }[];

test('a LinkedIn video publishes as one block: the post card with its video inside, and the sharer on a button', async () => {
  const f = fixture(); f.source.content = LINKEDIN_URL;
  const edits: { components?: unknown[] }[] = [];
  Object.assign(f.replacement, { edit: async (payload: { components?: unknown[] }) => { edits.push(payload); return f.replacement; } });
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: linkedInLookup,
    rememberRepost: async () => true })(f.source as unknown as Message);
  assert.equal(f.sent.length, 1);
  const sent = f.sent[0];
  assert.equal(sent.content, undefined);
  assert.equal(sent.embeds, undefined);
  assert(new MessageFlagsBitField(sent.flags as number).has(MessageFlags.IsComponentsV2));
  assert.deepEqual(sentNames(sent), ['linkedin-7500720890129756160.mp4']);
  const [block] = sentComponents(sent);
  assert(sharerButton(sent));
  assert.equal(block.type, ComponentType.Container);
  assert.equal((block as { accent_color?: number }).accent_color, 0x0a66c2);
  const inner = JSON.stringify(block.components);
  assert(inner.includes('### LinkedIn video [Post](<https://www.linkedin.com/posts/rtx_'));
  assert.match(inner, /Ready to build/);
  // The video sits inside the block, below the text and above the footer.
  const kinds = (block.components as { type: number }[]).map(component => component.type);
  assert.deepEqual(kinds, [ComponentType.TextDisplay, ComponentType.MediaGallery, ComponentType.TextDisplay]);
  assert(inner.includes('attachment://linkedin-7500720890129756160.mp4'));
  assert(f.events.includes('delete original'));
  // The finished message keeps the block and adds the Remove control.
  const final = sentComponents(edits.at(-1)!);
  assert.equal(final[0].type, ComponentType.Container);
  assert(JSON.stringify(final).includes('linky:remove'));
  assert(sharerButton(edits.at(-1)!));

  // A reply whose block lost the video is not accepted.
  const lost = fixture(); lost.source.content = LINKEDIN_URL;
  const send = lost.source.channel.send;
  lost.source.channel.send = async options => { const result = await send(options); result.components = []; return result; };
  await createLinkRepostHandler(CHANNEL_ID, lost.log, undefined, { platforms: ['articles'], lookupArticle: linkedInLookup })(lost.source as unknown as Message);
  assert(!lost.events.includes('delete original'));
  assert(lost.events.includes('delete replacement'));

  // Without Attach Files the embed card links the MP4 and uploads nothing.
  const plain = fixture(); plain.source.content = LINKEDIN_URL;
  plain.permissions.remove(PermissionFlagsBits.Administrator, PermissionFlagsBits.AttachFiles);
  await createLinkRepostHandler(CHANNEL_ID, plain.log, undefined, { platforms: ['articles'], lookupArticle: linkedInLookup })(plain.source as unknown as Message);
  assert.equal(plain.sent[0].files?.length ?? 0, 0);
  assert.equal(plain.sent[0].components?.some(component => JSON.stringify(component).includes('"type":17')) ?? false, false);
  const linked = plain.sent[0].embeds![0];
  assert.match(('toJSON' in linked ? linked.toJSON() : linked).description ?? '', /Play video\]\(https:\/\/dms\.licdn\.com\//);
  assert(plain.events.includes('delete original'));
});

test('a Truth Social video with uploaded avatar publishes one verified panel and keeps the original when the gallery is missing', async () => {
  for (const missing of [false, true]) {
    const f = fixture(); f.source.content = 'https://truthsocial.com/@someone/123';
    const edits: MessageCreateOptions[] = [];
    f.replacement.edit = async options => { edits.push(options as MessageCreateOptions); return f.replacement; };
    const send = f.source.channel.send;
    f.source.channel.send = async options => { const result = await send(options); if (missing) result.components = []; return result; };
    const videoUrl = 'https://static-assets-1.truthsocial.com/media/movie.mp4';
    const avatarUrl = 'https://static-assets-1.truthsocial.com/media/avatar.jpg';
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], rememberRepost: async () => true, lookupArticle: async source => ({
      source, url: source, title: 'Truth Social post', publisher: 'Truth Social', truthSocial: { url: source,
        author: { name: 'Someone', handle: 'someone', avatar: avatarUrl }, text: 'The post text', video: true, videoUrl, mediaCount: 1,
        files: [{ name: 'truth-123-avatar.jpg', url: avatarUrl, data: new Uint8Array([1]) },
          { name: 'truth-123.mp4', url: videoUrl, data: new Uint8Array([2]) }] },
    }) })(f.source as unknown as Message);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].content, undefined);
    assert.equal(f.sent[0].embeds, undefined);
    assert(new MessageFlagsBitField(f.sent[0].flags as number).has(MessageFlags.IsComponentsV2));
    assert.match(JSON.stringify(f.sent[0].components), /attachment:\/\/truth-123.mp4/);
    assert.match(JSON.stringify(f.sent[0].components), /The post text/);
    assert.equal(f.events.includes('delete original'), !missing);
    assert.equal(f.events.includes('delete replacement'), missing);
    if (!missing) assert.match(JSON.stringify(edits.at(-1)?.components), /truth-123.mp4/);
  }
});

test('a LinkedIn video beside copied source attachments keeps the card with the video as an attachment', async () => {
  const f = fixture(); f.source.content = LINKEDIN_URL;
  f.source.attachments.set('file', makeAttachment());
  await createLinkRepostHandler(CHANNEL_ID, f.log,
    async attachment => new AttachmentBuilder(Buffer.from('x'), { name: attachment.name }), { platforms: ['articles'], lookupArticle: linkedInLookup,
    verifyPreview: async () => ({ ok: true, missing: [], videoMetadata: false }) })(f.source as unknown as Message);
  assert.equal(f.sent.length, 1);
  assert(!new MessageFlagsBitField((f.sent[0].flags as number | undefined) ?? 0).has(MessageFlags.IsComponentsV2));
  assert.equal(f.sent[0].embeds?.length, 1);
  assert(sentNames(f.sent[0])?.includes('linkedin-7500720890129756160.mp4'));
});

test('article reply mode keeps originals without Manage Messages permission', async () => {
  const f = fixture(); f.source.content = ARTICLE_URL;
  f.permissions.remove(PermissionFlagsBits.ManageMessages);
  f.source.deletable = false;
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles'], lookupArticle: articleLookup,
    serverPreferences: () => ({ mode: 'reply' }) })(f.source as unknown as Message);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].reply?.messageReference, f.source.id);
  assert(!f.events.includes('delete original'));
});

test('mixed article and social links retain originals and give split-message guidance without Retry', async () => {
  const f = fixture(); f.source.content = `${ARTICLE_URL} https://x.com/user/status/1`;
  Object.assign(f.replacement, { edit: async () => f.replacement });
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['articles', 'x'], lookupArticle: articleLookup,
    rememberRepost: async () => true })(f.source as unknown as Message);
  assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].content!, /Share articles separately/);
  assert.equal(f.sent[0].embeds, undefined);
  assert(!f.events.includes('delete original'));
  assert(!JSON.stringify(f.sent).includes('linky:retry'));
});

test('article replies remove stale cards when revocation races the final controls edit', async () => {
  for (const reason of ['edit', 'delete', 'preferences', 'opt-out', 'shutdown']) {
    const f = fixture(), controller = new AbortController();
    f.source.content = ARTICLE_URL;
    let changed = false;
    const revoke = () => {
      changed = true;
      if (reason === 'edit') { f.source.content += ' changed'; f.source.editedTimestamp = 1; }
      if (reason === 'delete') f.source.fetch = async () => { throw { code: 10008 }; };
      if (reason === 'shutdown') controller.abort();
    };
    Object.assign(f.replacement, { edit: async () => {
      f.events.push('edit controls');
      revoke();
      return f.replacement;
    } });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      platforms: ['articles'], lookupArticle: articleLookup, signal: controller.signal,
      rememberRepost: async () => true, isOptedOut: () => reason === 'opt-out' && changed,
      serverPreferences: () => ({ mode: 'reply', ...(reason === 'preferences' && changed ? { platforms: { articles: false } } : {}) }),
    })(f.source as unknown as Message);
    assert.equal(changed, true, reason);
    assert.equal(f.sent.length, 1, reason);
    assert(f.events.includes('delete replacement'), `${reason} left a stale preview`);
    assert(!f.events.includes('delete original'), `${reason} deleted its source`);
  }
});

for (const [name, videos, replies, publishes, shown] of [['on', 1, true, true, true], ['off', 1, false, true, false], ['on without a cleanup record', 1, true, false, false],
  ['on for two videos', 2, true, true, false]] as const) test(`the YouTube comment needs the setting, one video and a cleanup record: ${name}`, async () => {
  const f = fixture(); const edits: { content?: string }[] = [];
  f.source.content = `https://youtu.be/${YOUTUBE_ID}${videos === 2 ? '\nhttps://youtu.be/abcdefghijk' : ''}`;
  Object.assign(f.replacement, { edit: async (payload: { content?: string }) => { edits.push(payload); return f.replacement; } });
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => ({ replies }), rememberRepost: async () => true,
    lookupYouTube: async () => new Map([[YOUTUBE_ID, { ...YOUTUBE_STATS, topComment: { author: 'Viewer', text: 'Great @everyone' } }]]),
    publishYouTube: async () => publishes ? { controls: [], remove: async () => {} } as never : null,
  })(f.source as unknown as Message);
  assert.equal(edits.length > 0, publishes, 'the controls are still added');
  assert.equal(edits.some(edit => edit.content?.endsWith('-# 💬 Top YouTube comment · **Viewer**\n> Great @\u200beveryone')), shown);
  assert.equal(edits.some(edit => edit.content !== undefined), shown);
});

const EXCLUDED_ROLE = '333333333333333333';
function withRoleMembership(f: ReturnType<typeof fixture>) {
  let roleIds: string[] = [], fetches = 0, unavailable = false;
  const member = () => ({ id: f.source.author.id, guild: { id: f.source.guildId }, partial: false,
    roles: { cache: new Collection(roleIds.map(id => [id, { id }])) } });
  Object.assign(f.source.guild, { id: f.source.guildId });
  Object.assign(f.source.guild.members, { fetch: async () => {
    fetches++;
    if (unavailable) throw new Error('membership unavailable');
    return member();
  } });
  Object.defineProperty(f.source, 'member', { get: member, configurable: true });
  return { setRoles: (ids: string[]) => { roleIds = ids; }, fetches: () => fetches,
    unavailable: () => { unavailable = true; } };
}

test('role exclusions stop automatic posts in governed channels and inherited threads, including explicit Retry and refresh', async () => {
  for (const thread of [false, true]) for (const mode of ['replace', 'reply'] as const)
    for (const options of [{ gatewayMember: true }, { refresh: true, forceReply: true },
      { refresh: true, forceReply: true, manualRetry: true }]) {
      const f = fixture(), roles = withRoleMembership(f);
      roles.setRoles([EXCLUDED_ROLE]);
      if (thread) Object.assign(f.source.channel, { isThread: () => true, parentId: CHANNEL_ID });
      await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
        serverPreferences: () => ({ mode, excludedRoleIds: [EXCLUDED_ROLE] }),
        lookupTweet: forbid('excluded role requested provider metadata'),
      })(f.source as unknown as Message, options);
      assert.deepEqual(f.events, [], `${thread}, ${mode}, ${JSON.stringify(options)}`);
      assert.equal(roles.fetches(), 'gatewayMember' in options ? 0 : 1);
    }
});

test('role exclusions preserve unexcluded delivery, while absent or empty lists need no member fetch', async () => {
  for (const excludedRoleIds of [undefined, [], [EXCLUDED_ROLE]]) {
    const f = fixture(), roles = withRoleMembership(f);
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { serverPreferences: () => ({ excludedRoleIds }) })
      (f.source as unknown as Message, { gatewayMember: true });
    assert(f.events.includes('delete original'));
    assert.equal(f.sent.length, 1);
    assert.equal(roles.fetches(), excludedRoleIds?.length ? 2 : 0);
  }
});

test('configured role exclusions fail safe on stale or unavailable author membership, and Retry cannot bypass them', async () => {
  for (const options of [{}, { gatewayMember: true }, { refresh: true, forceReply: true, manualRetry: true }]) {
    const f = fixture(), roles = withRoleMembership(f);
    roles.unavailable();
    // A cached message member is not current evidence on refresh, retry or catch-up.
    if ('gatewayMember' in options) Object.defineProperty(f.source, 'member', { value: null });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => ({ excludedRoleIds: [EXCLUDED_ROLE] }),
    })(f.source as unknown as Message, options);
    assert.deepEqual(f.events, []);
    assert.equal(roles.fetches(), 1);
  }
});

test('a role change or membership failure during ownership persistence prevents source deletion', async () => {
  for (const change of ['excluded', 'unavailable', 'preferences']) {
    const f = fixture(), roles = withRoleMembership(f);
    let preferences: ServerPreferences = { excludedRoleIds: [EXCLUDED_ROLE] };
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => preferences, rememberRepost: async () => {
        if (change === 'excluded') roles.setRoles([EXCLUDED_ROLE]);
        if (change === 'unavailable') roles.unavailable();
        if (change === 'preferences') preferences = { excludedRoleIds: [EXCLUDED_ROLE, AUTHOR_ID] };
        return true;
      },
    })(f.source as unknown as Message, { gatewayMember: true });
    assert(f.events.includes('send'), change);
    assert(!f.events.includes('delete original'), change);
    assert(f.events.includes('delete replacement'), change);
  }
});

test('role checks retain channel, platform, personal and permission restrictions', async () => {
  for (const restriction of ['channel', 'platform', 'personal', 'permission']) {
    const f = fixture(), roles = withRoleMembership(f);
    if (restriction === 'permission') f.permissions.remove([PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageMessages]);
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => ({ excludedRoleIds: [EXCLUDED_ROLE],
        ...(restriction === 'channel' ? { channelIds: [] } : {}),
        ...(restriction === 'platform' ? { platforms: { x: false } } : {}) }),
      isOptedOut: () => restriction === 'personal',
    })(f.source as unknown as Message, { gatewayMember: true });
    assert(!f.events.includes('send'), restriction);
    assert(!f.events.includes('delete original'), restriction);
    assert.equal(roles.fetches(), 0);
  }
});

test('roles granted during provider preparation prevent publication and configured membership is refreshed on catch-up', async () => {
  const f = fixture(), roles = withRoleMembership(f);
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => ({ excludedRoleIds: [EXCLUDED_ROLE] }),
    lookupTweet: async () => { roles.setRoles([EXCLUDED_ROLE]); return null; },
  })(f.source as unknown as Message, { gatewayMember: true });
  assert.equal(f.sent.length, 0);
  assert(!f.events.includes('delete original'));
  assert.equal(roles.fetches(), 1);

  const old = fixture(), stale = withRoleMembership(old);
  stale.setRoles([EXCLUDED_ROLE]);
  Object.defineProperty(old.source, 'member', { value: { id: old.source.author.id, guild: { id: old.source.guildId },
    partial: false, roles: { cache: new Collection() } } });
  await createLinkRepostHandler(CHANNEL_ID, old.log, undefined, {
    serverPreferences: () => ({ excludedRoleIds: [EXCLUDED_ROLE] }),
  })(old.source as unknown as Message);
  assert.deepEqual(old.events, []);
  assert.equal(stale.fetches(), 1);
});

test('configured role exclusions do not fetch members for plain, unsupported or disabled-platform messages', async () => {
  for (const content of ['Plain message', 'https://x.com/public', 'https://x.com/public/status/1']) {
    const f = fixture(), roles = withRoleMembership(f);
    f.source.content = content;
    roles.unavailable();
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
      serverPreferences: () => ({ excludedRoleIds: [EXCLUDED_ROLE], platforms: { x: false } }),
    })(f.source as unknown as Message);
    assert.equal(roles.fetches(), 0);
    assert.deepEqual(f.events, []);
  }
});


// Pixiv reuses the real authored delivery path; all network responses are deterministic fixtures.
test('Pixiv complete and partial galleries always reply in Replace mode without deleting or suppressing source', async () => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { source, metadata, pages, photo } = await import('./fixtures/pixiv');
  for (const count of [1, 3, 12]) {
    const f = fixture(); f.source.content = source;
    f.permissions.remove(PermissionFlagsBits.ManageMessages);
    f.source.deletable = false;
    const calls: string[] = [], records: RepostRecord[] = [];
    const outcomes: DeliveryOutcome[] = [];
    const lookupArticle = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async options => {
      calls.push(options.hostname!);
      return new Response(JSON.stringify(options.path?.endsWith('/pages') ? pages(count) : metadata({ pageCount: count })),
        { headers: { 'content-type': 'application/json' } });
    } });
    let suppressions = 0;
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['pixiv', 'articles'], lookupArticle, diagnostics: diagnosticsStub({ outcomes }),
      serverPreferences: () => ({ mode: 'replace', replySuppressEmbeds: true }),
      rememberRepost: async record => { records.push(record); return true; },
      suppressReplyEmbeds: async () => { suppressions++; return true; },
    })(f.source as unknown as Message);
    assert.equal(f.sent.length, 1, JSON.stringify(f.logs));
    assert.equal(f.events.includes('delete original'), false);
    assert.equal(f.events.includes('delete replacement'), false);
    assert.equal(suppressions, 0);
    assert.equal(records[0].mode, 'reply');
    assert.deepEqual(outcomes, [count > 4 ? 'partial' : 'confirmed']);
    assert.deepEqual(f.sent[0].reply, { messageReference: f.source.id, failIfNotExists: true });
    const embeds = f.sent[0].embeds!.map(embed => 'toJSON' in embed ? embed.toJSON() : embed);
    assert.deepEqual(embeds.map(embed => embed.image?.url), Array.from({ length: Math.min(count, 4) }, (_, i) => photo(i)));
    assert.equal(f.sent[0].files?.length, 0, 'No Pixiv CDN downloads or uploads');
    assert.deepEqual(calls, ['www.pixiv.net', 'www.pixiv.net']);
    assert.equal(f.sent[0].content, '');
    assert(sharerButton(f.sent[0]));
    assert(JSON.stringify(buttonLabels(f.sent[0])).includes('https://www.pixiv.net/artworks/124748386'));
    if (count > 4) assert.equal(embeds[0].footer!.text, 'Pixiv \u00b7 Showing 4/12 images');
    else assert.equal(embeds[0].footer!.text, 'Pixiv');
  }
});

test('Pixiv complete and partial galleries mixed with X return split-message guidance without deleting source in Replace or Reply mode', async () => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { source, metadata, pages } = await import('./fixtures/pixiv');
  for (const mode of ['replace', 'reply'] as const) for (const count of [1, 12]) {
    const f = fixture();
    f.source.content = `${source} https://x.com/user/status/1`;
    const lookupArticle = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async options =>
      new Response(JSON.stringify(options.path?.endsWith('/pages') ? pages(count) : metadata({ pageCount: count })),
        { headers: { 'content-type': 'application/json' } }) });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['pixiv', 'articles', 'x'], lookupArticle,
      serverPreferences: () => ({ mode }), rememberRepost: async () => true,
    })(f.source as unknown as Message);
    assert.equal(f.events.includes('delete original'), false, `${mode}:${count}`);
    assert.equal(f.sent.length, 1, `${mode}:${count}`);
    assert.equal(f.sent[0].embeds?.length ?? 0, 0, `${mode}:${count}: mixed guidance must not emit cards`);
    assert.match(f.sent[0].content!, /Share articles separately from other links/, `${mode}:${count}`);
  }
});

test('Pixiv disabled unsupported rejected failed and over-limit messages retain source even with another rewritten link', async () => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { source, metadata, pages } = await import('./fixtures/pixiv');
  for (const scenario of ['disabled', 'operator', 'profile', 'novel', 'subdomain', 'root', 'restricted', 'unknown', 'ugoira', 'deleted', 'failed', 'over-limit']) {
    const f = fixture();
    f.source.content = (scenario === 'profile' ? 'https://www.pixiv.net/users/1' : scenario === 'novel' ? 'https://www.pixiv.net/novel/show.php?id=1'
      : scenario === 'subdomain' ? 'https://novel.pixiv.net/novel/1' : scenario === 'root' ? 'https://pixiv.net' : scenario === 'over-limit' ? [1, 2, 3, 4].map(id => `https://www.pixiv.net/artworks/${id}`).join(' ') : source)
      + ' https://x.com/user/status/1';
    let calls = 0;
    const lookupArticle = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async options => {
      calls++;
      if (scenario === 'deleted') return new Response(null, { status: 404 });
      if (scenario === 'failed') throw Error('transport');
      return new Response(JSON.stringify(options.path?.endsWith('/pages') ? pages() : metadata({
        ...(scenario === 'restricted' ? { xRestrict: 1 } : scenario === 'unknown' ? { xRestrict: undefined } : scenario === 'ugoira' ? { illustType: 2 } : {}),
      })), { headers: { 'content-type': 'application/json' } });
    } });
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: scenario === 'operator' ? ['x', 'articles'] : ['pixiv', 'articles', 'x'], lookupArticle,
      serverPreferences: () => ({ mode: 'replace', platforms: { pixiv: scenario !== 'disabled' } }),
    })(f.source as unknown as Message);
    assert.equal(f.events.includes('delete original'), false, scenario);
    assert.equal(calls, ['restricted', 'unknown', 'ugoira', 'deleted', 'failed'].includes(scenario) ? 1 : 0, scenario);
    if (['disabled', 'operator', 'profile', 'novel', 'subdomain', 'root'].includes(scenario)) assert.equal(f.sent.length, 1, scenario);
    else assert.equal(f.sent.length, 0, scenario);
  }
});

test('Pixiv missing gallery confirmation and changed source revoke the reply while retaining original', async t => {
  const { createPixivLookup } = await import('../src/services/Pixiv');
  const { source, metadata, pages } = await import('./fixtures/pixiv');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const scenario of ['missing', 'changed']) {
    const f = fixture(); f.source.content = source;
    const lookupArticle = createPixivLookup({ resolve4: async () => ['1.1.1.1'], connect: async options =>
      new Response(JSON.stringify(options.path?.endsWith('/pages') ? pages() : metadata()), { headers: { 'content-type': 'application/json' } }) });
    const send = f.source.channel.send;
    f.source.channel.send = async options => {
      const result = await send(options);
      if (scenario === 'missing') result.embeds = result.embeds.slice(0, 1);
      else f.source.content += ' changed';
      return result;
    };
    await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, { platforms: ['pixiv'], lookupArticle,
      serverPreferences: () => ({ mode: 'replace' }),
    })(f.source as unknown as Message);
    assert.equal(f.events.includes('delete original'), false);
    assert.equal(f.events.includes('delete replacement'), true, JSON.stringify(f.logs));
  }
});

test('plain messages without a URL scheme return before reading preferences or scanning links', async () => {
  const f = fixture();
  f.source.content = 'just normal chat with no links at all';
  let preferenceReads = 0, enabledReads = 0;
  await createLinkRepostHandler(CHANNEL_ID, f.log, undefined, {
    serverPreferences: () => { preferenceReads++; return {}; },
    serverEnabled: () => { enabledReads++; return true; },
  })(f.source as unknown as Message);
  assert.equal(preferenceReads, 0);
  assert.equal(enabledReads, 0);
  assert.deepEqual(f.events, []);
});

test('Replace mode adds controls only after source deletion finishes', async () => {
  const f = fixture();
  const order: string[] = [];
  let releaseDelete: (() => void) | undefined;
  const originalDelete = f.source.delete;
  f.source.delete = async () => {
    order.push('delete-start');
    await new Promise<void>(resolve => { releaseDelete = resolve; });
    order.push('delete-end');
    return originalDelete();
  };
  const send = f.source.channel.send;
  f.source.channel.send = async options => {
    const rep = await send(options);
    rep.id = '100000000000000099';
    const origEdit = rep.edit;
    rep.edit = async editOpts => {
      order.push('controls-edit');
      return origEdit(editOpts);
    };
    return rep;
  };
  f.source.author.id = '100000000000000001';
  f.source.channelId = '100000000000000002';
  f.source.guildId = '100000000000000003';
  const pending = createLinkRepostHandler(f.source.channelId, f.log, undefined, {
    rememberRepost: async () => true,
  })(f.source as unknown as Message);
  for (let i = 0; i < 40 && !releaseDelete; i++) await new Promise(r => setTimeout(r, 5));
  assert.ok(releaseDelete, 'expected source deletion to start');
  await new Promise(r => setTimeout(r, 15));
  assert.equal(order.includes('controls-edit'), false, 'controls edit must wait until source deletion finishes');
  releaseDelete();
  await pending;
  assert.deepEqual(order, ['delete-start', 'delete-end', 'controls-edit']);
});
