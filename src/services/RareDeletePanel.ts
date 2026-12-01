import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DISCORD_ID } from './LinkConfiguration';
import type { RareDeleteActivity, RareDeleteTargets } from './RareDelete';
import { RARE_DELETE_PAGE } from './RareDeletePanelPage';

export interface RareDeletePanelDependencies {
  guilds: () => { id: string; name: string }[];
  targets: Pick<RareDeleteTargets, 'list' | 'set' | 'remove'>;
  activity: Pick<RareDeleteActivity, 'recent' | 'log'>;
  /** Display name of a current member of the server, or null when they are not in it. */
  memberName: (guildId: string, userId: string) => Promise<string | null>;
  token?: string;
}

const MAX_BODY_BYTES = 2048;
const BASE_HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' };
const PAGE_HEADERS = { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

class PanelError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const matches = (given: unknown, token: string) => {
  if (typeof given !== 'string') return false;
  const actual = Buffer.from(given), expected = Buffer.from(token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) throw new PanelError(415, 'Send JSON.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new PanelError(413, 'Request too large.');
    chunks.push(chunk);
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new PanelError(400, 'Invalid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PanelError(400, 'Invalid JSON.');
  return value as Record<string, unknown>;
}

/**
 * Local control page for the prank. Listen on 127.0.0.1, or inside the container on 0.0.0.0 published only to
 * host loopback. Every request must use a 127.0.0.1 or localhost Host header (no DNS rebinding), and every API
 * call must carry the per-start token in a header, so other web pages cannot read or change targets.
 */
export function createRareDeletePanel(deps: RareDeletePanelDependencies) {
  const token = deps.token ?? randomBytes(24).toString('base64url');
  const send = (response: ServerResponse, status: number, body: unknown) => {
    const text = JSON.stringify(body);
    response.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(text)) });
    response.end(text);
  };
  const nameOf = async (guildId: string, userId: string) => (await deps.memberName(guildId, userId).catch(() => null)) ?? userId;

  const state = async () => {
    const guilds = deps.guilds().map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const guildName = (id: string) => guilds.find(guild => guild.id === id)?.name ?? id;
    const targets = await Promise.all(deps.targets.list().map(async target =>
      ({ ...target, guildName: guildName(target.guildId), userName: await nameOf(target.guildId, target.userId) })));
    const log = await Promise.all(deps.activity.log().map(async event =>
      ({ ...event, guildName: guildName(event.guildId), userName: await nameOf(event.guildId, event.userId) })));
    return { guilds, targets, recent: Object.fromEntries(guilds.map(guild => [guild.id, deps.activity.recent(guild.id)])), log };
  };

  const saveTarget = async (request: IncomingMessage) => {
    const body = await readJson(request);
    const { guildId, userId } = body;
    const percent = body['percent'] ?? 1, enabled = body['enabled'] ?? true;
    if (typeof guildId !== 'string' || !deps.guilds().some(guild => guild.id === guildId)) throw new PanelError(400, 'Pick a server Linky is in.');
    if (typeof userId !== 'string' || !DISCORD_ID.test(userId)) throw new PanelError(400, 'A member ID is 17 to 20 digits.');
    if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 1 || percent > 100) {
      throw new PanelError(400, 'Chance must be a whole number from 1 to 100.');
    }
    if (typeof enabled !== 'boolean') throw new PanelError(400, 'On/off must be true or false.');
    const name = await deps.memberName(guildId, userId).catch(() => null);
    if (!name) throw new PanelError(404, 'That person is not in this server.');
    try { await deps.targets.set({ guildId, userId, percent, enabled }); }
    catch (error) { throw new PanelError(500, (error as Error).message || 'Could not save the target.'); }
    return { ok: true, name };
  };

  const removeTarget = async (request: IncomingMessage) => {
    const { guildId, userId } = await readJson(request);
    if (typeof guildId !== 'string' || typeof userId !== 'string') throw new PanelError(400, 'Send the server and member IDs.');
    try { await deps.targets.remove(guildId, userId); }
    catch { throw new PanelError(500, 'Could not save the change.'); }
    return { ok: true };
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    // Any port, since an SSH tunnel may use another local port; a non-local name means DNS rebinding.
    const hostname = /^(127\.0\.0\.1|localhost)(?::\d{1,5})?$/.exec(request.headers.host ?? '')?.[1];
    if (!hostname) return send(response, 403, { error: 'Open the panel at 127.0.0.1.' });
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/') {
      if (request.method !== 'GET') return send(response, 405, { error: 'Use GET.' });
      if (!matches(url.searchParams.get('token'), token)) return send(response, 401, { error: "Open the link printed in Linky's log." });
      response.writeHead(200, { ...PAGE_HEADERS, 'Content-Length': String(Buffer.byteLength(RARE_DELETE_PAGE)) });
      return response.end(RARE_DELETE_PAGE);
    }
    if (!url.pathname.startsWith('/api/')) return send(response, 404, { error: 'Not found.' });
    if (!matches(request.headers['x-panel-token'], token)) return send(response, 401, { error: 'Missing or wrong panel token.' });
    try {
      if (url.pathname === '/api/state' && request.method === 'GET') return send(response, 200, await state());
      if (url.pathname === '/api/targets' && request.method === 'PUT') return send(response, 200, await saveTarget(request));
      if (url.pathname === '/api/targets' && request.method === 'DELETE') return send(response, 200, await removeTarget(request));
      return send(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof PanelError) return send(response, error.status, { error: error.message });
      throw error;
    }
  };

  const server = createServer({ maxHeaderSize: 8192 }, (request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) send(response, 500, { error: 'Something went wrong.' });
      else response.destroy();
    });
  });
  return { server, token };
}
