import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkEmbeds, runEmbedCheck } from '../ops/preview-embed-check.mjs';
import { PreviewWatcher } from '../dist/services/PreviewWatcher.js';

const entry = { source: 'https://x.com/jack/status/20', expect: 'text' };
const channelId = '1'.repeat(18), token = 'synthetic-operator-credential';
const now = () => new Date('2026-12-07T12:00:00Z');
function fixture({ fail = false, abort, gateway = false, deletionFailures = 0, url, sendFailure = false, absent = false, errorCard = false, urlLess = false, extraWrong = false, earlyWrongThenErrorCard = false } = {}) {
  const client = new EventEmitter(); client.user = { id: 'test-bot' };
  const watcher = new PreviewWatcher(client, { gatewayWaitMs: 0, reconcileTimeoutMs: 1 });
  let sent = 0, deleted = 0, closed = 0;
  const wrongEmbed = { url: 'https://fixupx.com/jack/status/21', title: 'other', description: 'Wrong post' };
  const embed = urlLess ? { title: 'Unlinked card' }
    : { url: url ?? 'https://fixupx.com/jack/status/20', title: errorCard ? 'Post unavailable' : 'jack',
        description: errorCard ? '' : 'Public text' };
  const embeds = extraWrong ? [embed, wrongEmbed] : [embed];
  const message = { id: 'owned-test-message', channelId, author: client.user,
    embeds: gateway || absent || earlyWrongThenErrorCard ? [] : embeds.map(item => ({ toJSON: () => item })), fetch: async () => ({ embeds: [] }),
    delete: async () => { deleted++; if (deleted <= deletionFailures) throw Error('private-error-details'); } };
  const session = async () => ({ watcher: fail ? { arm: () => ({ verify: async () => { throw Error('private'); }, close() {} }), close() {} } : watcher,
    channel: { send: async payload => {
      sent++; assert.deepEqual(payload.allowedMentions, { parse: [] });
      assert.equal(payload.content, 'https://fixupx.com/jack/status/20');
      if (sendFailure) throw Error('private send failure');
      if (earlyWrongThenErrorCard) {
        client.emit('raw', { t: 'MESSAGE_CREATE', d: { id: message.id, channel_id: channelId, author: client.user, embeds: [wrongEmbed] } });
        client.emit('raw', { t: 'MESSAGE_UPDATE', d: { id: message.id, channel_id: channelId, author: client.user, embeds: [embed] } });
      } else if (gateway && !absent) {
        client.emit('raw', { t: 'MESSAGE_UPDATE', d: { id: message.id, channel_id: channelId, author: client.user, embeds } });
      }
      abort?.abort(); return message;
    } }, close: async () => { closed++; watcher.close(); } });
  return { options: { token, channelId, now, session, normalize: async content => ({ content }) },
    state: () => ({ sent, deleted, closed, listeners: client.listenerCount('raw') }) };
}

test('Discord stage refuses absent explicit credentials or authorized channel before connection', async () => {
  let connected = 0;
  for (const auth of [{}, { token }, { channelId }, { token, channelId: 'invalid' }]) {
    await assert.rejects(checkEmbeds([entry], { ...auth, session: async () => { connected++; } }), /explicit_token/);
  }
  assert.equal(connected, 0);
  let output = '';
  assert.equal(await runEmbedCheck(['--channel', channelId], { env: {}, write: value => { output += value; } }), 2);
  assert(!output.includes(channelId)); assert(!output.includes(token));
});

test('real PreviewWatcher reports dated matched identity from REST or early Gateway and deletes its message', async () => {
  for (const gateway of [false, true]) {
    const f = fixture({ gateway });
    const report = await checkEmbeds([entry], f.options);
    assert.equal(report.scope, 'discord-embed-only');
    assert.equal(report.rows[0].date, '2026-12-07T12:00:00.000Z');
    assert.equal(report.rows[0].provider, 'fixupx'); assert.equal(report.rows[0].status, 'confirmed');
    // sha256 of the matched normalized identity x:20, never a raw source or Discord ID.
    assert.equal(report.rows[0].observedIdentity, 'sha256:' + createHash('sha256').update('x:20').digest('hex'));
    assert.equal(report.rows[0].cleanup, 'deleted');
    const output = JSON.stringify(report);
    for (const privateValue of [channelId, token, entry.source, 'owned-test-message', 'test-bot']) assert(!output.includes(privateValue));
    assert.deepEqual(f.state(), { sent: 1, deleted: 1, closed: 1, listeners: 0 });
  }
});

