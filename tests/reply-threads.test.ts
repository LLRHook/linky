import { sanitizeReplyText } from '../src/services/ReplyText';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Collection, ComponentType, MessageType, type ButtonInteraction, type ThreadChannel } from 'discord.js';
import { REPLY_PAGE_MARKER, ReplyThreads } from '../src/services/ReplyThreads';
import { readReplyThreadHistory } from '../src/services/ReplyCreationHistory';
import { ReplyCleanupJournal } from '../src/services/ReplyCleanupJournal';
import { removeManual } from '../src/commands/fix';
import { RepostRegistry } from '../src/services/RepostRegistry';

const failure = (code: number) => Object.assign(new Error('Discord failure'), { code });
/** A thread an earlier version opened: one marked page by the bot and one member message. */
function harness() {
  let fetchCode = 0;
  const deleted: string[] = [];
  const stored = (id: string, author: string, marked: boolean) => ({ type: MessageType.Default, id, author: { id: author }, createdTimestamp: Date.now(),
    components: marked ? [{ type: ComponentType.Container, id: REPLY_PAGE_MARKER, components: [] }] : [], delete: async () => { deleted.push(id); } });
  const own = stored('31', 'bot', true), member = stored('32', 'member', false);
  const thread = { id: '100', guildId: 'guild', parentId: 'channel', ownerId: 'bot', archived: false, locked: false, name: '',
    messages: { fetch: async () => new Collection([['31', own], ['32', member]]) },
    permissionsFor: () => ({ has: () => false }), bulkDelete: async () => {},
    setName: async (name: string) => { thread.name = name; }, setArchived: async (value: boolean) => { thread.archived = value; } };
  const manager = new ReplyThreads({ botUserId: () => 'bot', history: new Set(['100']),
    fetchThread: async () => { if (fetchCode) throw failure(fetchCode); return thread as unknown as ThreadChannel; } });
  return { manager, thread, deleted, set fetchCode(value: number) { fetchCode = value; } };
}

test('buttons from earlier versions answer privately and touch nothing', async () => {
  const manager = new ReplyThreads({ botUserId: () => 'bot', history: new Set(), fetchThread: async () => assert.fail('No thread may be read') });
  const answers: { content: string; flags: number; allowedMentions: unknown }[] = [];
  const click = (customId: string) => manager.handle({ customId, reply: async (payload: typeof answers[number]) => { answers.push(payload); } } as unknown as ButtonInteraction);
  for (const id of ['linky:replies:x:20:NASA', 'linky:replies:bsky:did:plc:a/b', 'linky:replies:linkedin:7', 'linky:yt:replies:dQw4w9WgXcQ']) assert.equal(await click(id), true);
  assert.equal(answers.length, 4);
  for (const answer of answers) { assert.match(answer.content, /no longer opens reply threads/); assert.equal(answer.flags, 64); assert.deepEqual(answer.allowedMentions, { parse: [] }); }
  for (const id of ['linky:remove', 'linky:yt:stats:dQw4w9WgXcQ', 'prefix:linky:replies:x']) assert.equal(await click(id), false);
  assert.equal(answers.length, 4);
});

test('cleanup is needed for a missing parent, a thread flag or a remembered thread', () => {
  const { manager } = harness();
  assert.equal(manager.needsCleanup('1', null), true); assert.equal(manager.needsCleanup('1', { hasThread: true }), true);
  assert.equal(manager.needsCleanup('100', { hasThread: false }), true); assert.equal(manager.needsCleanup('1', { hasThread: false }), false);
});

test('the saved thread history is read, never written; an unusable file is reported and left in place', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'linky-history-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'history.json'), warnings: string[] = [], warn = (reason: string) => { warnings.push(reason); };
  assert.equal(readReplyThreadHistory(path, warn).size, 0); assert.deepEqual(warnings, [], 'a missing file is normal');
  await writeFile(path, '["333333333333333333"]\n');
  assert.deepEqual([...readReplyThreadHistory(path, warn)], ['333333333333333333']); assert.deepEqual(warnings, []);
  for (const text of ['{bad', '{}', '["x"]', `["333333333333333333"${' '.repeat(2_400_002)}]`]) {
    await writeFile(path, text); warnings.length = 0;
    assert.equal(readReplyThreadHistory(path, warn).size, 0); assert.equal(warnings.length, 1); assert.equal(await readFile(path, 'utf8'), text);
  }
});

