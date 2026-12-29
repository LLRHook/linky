import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { MessageFlags, MessageFlagsBitField, type APIEmbed, type InteractionReplyOptions, type Message, type MessageEditOptions } from 'discord.js';
import { manualButtons } from '../src/commands/fixMedia';
import { directVideoButton, directVideoDetails, enrichManualYouTube } from '../src/commands/fixYouTube';
import { parseYouTubeUrl, type YouTubeStatistics } from '../src/services/YouTube';
import { YouTubeStats, YOUTUBE_STATS_TTL } from '../src/services/YouTubeStats';
import { botMessage, loadedComponents, TEST_BOT_ID, TEST_GUILD_ID } from './support/discord';

type Options = Parameters<typeof enrichManualYouTube>[0];
const video = parseYouTubeUrl('https://youtu.be/abcdefghijk?t=2m3s')!;
const stats = { viewCount: '12345', likeCount: '0', commentCount: '5',
  topComment: { author: 'Ada', text: 'Good @everyone https://example.test/unsafe' } };
const result = new Map([[video.id, stats]]);
const quiet = { parse: [], roles: [], users: [], repliedUser: false };
const buttons = manualButtons([{ source: video.url }]).rows().map(row => row.toJSON());

test('a DM participant can ask for private video details, bounded by the post and viewer preferences', async () => {
  for (const choice of ['full', 'counts', 'viewer-off', 'changed', 'preview', 'expired', 'guild', 'foreign', 'missing', 'outage']) {
    const replies: InteractionReplyOptions[] = [], requests: string[] = [];
    const message = { content: video.url, author: { id: TEST_BOT_ID }, webhookId: 'app', channelId: 'dm',
      interactionMetadata: { user: { id: 'sender' } }, createdTimestamp: Date.now() };
    if (choice === 'expired') message.createdTimestamp -= YOUTUBE_STATS_TTL;
    if (choice === 'foreign') message.webhookId = 'other';
    if (choice === 'missing') message.content = 'https://example.test/';
    const button = directVideoButton(choice !== 'counts').toJSON();
    assert('custom_id' in button);
    const interaction = {
      customId: button.custom_id, user: { id: 'viewer' }, applicationId: 'app',
      guildId: choice === 'guild' ? TEST_GUILD_ID : null, client: { user: { id: TEST_BOT_ID } }, message, channelId: 'dm',
      reply: async (p: InteractionReplyOptions) => replies.push(p),
      deferReply: async (p: InteractionReplyOptions) => replies.push(p),
      editReply: async (p: InteractionReplyOptions) => replies.push(p),
    } as unknown as Parameters<typeof directVideoDetails>[0];
    assert(await directVideoDetails(interaction, async (ids, display) => {
      assert.deepEqual(ids, [video.id]);
      requests.push(display!);
      if (choice === 'outage') throw new Error('offline');
      return result;
    }, user => {
      assert.equal(user, 'viewer');
      return { replies: choice !== 'viewer-off', youtubeDisplay: choice === 'preview' ||
        (choice === 'changed' && requests.length) ? 'preview' : 'counts-and-comment' };
    }));
    assert.equal(replies[0].flags, MessageFlags.Ephemeral);
    assert.equal(JSON.stringify(replies).includes('Top comment'), choice === 'full', choice);
    assert.equal(JSON.stringify(replies).includes('Views'), ['full', 'counts', 'viewer-off'].includes(choice), choice);
    assert.deepEqual(requests, ['preview', 'expired', 'guild', 'foreign', 'missing'].includes(choice) ? [] :
      [choice === 'viewer-off' || choice === 'counts' ? 'counts' : 'counts-and-comment']);
  }
});

function fixture(direct = false) {
  const edits: MessageEditOptions[] = [], followUps: InteractionReplyOptions[] = [], deleted: string[] = [];
  const lookups: unknown[] = [], writes: string[] = [], order: string[] = [];
  let now = 0;
  const native = botMessage({
    content: video.url, components: loadedComponents(buttons), flags: new MessageFlagsBitField(),
    edit: async (options: MessageEditOptions) => {
      edits.push(options);
      if (options.components) native.components = loadedComponents(options.components);
      if (options.content) native.content = options.content;
      order.push(options.content ? 'text' : 'controls');
    },
  });
  const manager = new YouTubeStats({
    path: join(tmpdir(), randomUUID()), botUserId: TEST_BOT_ID, now: () => now,
    write: async (_, data) => { writes.push(data); order.push('journal'); },
    fetchMessage: async () => native,
  });
  const interaction = {
    guildId: direct ? null : TEST_GUILD_ID,
    followUp: async (payload: InteractionReplyOptions) => { followUps.push(payload); return { id: 'details' }; },
    deleteReply: async (id: string) => { deleted.push(id); },
  };
  const options: Options = {
    direct, video, content: video.url, message: native as unknown as Message, current: async () => true,
    interaction: interaction as unknown as Options['interaction'],
    lookupYouTube: async (ids, display) => { lookups.push([ids, display]); return result; },
    publishYouTube: (message, cards) => manager.publish(message, cards),
  };
  const rows = () => native.components.map(row => row.toJSON());
  const checkNative = () => {
    assert.equal(native.content, video.url);
    assert.deepEqual(rows(), buttons);
    assert.equal(manager.canView(native, video.id), false);
  };
  return { options, interaction, native, edits, followUps, deleted, lookups, writes, order, rows, checkNative,
    expire: async () => { now += YOUTUBE_STATS_TTL; await manager.sweep(); } };
}

