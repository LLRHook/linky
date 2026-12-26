import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';
import { PermissionsBitField, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { execute, handleLeetify } from '../src/commands/leetify';
import { createArticleLookup } from '../src/services/ArticlePreview';
import { checkLeetifyKey, LeetifyKeys } from '../src/services/LeetifyKeys';
import { commandInteraction, createForbidden, TEST_GUILD_ID, type InteractionEvent } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-leetify-'));
after(() => rmSync(directory, { recursive: true, force: true }));
const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());
let file = 0;
const path = () => join(directory, `${file++}.json`);
const KEY = 'synthetic-server-key-1', OTHER = 'synthetic-server-key-2', OTHER_GUILD = '987654321098765433';

function press(events: InteractionEvent[], customId: string, value?: string, permissions = PermissionsBitField.Flags.ManageGuild) {
  return commandInteraction(events, { customId, memberPermissions: new PermissionsBitField(permissions),
    isButton: () => value === undefined, isModalSubmit: () => value !== undefined, fields: { getTextInputValue: () => value },
    showModal: async (payload: { toJSON(): unknown }) => { events.push({ name: 'modal', payload: payload.toJSON() }); } }) as unknown as ButtonInteraction & ModalSubmitInteraction;
}

test('keys persist per server, and a bad file, key or server ID is refused without naming the key', async () => {
  const saved = path(), keys = new LeetifyKeys(saved);
  await keys.set(TEST_GUILD_ID, KEY);
  await keys.set(OTHER_GUILD, OTHER);
  assert.equal(new LeetifyKeys(saved).get(TEST_GUILD_ID), KEY);
  await assert.rejects(keys.set(TEST_GUILD_ID, 'bad key\n'), error => !String(error).includes('bad key'));
  await assert.rejects(keys.set('guild', KEY));
  await keys.retainGuilds([OTHER_GUILD]);
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')), { [OTHER_GUILD]: OTHER });
  await keys.remove(OTHER_GUILD);
  assert.equal(new LeetifyKeys(saved).get(OTHER_GUILD), undefined);
  assert.throws(() => new LeetifyKeys(directory), /Could not load/);
});

test('a failed save keeps the previous key', async () => {
  let fail = false;
  const keys = new LeetifyKeys(path(), async () => { if (fail) throw new Error('disk full'); });
  await keys.set(TEST_GUILD_ID, KEY);
  fail = true;
  await assert.rejects(keys.set(TEST_GUILD_ID, OTHER));
  assert.equal(keys.get(TEST_GUILD_ID), KEY);
});

test('Leetify decides whether a key works; an outage is not a refusal', async () => {
  for (const [status, expected] of [[200, true], [401, false], [403, false], [429, null], [500, null]] as const) {
    let sent: RequestInit | undefined;
    assert.equal(await checkLeetifyKey(KEY, async (url, init) => {
      assert.equal(url, 'https://api-public.cs-prod.leetify.com/api-key/validate');
      sent = init;
      return new Response('ok', { status });
    }), expected);
    assert.equal((sent!.headers as Record<string, string>).Authorization, `Bearer ${KEY}`);
    assert.equal(sent!.redirect, 'error');
  }
  assert.equal(await checkLeetifyKey(KEY, async () => { throw new Error('offline'); }), null);
});

test('/leetify links the free key page and guide, and says whose key is used', async () => {
  const keys = new LeetifyKeys(path());
  const show = async (operator: boolean) => {
    const events: InteractionEvent[] = [];
    await execute(commandInteraction(events, { memberPermissions: new PermissionsBitField(PermissionsBitField.Flags.ManageGuild) }) as unknown as ChatInputCommandInteraction, keys, () => operator);
    return { content: events[0].payload.content as string, shown: JSON.stringify(events[0].payload) };
  };
  const off = await show(false);
  assert.match(off.content, /are off/);
  assert.match(off.shown, /leetify\.com\/app\/developer/);
  assert.match(off.shown, /docs\/leetify-setup\.md/);
  assert.match((await show(true)).content, /bot operator's key/);
  await keys.set(TEST_GUILD_ID, KEY);
  const own = await show(false);
  assert.match(own.content, /this server's key/);
  assert(!own.shown.includes(KEY));
});

test('the form saves only a key Leetify accepts, Remove deletes it, and members without Manage Server change nothing', async () => {
  const keys = new LeetifyKeys(path()), events: InteractionEvent[] = [];
  const run = (customId: string, value?: string, check: (key: string) => Promise<boolean | null> = async () => true) =>
    handleLeetify(press(events, customId, value), keys, () => false, check);
  assert.equal(await run('linky:other'), false);
  await run('linky:leetify:add');
  assert.equal(events.at(-1)!.name, 'modal');
  await run('linky:leetify:form', KEY, async () => false);
  assert.match(events.at(-1)!.payload.content, /did not accept/);
  await run('linky:leetify:form', KEY, async () => null);
  assert.match(events.at(-1)!.payload.content, /could not be reached/);
  await run('linky:leetify:form', 'has spaces in the key', forbidden.forbid('A malformed key is not sent') as never);
  assert.equal(keys.get(TEST_GUILD_ID), undefined);
  await run('linky:leetify:form', ` ${KEY} `);
  assert.equal(keys.get(TEST_GUILD_ID), KEY);
  assert(!JSON.stringify(events).includes(KEY), 'the key is never shown');
  for (const [id, value] of [['linky:leetify:remove'], ['linky:leetify:form', OTHER]] as const) {
    await handleLeetify(press(events, id, value, PermissionsBitField.Flags.SendMessages), keys, () => false, forbidden.forbid('No check without permission') as never);
    assert.match(events.at(-1)!.payload.content, /Manage Server/);
    assert.equal(keys.get(TEST_GUILD_ID), KEY);
  }
  await run('linky:leetify:remove');
  assert.equal(keys.get(TEST_GUILD_ID), undefined);
});

test('each server\'s match uses its own key, and a refused key does not hide the match elsewhere', async () => {
  const id = '0a1b2c3d-1111-4222-8333-444455556666', url = `https://leetify.com/public/match-details/${id}/overview`, sent: string[] = [];
  const player = (team: number) => ({ initial_team_number: team, name: `P${team}`, total_kills: 20, total_deaths: 10, total_assists: 5,
    dpr: 90, leetify_rating: 0.05, rounds_won: team === 2 ? 13 : 7 });
  const lookup = createArticleLookup({ resolve4: async () => ['1.1.1.1'], leetifyKey: guildId => guildId === TEST_GUILD_ID ? KEY : guildId === OTHER_GUILD ? OTHER : undefined,
    connect: async settings => {
      const { authorization } = settings.headers as Record<string, string>;
      sent.push(authorization);
      return authorization.endsWith(OTHER) ? new Response('', { status: 401 }) : new Response(JSON.stringify({ id, map_name: 'de_cache', data_source: 'matchmaking',
        finished_at: '2026-12-20T05:32:10.000Z', team_scores: [{ team_number: 2, score: 13 }, { team_number: 3, score: 7 }], stats: [player(2), player(3)] }),
      { headers: { 'content-type': 'application/json' } });
    } });
  assert.equal(await lookup(url, undefined, OTHER_GUILD), null);
  assert.equal((await lookup(url, undefined, TEST_GUILD_ID))?.publisher, 'Leetify');
  assert.equal(await lookup(url, undefined, '987654321098765434'), null, 'a cached match stays off in a server without a key');
  assert.equal(await lookup(url), null, 'outside a server there is no key');
  assert.deepEqual(sent, [`Bearer ${OTHER}`, `Bearer ${KEY}`]);
});