test('cleanup keeps members and renames/archives; 10003 is done', async () => {
  const h = harness(); await h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' });
  assert.deepEqual(h.deleted, ['31']); assert.equal(h.thread.name, 'Replies removed'); assert.equal(h.thread.archived, true);
  h.fetchCode = 10003; await h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' });
});
test('manual Remove cleans its thread; failed journal survives restart; registry sweep leaves manual output alone', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'F2-replies-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const target = { guildId: '111111111111111111', channelId: '222222222222222222', threadId: '333333333333333333' };
  const path = join(dir, 'cleanup.json'); let fail = true, attempts = 0;
  const clean = async () => { attempts++; if (fail) throw Error('transient'); };
  const journal = new ReplyCleanupJournal(path, clean, () => {});
  let removed = false;
  const interaction = { customId: 'linky:remove-manual', guildId: target.guildId, channelId: target.channelId,
    applicationId: 'bot', client: { user: { id: 'bot' } }, user: { id: 'owner' },
    message: { id: target.threadId, author: { id: 'bot' }, webhookId: 'bot', interactionMetadata: { user: { id: 'owner' } } },
    deferUpdate: async () => {}, followUp: async (value: { flags: number; content: string }) => { assert.equal(value.flags, 64); assert.match(value.content, /Could not remove/); }, deleteReply: async () => { removed = true; } };
  await removeManual(interaction as unknown as ButtonInteraction, undefined, entry => journal.enqueue(entry));
  assert.ok(removed); assert.equal(attempts, 1); assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), [target]);
  fail = false; const restarted = new ReplyCleanupJournal(path, clean, () => {}); await restarted.sweep();
  assert.equal(attempts, 2); assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), []);
  const registry = new RepostRegistry({ path: join(dir, 'reposts.json'), botUserId: '444444444444444444', canRetry: async () => false, fetchMessage: async () => { throw Error('Manual output must not be fetched'); } });
  await registry.sweep(); assert.equal(registry.findByReplacement(target.threadId), undefined);
});

test('unknown thread and lost access clear the durable manual cleanup journal', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'F2-journal-')); t.after(() => rm(dir, { recursive: true, force: true }));
  for (const error of [10003, 50001, 50013]) {
    const h = harness(); h.fetchCode = error;
    const path = join(dir, `${error}.json`);
    const journal = new ReplyCleanupJournal(path, entry => h.manager.cleanup(entry), () => assert.fail('terminal cleanup must succeed'));
    await journal.enqueue({ guildId: '111111111111111111', channelId: '222222222222222222', threadId: '333333333333333333' });
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), []);
  }
});

test('10008 on one copied message still deletes the rest and archives', async () => {
  const h = harness(); const messages = await h.thread.messages.fetch();
  messages.get('31')!.delete = async () => { throw failure(10008); };
  messages.set('33', { ...messages.get('31')!, id: '33', delete: async () => { h.deleted.push('33'); } });
  h.thread.messages.fetch = async () => messages;
  await h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' });
  assert.deepEqual(h.deleted, ['33']); assert.equal(h.thread.name, 'Replies removed'); assert.equal(h.thread.archived, true);
});
test('manual removal reserves intent first; write failure preserves parent; crash after reserve recovers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'F2-manual-reserve-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const target = { guildId: '111111111111111111', channelId: '222222222222222222', threadId: '333333333333333333' };
  let deleted = false, cleaned = false;
  const interaction = { customId: 'linky:remove-manual', guildId: target.guildId, channelId: target.channelId,
    applicationId: 'bot', client: { user: { id: 'bot' } }, user: { id: 'owner' },
    message: { id: target.threadId, author: { id: 'bot' }, webhookId: 'bot', interactionMetadata: { user: { id: 'owner' } } },
    deferUpdate: async () => {}, followUp: async (value: { flags: number; content: string }) => { assert.equal(value.flags, 64); assert.match(value.content, /Could not remove/); }, deleteReply: async () => { deleted = true; } } as unknown as ButtonInteraction;
  await removeManual(interaction, undefined, undefined, async () => { throw Error('disk full'); });
  assert.equal(deleted, false);
  const path = join(dir, 'journal.json'); const journal = new ReplyCleanupJournal(path, async () => { cleaned = true; }, () => {});
  await removeManual(interaction, undefined, async () => { throw Error('crash before drain'); }, entry => journal.reserve(entry));
  assert.equal(deleted, true); assert.equal(cleaned, false);
  await new ReplyCleanupJournal(path, async () => { cleaned = true; }, () => {}).sweep();
  assert.equal(cleaned, true); assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), []);
});


test('sanitized text stays within 500 serialized characters without cutting escapes or mention guards', () => {
  const text = sanitizeReplyText('*@'.repeat(500), 500, true);
  assert.ok(text.length <= 500); assert.ok(!text.endsWith('\\')); assert.doesNotMatch(text, /@(?!\u200b)/);
});