test('wrong identity, missing required video, failed sends and unsupported entries never confirm', async () => {
  for (const scenario of ['wrong-identity', 'video', 'send-failure', 'unsupported']) {
    const f = fixture({ url: scenario === 'wrong-identity' ? 'https://fixupx.com/jack/status/21' : undefined,
      sendFailure: scenario === 'send-failure' });
    const report = await checkEmbeds([{ ...entry, ...(scenario === 'video' ? { expect: 'video' } : {}),
      ...(scenario === 'unsupported' ? { source: 'https://x.com/not-a-post' } : {}) }], f.options);
    assert.equal(report.rows[0].status, scenario === 'unsupported' ? 'skipped' : 'unconfirmed');
    assert.equal(report.rows[0].observedIdentity, null);
    assert.equal(report.rows[0].cleanup, scenario === 'send-failure' ? 'failed' : scenario === 'unsupported' ? 'not-needed' : 'deleted');
    assert.equal(report.cleanupFailed, scenario === 'send-failure');
    assert.equal(f.state().deleted, ['unsupported', 'send-failure'].includes(scenario) ? 0 : 1);
    assert.equal(f.state().closed, 1);
  }
});

test('unavailable controls require a recognised provider error card with no non-error preview; silence stays unconfirmed and non-error previews fail', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'linky-unavailable-control-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const corpus = join(directory, 'corpus.json');
  await writeFile(corpus, JSON.stringify([{ ...entry, expect: 'unavailable' }]));
  for (const [scenario, expectedStatus, expectedExit, expectIdentity] of [
    [{ errorCard: true }, 'unavailable-met', 0, false],
    [{ errorCard: true, gateway: true }, 'unavailable-met', 0, false],
    [{ absent: true }, 'unconfirmed', 1, false],
    [{}, 'unexpected-preview', 1, true],
    [{ gateway: true }, 'unexpected-preview', 1, true],
    [{ url: 'https://fixupx.com/jack/status/21' }, 'unexpected-preview', 1, false],
    [{ url: 'https://fixupx.com/jack/status/21', gateway: true }, 'unexpected-preview', 1, false],
    [{ urlLess: true, gateway: true }, 'unexpected-preview', 1, false],
    [{ errorCard: true, extraWrong: true }, 'unexpected-preview', 1, false],
    [{ errorCard: true, earlyWrongThenErrorCard: true }, 'unexpected-preview', 1, false],
  ]) {
    const f = fixture(scenario);
    let output = '';
    const exit = await runEmbedCheck(['--channel', channelId, '--corpus', corpus], {
      ...f.options, env: { LINKY_PREVIEW_BOT_TOKEN: token }, write: value => { output += value; },
    });
    const report = JSON.parse(output), row = report.rows[0];
    assert.equal(row.status, expectedStatus, JSON.stringify(scenario));
    assert.equal(exit, expectedExit, `unexpected exit for ${JSON.stringify(scenario)}`);
    assert.equal(row.cleanup, 'deleted');
    assert.equal(report.cleanupFailed, false);
    if (expectIdentity) assert(row.observedIdentity?.startsWith('sha256:'));
    else assert.equal(row.observedIdentity, null);
    assert.deepEqual(f.state(), { sent: 1, deleted: 1, closed: 1, listeners: 0 });
  }
});

test('cleanup runs on verify failure and abort after send, retries deletion and reports persistent cleanup failure', async () => {
  for (const mode of ['failure', 'abort', 'retry', 'cleanup-failure']) {
    const abort = new AbortController();
    const f = fixture({ fail: mode === 'failure', abort: mode === 'abort' ? abort : undefined,
      deletionFailures: mode === 'retry' ? 1 : mode === 'cleanup-failure' ? 2 : 0 });
    const report = await checkEmbeds([entry], { ...f.options, signal: abort.signal });
    assert.equal(f.state().deleted, ['retry', 'cleanup-failure'].includes(mode) ? 2 : 1);
    assert.equal(f.state().closed, 1);
    assert.equal(report.rows[0].cleanup, mode === 'cleanup-failure' ? 'failed' : 'deleted');
    assert.equal(report.cleanupFailed, mode === 'cleanup-failure');
    if (mode === 'failure') assert.equal(report.rows[0].status, 'unconfirmed');
    if (mode === 'abort') { assert.equal(report.rows[0].status, 'aborted'); assert.equal(report.incomplete, true); }
  }
});

test('suppression never publishes or normalizes and an already aborted run never connects', async () => {
  const f = fixture();
  const report = await checkEmbeds([{ ...entry, source: entry.source + ' !nolinky' }], { ...f.options,
    normalize: async () => { throw Error('must not normalize'); } });
  assert.equal(report.rows[0].status, 'suppressed'); assert.equal(f.state().sent, 0);
  const abort = new AbortController(); abort.abort();
  let connected = false;
  await assert.rejects(checkEmbeds([entry], { token, channelId, signal: abort.signal, session: async () => { connected = true; } }));
  assert.equal(connected, false);
});
