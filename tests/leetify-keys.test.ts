import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';
import { MessageFlags, PermissionsBitField, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { execute, handleLeetify } from '../src/commands/leetify';
import { createArticleLookup } from '../src/services/ArticlePreview';
import { LeetifyKeys } from '../src/services/LeetifyKeys';
import { commandInteraction, createForbidden, TEST_GUILD_ID, type InteractionEvent } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-leetify-'));
after(() => rmSync(directory, { recursive: true, force: true }));
const forbidden = createForbidden();
afterEach(() => forbidden.assertNone());
let file = 0;
const path = () => join(directory, `${file++}.json`);
const KEY = 'synthetic-server-key-1', OTHER = 'synthetic-server-key-2', OTHER_GUILD = '987654321098765433';

/** Key entry has ended, so a stored key can only come from a file an earlier version wrote. */
function stored(values: Record<string, unknown>) {
  const saved = path();
  writeFileSync(saved, JSON.stringify(values));
  return saved;
}

function press(events: InteractionEvent[], customId: string, permissions = PermissionsBitField.Flags.ManageGuild, extra: object = {}) {
  return commandInteraction(events, { customId, memberPermissions: new PermissionsBitField(permissions), ...extra }) as unknown as ButtonInteraction & ModalSubmitInteraction;
}

test('saved keys still load and are removed per server, and a bad file is refused without naming the key', async () => {
  const saved = stored({ [TEST_GUILD_ID]: KEY, [OTHER_GUILD]: OTHER }), keys = new LeetifyKeys(saved);
  assert.equal(keys.get(TEST_GUILD_ID), KEY);
  await keys.retainGuilds([OTHER_GUILD]);
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')), { [OTHER_GUILD]: OTHER });
  await keys.remove(OTHER_GUILD);
  assert.equal(new LeetifyKeys(saved).get(OTHER_GUILD), undefined);
  assert.equal(new LeetifyKeys(path()).get(TEST_GUILD_ID), undefined, 'no file means no keys');
  assert.throws(() => new LeetifyKeys(directory), /Could not load/);
  for (const bad of [{ [TEST_GUILD_ID]: 'bad key\n' }, { guild: KEY }]) {
    assert.throws(() => new LeetifyKeys(stored(bad)), error => /Invalid Leetify key file/.test(String(error)) && !/bad key|synthetic/.test(String(error)));
  }
});

test('/leetify says whose key is used, never asks for one, and offers Remove key only for a saved key', async () => {
  const show = async (keys: LeetifyKeys, operator: boolean) => {
    const events: InteractionEvent[] = [];
    await execute(commandInteraction(events, { memberPermissions: new PermissionsBitField(PermissionsBitField.Flags.ManageGuild) }) as unknown as ChatInputCommandInteraction, keys, () => operator);
    const shown = JSON.stringify(events[0].payload);
    assert.match(shown, /docs\/leetify-setup\.md/);
    assert.match(shown, /does not accept API keys through Discord/);
    assert.doesNotMatch(shown, /leetify\.com\/app\/developer|linky:leetify:(?:add|form)|(?:Add|Replace) key|synthetic/);
    return { content: events[0].payload.content as string, removable: shown.includes('linky:leetify:remove') };
  };
  const none = new LeetifyKeys(path());
  const off = await show(none, false), operator = await show(none, true);
  assert.match(off.content, /are off/);
  assert.match(operator.content, /bot operator's key/);
  const own = await show(new LeetifyKeys(stored({ [TEST_GUILD_ID]: KEY })), true);
  assert.match(own.content, /this server's key/);
  assert.deepEqual([off, operator, own].map(value => value.removable), [false, false, true]);
});

test('an old Add button or key form is refused privately, even for admins, without reading, sending or saving anything', async t => {
  const network = t.mock.method(globalThis, 'fetch', forbidden.forbid('No request for a refused key') as never);
  const saved = stored({ [TEST_GUILD_ID]: KEY }), keys = new LeetifyKeys(saved, forbidden.forbid('No write for a refused key'));
  const { Administrator, ManageGuild, SendMessages } = PermissionsBitField.Flags;
  for (const customId of ['linky:leetify:add', 'linky:leetify:form']) {
    for (const permissions of [Administrator, ManageGuild, SendMessages]) {
      const events: InteractionEvent[] = [];
      assert.equal(await handleLeetify(press(events, customId, permissions, {
        fields: new Proxy({}, { get: forbidden.forbidSync('The submitted key is not read') }),
        showModal: forbidden.forbid('No key form is opened'),
      }), keys, () => false), true);
      assert.equal(events.length, 1);
      assert.equal(events[0].name, 'reply');
      assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
      assert.match(events[0].payload.content, /no longer accepts API keys/);
      assert.equal(events[0].payload.components, undefined);
    }
  }
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')), { [TEST_GUILD_ID]: KEY });
});

test('Remove key needs Manage Server, deletes the saved key, and keeps it when the save fails', async () => {
  const saved = stored({ [TEST_GUILD_ID]: KEY }), keys = new LeetifyKeys(saved), events: InteractionEvent[] = [];
  assert.equal(await handleLeetify(press(events, 'linky:other'), keys, () => false), false);
  await handleLeetify(press(events, 'linky:leetify:remove', PermissionsBitField.Flags.SendMessages), keys, () => false);
  assert.match(events.at(-1)!.payload.content, /Manage Server/);
  assert.equal(keys.get(TEST_GUILD_ID), KEY);
  const failing = new LeetifyKeys(saved, async () => { throw new Error('disk full'); });
  await assert.rejects(handleLeetify(press(events, 'linky:leetify:remove'), failing, () => false), /disk full/);
  assert.match(events.at(-1)!.payload.content, /could not be saved/);
  assert.equal(failing.get(TEST_GUILD_ID), KEY);
  await handleLeetify(press(events, 'linky:leetify:remove'), keys, () => false);
  assert.match(events.at(-1)!.payload.content, /Key removed[^]*are off/);
  assert.deepEqual(JSON.parse(readFileSync(saved, 'utf8')), {});
  assert(!JSON.stringify(events).includes(KEY), 'the key is never shown');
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
