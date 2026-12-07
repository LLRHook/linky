import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strictHttpsUrl } from '../src/services/LinkTokens';
import { parseSocialUrl, rewriteSocialLinks } from '../src/services/SocialProviders';

interface FeedSource {
  id: string;
  channelId: string;
  kind: 'bot' | 'webhook' | 'human';
  authorId: string;
  applicationId: string | null;
  webhookId: string | null;
  replyTo: string | null;
  partial: boolean;
  version: number;
  content: unknown;
  displayName: string;
}

// A finite in-memory model of a proposed feed boundary, not a Discord adapter.
class FeedEvaluation {
  readonly channelId = '100000000000000001';
  readonly appId = '200000000000000002';
  readonly webhookId = '300000000000000003';
  readonly linkyId = '400000000000000004';
  enabled = true;
  canSend = true;
  canRemoveOwn = true;
  readonly versions = new Map<string, number>();
  readonly replies = new Map<string, ReturnType<FeedEvaluation['reply']>>();
  readonly pendingCleanup = new Set<string>();
  readonly operations: { action: 'sendReply' | 'removeReply'; sourceId: string }[] = [];

  approved(source: Readonly<FeedSource>): boolean {
    if (source.partial || source.channelId !== this.channelId || source.replyTo !== null ||
      source.authorId === this.linkyId || source.applicationId === this.linkyId) return false;
    if (source.kind === 'bot') return source.webhookId === null &&
      source.applicationId === this.appId && source.authorId === this.appId;
    return source.kind === 'webhook' && source.webhookId === this.webhookId && source.authorId === this.webhookId;
  }