test('manual server video keeps native playback and manual controls through journaled enrichment and expiry', async () => {
  const f = fixture();
  await enrichManualYouTube({ ...f.options, replies: true });
  assert.deepEqual(f.lookups, [[[video.id], 'counts-and-comment']]);
  assert.deepEqual(f.order, ['journal', 'controls', 'text']);
  assert.deepEqual(f.rows()[0], buttons[0]);
  assert.match(JSON.stringify(f.rows()[1]), /12\.3K views.*0 likes.*5 comments.*Top comment/);
  assert.equal(f.native.content, video.url + '\n-# 💬 Top YouTube comment · **Ada**\n> Good @\u200beveryone \\[link\\]');
  assert.equal(f.followUps.length, 0);
  assert.deepEqual(JSON.parse(f.writes[0]), [{ kind: 'controls', channelId: f.native.channelId, messageId: f.native.id,
    videoIds: [video.id], expiresAt: YOUTUBE_STATS_TTL }]);
  await f.expire();
  f.checkNative();
  assert.deepEqual(JSON.parse(f.writes.at(-1)!), []);
  for (const edit of f.edits) {
    assert.deepEqual(edit.allowedMentions, quiet);
    assert.equal(edit.embeds, undefined);
  }
});

test('server replies govern inline text while display governs the private comment button', async () => {
  for (const display of ['counts', 'counts-and-comment'] as const) {
    const f = fixture();
    await enrichManualYouTube({ ...f.options, display, replies: display === 'counts' });
    assert.deepEqual(f.lookups, [[[video.id], display]]);
    assert.equal(f.native.content, video.url);
    assert.equal(f.edits.length, 1);
    assert.match(JSON.stringify(f.rows()), /linky:yt:stats:/);
    assert.equal(JSON.stringify(f.rows()).includes('linky:yt:comment:'), display === 'counts-and-comment');
  }
});

test('a DM delivers one private snapshot with counts and an inert attributed top comment by default', async () => {
  const f = fixture(true);
  await enrichManualYouTube(f.options);
  assert.deepEqual(f.lookups, [[[video.id], 'counts-and-comment']]);
  assert.deepEqual(f.order, []);
  f.checkNative();
  assert.equal(f.followUps.length, 1);
  const [reply] = f.followUps;
  assert.equal(reply.flags, MessageFlags.Ephemeral);
  assert.equal(reply.content, undefined);
  assert.equal(reply.components, undefined);
  assert.deepEqual(reply.allowedMentions, quiet);
  assert.equal(reply.embeds?.length, 1);
  const [card] = reply.embeds as APIEmbed[];
  assert.equal(card.url, video.url);
  assert.deepEqual(card.fields?.map(field => [field.name, field.value]), [
    ['Views', '**12,345**'], ['Likes', '**0**'], ['Comments', '**5**'],
    ['Top comment', 'Good @\u200beveryone \\[link\\]\n\nBy Ada'],
  ]);
  assert.deepEqual(f.deleted, []);
});

test('DM opt-down suppresses both comment lookup and display even if a cached result includes it', async () => {
  for (const overrides of [{ replies: false }, { display: 'counts' as const, replies: true }]) {
    const f = fixture(true);
    await enrichManualYouTube({ ...f.options, ...overrides, publishYouTube: undefined });
    assert.deepEqual(f.lookups, [[[video.id], 'counts']]);
    assert.equal(f.followUps.length, 1);
    assert.match(JSON.stringify(f.followUps), /12,345/);
    assert.doesNotMatch(JSON.stringify(f.followUps), /Ada|Top comment/);
    assert.deepEqual(f.order, []);
  }
});

test('disabled, already stale or untrackable requests skip lookup and all writes', async () => {
  for (const direct of [false, true]) {
    const f = fixture(direct);
    await enrichManualYouTube({ ...f.options, display: 'preview' });
    await enrichManualYouTube({ ...f.options, signal: AbortSignal.abort() });
    await enrichManualYouTube({ ...f.options, current: async () => false });
    await enrichManualYouTube({ ...f.options, lookupYouTube: undefined });
    if (!direct) {
      await enrichManualYouTube({ ...f.options, publishYouTube: undefined });
      f.native.flags.add(MessageFlags.Ephemeral);
      await enrichManualYouTube(f.options);
    }
    assert.deepEqual([f.lookups, f.order, f.followUps], [[], [], []]);
  }
});

