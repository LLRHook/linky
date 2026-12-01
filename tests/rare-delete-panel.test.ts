import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { RareDeleteActivity, type RareDeleteTarget } from '../src/services/RareDelete';
import { createRareDeletePanel } from '../src/services/RareDeletePanel';

const GUILD = '111111111111111111', USER = '222222222222222222', OTHER = '333333333333333333';
const TOKEN = 'test-token-0123456789';

async function startPanel(options: { failWrites?: boolean } = {}) {
  const saved: RareDeleteTarget[] = [];
  const activity = new RareDeleteActivity();
  activity.seen(GUILD, { id: USER, name: 'Victim' });
  activity.record({ guildId: GUILD, userId: USER, channelId: OTHER, result: 'deleted' });
  const targets = {
    list: () => saved.map(target => ({ ...target })),
    set: async (target: RareDeleteTarget) => {
      if (options.failWrites) throw Error('disk full');
      const index = saved.findIndex(entry => entry.guildId === target.guildId && entry.userId === target.userId);
      if (index >= 0) saved[index] = target; else saved.push(target);
    },
    remove: async (guildId: string, userId: string) => {
      const index = saved.findIndex(entry => entry.guildId === guildId && entry.userId === userId);
      if (index >= 0) saved.splice(index, 1);
    },
  };
  const { server, token } = createRareDeletePanel({ token: TOKEN, targets, activity,
    guilds: () => [{ id: GUILD, name: 'Test server' }],
    memberName: async (guildId, userId) => guildId === GUILD && userId === USER ? 'Victim' : null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const call = (method: string, path: string, { body, headers = {} }: { body?: string; headers?: Record<string, string> } = {}) =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      // Browsers send Content-Length with a DELETE body; Node's client does not unless asked.
      const length = body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) };
      const outgoing = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...length, ...headers } }, response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      outgoing.on('error', reject);
      outgoing.end(body);
    });
  const api = (method: string, path: string, body?: unknown) => call(method, path, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'x-panel-token': token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  });
  return { server, port, call, api, saved, close: () => new Promise(resolve => server.close(resolve)) };
}

test('the page needs the start token and a local Host header', async () => {
  const panel = await startPanel();
  try {
    assert.equal((await panel.call('GET', '/')).status, 401);
    assert.equal((await panel.call('GET', '/?token=wrong')).status, 401);
    const page = await panel.call('GET', `/?token=${TOKEN}`);
    assert.equal(page.status, 200);
    assert.match(page.body, /<title>Linky prank panel<\/title>/);
    assert.match(String(page.headers['content-security-policy']), /default-src 'none'/);
    assert.equal(page.headers['x-frame-options'], 'DENY');
    const rebound = await panel.call('GET', `/?token=${TOKEN}`, { headers: { host: `attacker.example:${panel.port}` } });
    assert.equal(rebound.status, 403);
    const localhost = await panel.call('GET', `/?token=${TOKEN}`, { headers: { host: `localhost:${panel.port}` } });
    assert.equal(localhost.status, 200);
    const tunnel = await panel.call('GET', `/?token=${TOKEN}`, { headers: { host: '127.0.0.1:18093' } });
    assert.equal(tunnel.status, 200, 'an SSH tunnel may use another local port');
    for (const host of ['127.0.0.1.attacker.example', 'localhost.attacker.example:8093', 'attacker.example']) {
      assert.equal((await panel.call('GET', `/?token=${TOKEN}`, { headers: { host } })).status, 403, host);
    }
  } finally { await panel.close(); }
});

test('API calls need the token header; the query token alone is not enough', async () => {
  const panel = await startPanel();
  try {
    assert.equal((await panel.call('GET', `/api/state?token=${TOKEN}`)).status, 401);
    assert.equal((await panel.call('GET', '/api/state', { headers: { 'x-panel-token': 'wrong' } })).status, 401);
    // Same character count, more bytes: still a plain refusal, not a server error.
    const wide = 'é'.repeat(TOKEN.length);
    assert.equal((await panel.call('GET', `/?token=${encodeURIComponent(wide)}`)).status, 401);
    const state = await panel.api('GET', '/api/state');
    assert.equal(state.status, 200);
    const body = JSON.parse(state.body);
    assert.deepEqual(body.guilds, [{ id: GUILD, name: 'Test server' }]);
    assert.deepEqual(body.recent, { [GUILD]: [{ id: USER, name: 'Victim' }] });
    assert.equal(body.log[0].userName, 'Victim');
    assert.equal(body.log[0].guildName, 'Test server');
  } finally { await panel.close(); }
});

test('adding, changing and removing a target', async () => {
  const panel = await startPanel();
  try {
    const added = await panel.api('PUT', '/api/targets', { guildId: GUILD, userId: USER });
    assert.equal(added.status, 200, added.body);
    assert.deepEqual(panel.saved, [{ guildId: GUILD, userId: USER, percent: 1, enabled: true }]);
    assert.equal((await panel.api('PUT', '/api/targets', { guildId: GUILD, userId: USER, percent: 100, enabled: false })).status, 200);
    assert.deepEqual(panel.saved, [{ guildId: GUILD, userId: USER, percent: 100, enabled: false }]);
    const listed = JSON.parse((await panel.api('GET', '/api/state')).body).targets;
    assert.deepEqual(listed, [{ guildId: GUILD, userId: USER, percent: 100, enabled: false, guildName: 'Test server', userName: 'Victim' }]);
    assert.equal((await panel.api('DELETE', '/api/targets', { guildId: GUILD, userId: USER })).status, 200);
    assert.deepEqual(panel.saved, []);
  } finally { await panel.close(); }
});

test('bad target requests are refused with a reason and change nothing', async () => {
  const panel = await startPanel();
  try {
    const cases: [unknown, number, RegExp][] = [
      [{ guildId: OTHER, userId: USER }, 400, /server Linky is in/],
      [{ guildId: GUILD, userId: 'bob' }, 400, /17 to 20 digits/],
      [{ guildId: GUILD, userId: USER, percent: 0 }, 400, /1 to 100/],
      [{ guildId: GUILD, userId: USER, percent: 2.5 }, 400, /1 to 100/],
      [{ guildId: GUILD, userId: USER, enabled: 'yes' }, 400, /true or false/],
      [{ guildId: GUILD, userId: OTHER }, 404, /not in this server/],
    ];
    for (const [body, status, reason] of cases) {
      const response = await panel.api('PUT', '/api/targets', body);
      assert.equal(response.status, status, JSON.stringify(body));
      assert.match(JSON.parse(response.body).error, reason);
    }
    const plain = await panel.call('PUT', '/api/targets', { body: JSON.stringify({ guildId: GUILD, userId: USER }),
      headers: { 'x-panel-token': TOKEN, 'content-type': 'text/plain' } });
    assert.equal(plain.status, 415);
    const huge = await panel.api('PUT', '/api/targets', { guildId: GUILD, userId: USER, padding: 'x'.repeat(4096) });
    assert.equal(huge.status, 413);
    assert.deepEqual(panel.saved, []);
  } finally { await panel.close(); }
});

test('a failed save is reported to the page', async () => {
  const panel = await startPanel({ failWrites: true });
  try {
    const response = await panel.api('PUT', '/api/targets', { guildId: GUILD, userId: USER });
    assert.equal(response.status, 500);
    assert.match(JSON.parse(response.body).error, /disk full/);
  } finally { await panel.close(); }
});