  preview(content: unknown): string | null {
    if (typeof content !== 'string' || content.length > 2048 || /[?#]/.test(content)) return null;
    const url = strictHttpsUrl(content);
    if (!url || !parseSocialUrl(content)) return null;
    const rewritten = rewriteSocialLinks(content);
    return rewritten !== content ? rewritten : null;
  }

  reply(source: Readonly<FeedSource>, url: string) {
    const sender = source.kind === 'webhook' ? `webhook ${source.webhookId}` : `bot app ${source.applicationId}`;
    return { sourceId: source.id, channelId: source.channelId, url, original: source.content,
      attribution: `Feed sender: ${sender}`, humanRemoveOwner: null, allowedMentions: { parse: [] },
      canDeleteSource: false, canSuppressSource: false, canEditSource: false };
  }

  // The returned completion models an awaited lookup and its final policy recheck.
  prepare(source: Readonly<FeedSource>): () => void {
    if (!this.approved(source) || !this.enabled || !Number.isSafeInteger(source.version) || source.version < 0 ||
      source.version <= (this.versions.get(source.id) ?? -1)) return () => {};
    if (!this.versions.has(source.id) && this.versions.size >= 100) return () => {};
    this.versions.set(source.id, source.version);
    this.removeReply(source.id);
    const url = this.preview(source.content);
    if (!url) return () => {};
    return () => {
      if (!this.enabled || !this.canSend || !this.approved(source)) return;
      if (this.versions.get(source.id) !== source.version || this.pendingCleanup.has(source.id)) return;
      this.replies.set(source.id, this.reply(source, url));
      this.operations.push({ action: 'sendReply', sourceId: source.id });
    };
  }

  removeReply(sourceId: string): void {
    if (!this.replies.has(sourceId)) return;
    if (!this.canRemoveOwn) { this.pendingCleanup.add(sourceId); return; }
    this.replies.delete(sourceId);
    this.pendingCleanup.delete(sourceId);
    this.operations.push({ action: 'removeReply', sourceId });
  }

  deleteSource(sourceId: string): void {
    if (!this.versions.has(sourceId)) return;
    this.versions.set(sourceId, Number.MAX_SAFE_INTEGER);
    this.removeReply(sourceId);
  }

  disable(): void {
    this.enabled = false;
    for (const sourceId of this.replies.keys()) this.removeReply(sourceId);
  }

  retryCleanup(): void {
    for (const sourceId of [...this.pendingCleanup]) this.removeReply(sourceId);
  }
}

function source(overrides: Partial<FeedSource> = {}): Readonly<FeedSource> {
  return Object.freeze({ id: '500000000000000005', channelId: '100000000000000001', kind: 'bot',
    authorId: '200000000000000002', applicationId: '200000000000000002', webhookId: null,
    replyTo: null, partial: false, version: 0, content: 'https://x.com/jack/status/20',
    displayName: 'A claimed publisher', ...overrides });
}

function receive(model: FeedEvaluation, event: Readonly<FeedSource>): void {
  const before = structuredClone(event);
  model.prepare(event)();
  assert.deepEqual(event, before, 'never mutate the feed source');
}

test('feed evaluation: only exact external app or webhook in one channel can reply with actual sender', () => {
  for (const event of [source(), source({ kind: 'webhook', applicationId: null,
    authorId: '300000000000000003', webhookId: '300000000000000003' })]) {
    const model = new FeedEvaluation();
    receive(model, event);
    const reply = model.replies.get(event.id)!;
    assert.ok(reply);
    assert.equal(reply.url, 'https://fixupx.com/jack/status/20');
    assert.equal(reply.channelId, event.channelId);
    assert.equal(reply.original, event.content);
    assert.equal(reply.attribution, event.kind === 'bot'
      ? 'Feed sender: bot app 200000000000000002' : 'Feed sender: webhook 300000000000000003');
    assert.equal(reply.attribution.includes(event.displayName), false);
    assert.equal(reply.humanRemoveOwner, null);
    assert.deepEqual(reply.allowedMentions, { parse: [] });
    assert.equal(reply.canDeleteSource, false);
    assert.equal(reply.canSuppressSource, false);
    assert.equal(reply.canEditSource, false);
    assert.deepEqual(model.operations, [{ action: 'sendReply', sourceId: event.id }]);
  }
});

test('feed evaluation: rejects own posts, impersonation, anonymous and mismatched feeds and channel scope', () => {
  const denied: Partial<FeedSource>[] = [
    { channelId: '100000000000000099' }, { applicationId: null }, { applicationId: '200000000000000099' },
    { authorId: '200000000000000099' }, { kind: 'human' }, { partial: true },
    { authorId: '400000000000000004', applicationId: '400000000000000004' },
    { kind: 'webhook', authorId: '300000000000000003', webhookId: null, applicationId: null },
    { kind: 'webhook', authorId: '300000000000000003', webhookId: '300000000000000099' },
    { kind: 'webhook', authorId: '300000000000000099', webhookId: '300000000000000003' },
    { kind: 'webhook', authorId: '300000000000000003', webhookId: '300000000000000003', applicationId: '400000000000000004' },
    { webhookId: '300000000000000003' },
    { kind: 'human', displayName: 'Approved bot app 200000000000000002', content: 'https://x.com/jack/status/20' },
    { applicationId: '200000000000000099', displayName: 'A claimed publisher' },
  ];
  for (const overrides of denied) {
    const model = new FeedEvaluation();
    receive(model, source(overrides));
    assert.equal(model.replies.size, 0, JSON.stringify(overrides));
    assert.deepEqual(model.operations, []);
  }
});

test('feed evaluation: duplicate, replayed, mirrored replies and stale completions cannot loop', () => {
  const model = new FeedEvaluation();
  const event = source();
  receive(model, event);
  receive(model, event);
  receive(model, source({ version: 1, content: 'https://x.com/jack/status/21' }));
  receive(model, event);
  assert.equal(model.operations.filter(operation => operation.action === 'sendReply').length, 2);
  assert.equal(model.replies.get(event.id)?.url, 'https://fixupx.com/jack/status/21');
  for (const replyTo of [event.id, '600000000000000006']) {
    receive(model, source({ id: '700000000000000007', replyTo }));
    assert.equal(model.replies.has('700000000000000007'), false, 'even an approved feed cannot mirror a reply');
  }
  const stale = model.prepare(source({ version: 2 }));
  receive(model, source({ version: 3, content: 'https://x.com/jack/status/23' }));
  stale();
  assert.equal(model.replies.get(event.id)?.url, 'https://fixupx.com/jack/status/23');
});

test('feed evaluation: edits and source deletion clean only the associated bot reply', () => {
  const model = new FeedEvaluation();
  const event = source();
  receive(model, event);
  receive(model, source({ id: '500000000000000099' }));
  receive(model, source({ version: 1, content: 'https://x.com/jack/status/24' }));
  assert.equal(model.replies.get(event.id)?.url, 'https://fixupx.com/jack/status/24');
  assert.equal(model.replies.size, 2);
  model.deleteSource(event.id);
  assert.equal(model.replies.has(event.id), false);
  assert.equal(model.replies.size, 1, 'unrelated reply survives');
  receive(model, source({ version: 2 }));
  assert.equal(model.replies.has(event.id), false, 'deleted source cannot be replayed');
  model.deleteSource('unknown');
  assert.equal(model.versions.has('unknown'), false);
  assert.ok(model.operations.every(operation => ['sendReply', 'removeReply'].includes(operation.action)));
});

test('feed evaluation: late disable, permission loss and source deletion prevent pending publication', () => {
  for (const stop of ['disable', 'permission', 'delete'] as const) {
    const model = new FeedEvaluation();
    const finish = model.prepare(source());
    if (stop === 'disable') model.disable();
    if (stop === 'permission') model.canSend = false;
    if (stop === 'delete') model.deleteSource(source().id);
    finish();
    assert.equal(model.replies.size, 0, stop);
    assert.deepEqual(model.operations, [], stop);
  }
  const model = new FeedEvaluation();
  receive(model, source());
  model.canRemoveOwn = false;
  model.disable();
  assert.equal(model.pendingCleanup.size, 1, 'lost cleanup permission is explicit, not a success');
  model.canRemoveOwn = true;
  model.retryCleanup();
  assert.equal(model.replies.size, 0);
  assert.equal(model.pendingCleanup.size, 0);
});

test('feed evaluation: malformed edits remove stale replies and bounded state refuses excess work', () => {
  for (const content of [null, {}, '', 'x'.repeat(2049), 'https://x.com/jack/status/20?data=fixture',
    'https://x.com/jack/status/20#data', 'http://x.com/jack/status/20', 'https://member@x.com/jack/status/20',
    'https://x.com:443/jack/status/20', 'https://x.com/profile', 'https://attacker.example/post/20',
    '||https://x.com/jack/status/20||', '!nolinky https://x.com/jack/status/20',
    'https://x.com/jack/status/20 https://x.com/jack/status/21', '@everyone https://x.com/jack/status/20']) {
    const model = new FeedEvaluation();
    receive(model, source());
    receive(model, source({ version: 1, content }));
    assert.equal(model.replies.size, 0, JSON.stringify(content));
    assert.equal(model.operations.filter(operation => operation.action === 'sendReply').length, 1);
  }
  for (const version of [-1, NaN, Infinity, 0.5]) {
    const model = new FeedEvaluation();
    receive(model, source({ version }));
    assert.equal(model.replies.size, 0);
  }
  const model = new FeedEvaluation();
  for (let i = 0; i < 101; i++) receive(model, source({ id: `fixture-${i}` }));
  assert.equal(model.versions.size, 100);
  assert.equal(model.replies.size, 100);
  assert.equal(model.replies.has('fixture-100'), false);
});