test('periodic sweep preserves a reservation while parent deletion is pending and recovers after restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'F2-reservation-race-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'cleanup.json'), target = { guildId: '111111111111111111', channelId: '222222222222222222', threadId: '333333333333333333' };
  let cleanups = 0;
  const journal = new ReplyCleanupJournal(path, async () => { cleanups++; }, () => {});
  let deleting!: () => void, releaseDelete!: () => void;
  const deletionStarted = new Promise<void>(resolve => { deleting = resolve; });
  const deletion = new Promise<void>(resolve => { releaseDelete = resolve; });
  const interaction = { customId: 'linky:remove-manual', guildId: target.guildId, channelId: target.channelId,
    applicationId: 'bot', client: { user: { id: 'bot' } }, user: { id: 'owner' },
    message: { id: target.threadId, author: { id: 'bot' }, webhookId: 'bot', interactionMetadata: { user: { id: 'owner' } } },
    deferUpdate: async () => {}, followUp: async (value: { flags: number; content: string }) => { assert.equal(value.flags, 64); assert.match(value.content, /Could not remove/); }, deleteReply: async () => { deleting(); await deletion; } } as unknown as ButtonInteraction;
  const removal = removeManual(interaction, undefined, async () => { throw Error('crash before enqueue'); }, entry => journal.reserve(entry));
  await deletionStarted; await journal.sweep();
  assert.equal(cleanups, 0); assert.equal(journal.has(target.threadId), true);
  releaseDelete(); await removal;
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), [target]);
  const restarted = new ReplyCleanupJournal(path, async () => { cleanups++; }, () => {});
  await restarted.sweep(); assert.equal(cleanups, 1); assert.equal(restarted.has(target.threadId), false);
});

test('cleanup refuses a member-owned thread without mutating it', async () => {
  const h = harness(); h.thread.ownerId = 'member';
  await h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' });
  assert.deepEqual(h.deleted, []); assert.equal(h.thread.name, ''); assert.equal(h.thread.archived, false);
});
test('cleanup reopens a 24-hour auto-archived thread before deleting pages', async () => {
  const h = harness(); h.thread.archived = true; const events: string[] = [];
  const fetch = h.thread.messages.fetch;
  h.thread.messages.fetch = async () => { assert.equal(h.thread.archived, false, 'archived threads must be reopened'); events.push('fetch'); return fetch(); };
  h.thread.setArchived = async value => { events.push(`archive:${value}`); h.thread.archived = value; };
  await h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' });
  assert.deepEqual(events, ['archive:false', 'fetch', 'archive:true']); assert.deepEqual(h.deleted, ['31']);
});
for (const failureCode of [0, 50034]) test(`cleanup pages oldest first, splits fourteen-day messages and exercises bulk deletion (${failureCode})`, async () => {
  const h = harness(); const sample = (await h.thread.messages.fetch()).get('31')!;
  const all = new Collection<string, typeof sample>();
  const old = Date.now() - 15 * 86400_000;
  for (let index = 101; index <= 305; index++) {
    const id = String(index); all.set(id, { ...sample, id, author: { id: index <= 104 ? 'bot' : 'member' },
      createdTimestamp: index === 101 ? old : Date.now(), delete: async () => { h.deleted.push(id); } });
  }
  const cursors: string[] = [], batches: string[][] = [];
  h.thread.permissionsFor = () => ({ has: () => true });
  h.thread.messages.fetch = (async (options: { after: string; before?: string }) => {
    assert.equal(options.before, undefined); cursors.push(options.after);
    return new Collection([...all].filter(([id]) => BigInt(id) > BigInt(options.after)).slice(0, 100).reverse());
  }) as typeof h.thread.messages.fetch;
  h.thread.bulkDelete = (async (messages: typeof sample[]) => {
    batches.push(messages.map(value => value.id));
    assert.ok(messages.every(value => value.createdTimestamp > Date.now() - 14 * 86400_000));
    if (failureCode) throw failure(failureCode);
  }) as typeof h.thread.bulkDelete;
  if (failureCode) {
    await assert.rejects(h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' }), { code: 50034 });
    assert.equal(h.thread.archived, false);
  } else {
    await h.manager.cleanup({ guildId: 'guild', channelId: 'channel', threadId: '100' });
    assert.deepEqual(cursors, ['100', '200', '300']);
    assert.deepEqual(batches, [['104', '103', '102']]); assert.deepEqual(h.deleted, ['101']);
    assert.equal(h.thread.archived, true);
  }
});
test('manual removal deletion rejection sends a private failure notice and releases held intent', async () => {
  let released = false; const notices: unknown[] = [];
  const interaction = { customId: 'linky:remove-manual', guildId: 'guild', channelId: 'channel', applicationId: 'bot',
    client: { user: { id: 'bot' } }, user: { id: 'owner' }, message: { id: '100', author: { id: 'bot' }, webhookId: 'bot', interactionMetadata: { user: { id: 'owner' } } },
    deferUpdate: async () => {}, deleteReply: async () => { throw Error('delete failed'); }, followUp: async (payload: unknown) => { notices.push(payload); } };
  assert.equal(await removeManual(interaction as unknown as ButtonInteraction, undefined, undefined, async () => {}, async () => { released = true; }), true);
  assert.equal(released, true); assert.deepEqual(notices, [{ content: 'Could not remove this preview. Try again.', flags: 64, allowedMentions: { parse: [] } }]);
});