test('provider failures, mismatched results and source changes during lookup leave only the native video', async () => {
  for (const direct of [false, true]) {
    const f = fixture(direct);
    await enrichManualYouTube({ ...f.options, lookupYouTube: async () => { throw new Error('offline'); } });
    await enrichManualYouTube({ ...f.options, lookupYouTube: async () => new Map([['other_video', stats]]) });
    await enrichManualYouTube({ ...f.options, lookupYouTube: async () => new Map([[video.id, {}]]) });
    let fresh = true;
    await enrichManualYouTube({ ...f.options, lookupYouTube: async () => { fresh = false; return result; }, current: async () => fresh });
    assert.deepEqual([f.order, f.followUps], [[], []]);
    f.checkNative();
  }
});

test('failed tracking or a refused private reply never causes a public fallback', async () => {
  const f = fixture();
  await enrichManualYouTube({ ...f.options, replies: true, publishYouTube: async () => null });
  await enrichManualYouTube({ ...f.options, replies: true, publishYouTube: async () => { throw new Error('offline'); } });
  assert.deepEqual([f.order, f.followUps], [[], []]);
  const dm = fixture(true);
  dm.interaction.followUp = async () => { throw new Error('refused'); };
  await enrichManualYouTube(dm.options);
  assert.deepEqual(dm.order, []);
  dm.checkNative();
});

test('stale control publication, uncertain text edits and failed final checks undo all tracked additions', async () => {
  for (const failure of ['controls', 'text', 'current']) {
    const f = fixture();
    const edit = f.native.edit;
    f.native.edit = async options => {
      await edit(options);
      if (failure === 'text' && f.edits.length === 2) throw new Error('response lost');
    };
    await enrichManualYouTube({ ...f.options, replies: true, current: async () => {
      if (failure === 'current' && f.edits.length === 2) throw new Error('source vanished');
      return failure !== 'controls' || !f.edits.length;
    } });
    assert.equal(f.edits.length, failure === 'controls' ? 2 : 3);
    assert.deepEqual(JSON.parse(f.writes.at(-1)!), []);
    f.checkNative();
  }
});

test('a stale DM follow-up is withdrawn without touching the original response', async () => {
  const f = fixture(true);
  await enrichManualYouTube({ ...f.options, current: async () => !f.followUps.length });
  assert.deepEqual(f.deleted, ['details']);
  f.checkNative();
});

test('a concurrent native edit is preserved and the new controls are withdrawn', async () => {
  const f = fixture();
  await enrichManualYouTube({ ...f.options, replies: true, publishYouTube: async (...args) => {
    const tracked = await f.options.publishYouTube!(...args);
    f.native.content = 'Changed while tracking';
    return tracked;
  } });
  assert.equal(f.native.content, 'Changed while tracking');
  assert.deepEqual(f.rows(), buttons);
  assert.deepEqual(JSON.parse(f.writes.at(-1)!), []);
});

test('a missing comment still leaves counts in both contexts', async () => {
  for (const direct of [false, true]) {
    const f = fixture(direct);
    await enrichManualYouTube({ ...f.options, replies: true, lookupYouTube: async () =>
      new Map([[video.id, { viewCount: '9' }]]) });
    const payload = JSON.stringify(direct ? f.followUps : f.rows());
    assert.match(payload, /9 views|Views/);
    assert.doesNotMatch(payload, /Top comment/);
    assert.equal(f.native.content, video.url);
  }
});

test('queued lookups time out and late data cannot start a publication', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const direct of [false, true]) {
    const f = fixture(direct);
    let finish!: (value: Map<string, YouTubeStatistics>) => void;
    const pending = enrichManualYouTube({ ...f.options, lookupYouTube: () => new Promise(resolve => { finish = resolve; }) });
    await nextTurn();
    t.mock.timers.tick(12_000);
    await pending;
    finish(result);
    await nextTurn();
    assert.deepEqual([f.order, f.followUps], [[], []]);
  }
});

test('cancellation undoes a late control write once it settles', async () => {
  const f = fixture(), controller = new AbortController();
  let finish!: () => void;
  const pending = enrichManualYouTube({ ...f.options, replies: true, signal: controller.signal, publishYouTube: async (...args) => {
    await new Promise<void>(resolve => { finish = resolve; });
    return f.options.publishYouTube!(...args);
  } });
  await nextTurn();
  controller.abort();
  await pending;
  finish();
  await nextTurn();
  assert.equal(f.edits.length, 2);
  assert.deepEqual(JSON.parse(f.writes.at(-1)!), []);
  f.checkNative();
});

test('a late private reply after timeout is withdrawn without a second send', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  const followUp = f.interaction.followUp;
  let finish!: () => void;
  f.interaction.followUp = async payload => {
    await new Promise<void>(resolve => { finish = resolve; });
    return followUp(payload);
  };
  const pending = enrichManualYouTube(f.options);
  await nextTurn();
  t.mock.timers.tick(12_000);
  await pending;
  finish();
  await nextTurn();
  assert.equal(f.followUps.length, 1);
  assert.deepEqual(f.deleted, ['details']);
  f.checkNative();
});
