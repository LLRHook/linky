import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  ApplicationCommandOptionType, ApplicationIntegrationType, InteractionContextType, MessageFlags,
  type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import { data, WrappedCommand } from '../src/commands/wrapped';
import type { WrappedAccount, WrappedView } from '../src/services/WrappedAccount';
import { emptyTotals } from '../src/services/WrappedSnapshot';
import { commandInteraction, deferred, TEST_USER_ID, type InteractionEvent } from './support/discord';

const OTHER = '888888888888888888';
const START = Date.parse('2026-12-31T15:00:00Z');
const FIVE_MINUTES = 300_000;
const PRIVACY = 'https://linkybot.dev/privacy#personal-wrapped';
const active = { status: 'active', since: '2025-03-14', totals: emptyTotals() } as const;

function response(events: InteractionEvent[]) {
  assert.ok(events.length);
  assert.deepEqual(events.map(event => event.name), events.length === 1 ? ['reply'] : ['defer', 'edit']);
  assert.equal(events[0].payload.flags, MessageFlags.Ephemeral);
  const { embeds, components, allowedMentions } = events.at(-1)!.payload;
  assert.deepEqual(allowedMentions, { parse: [] });
  assert.equal(embeds.length, 1);
  const embed = embeds[0].toJSON();
  assert.equal(embed.color, 0x455bea);
  const buttons: { label: string; custom_id?: string; url?: string }[] = components[0]?.toJSON().components ?? [];
  const text = JSON.stringify(embed);
  assert.doesNotMatch(JSON.stringify([embed, buttons]), /777777777777777777|888888888888888888|secret-path/i);
  return {
    text, buttons,
    button(label: string) {
      const id = buttons.find(b => b.label === label)?.custom_id;
      assert.ok(id && id.startsWith('linky:wrapped:') && id.length <= 100, label);
      return id;
    },
  };
}

function fixture(t: TestContext, initial: WrappedView = { status: 'inactive' }) {
  let now = START;
  const views: [string, number][] = [], enabled: string[] = [], removed: string[] = [];
  const account: WrappedAccount = {
    view(id, year) { views.push([id, year]); return initial; },
    async enable(id) { enabled.push(id); return true; },
    async remove(id) { removed.push(id); return true; },
  };
  const cmd = new WrappedCommand(account, () => now);
  t.after(() => cmd.close());
  async function show(year?: number, id = TEST_USER_ID) {
    const events: InteractionEvent[] = [];
    const request = commandInteraction(events, { user: { id }, guildId: null,
      options: { getInteger: (name: string) => { assert.equal(name, 'year'); return year ?? null; } } });
    await cmd.show(request as unknown as ChatInputCommandInteraction);
    return response(events);
  }
  async function press(customId: string, id = TEST_USER_ID) {
    const events: InteractionEvent[] = [];
    const button = commandInteraction(events, { customId, user: { id } });
    assert.equal(await cmd.press(button as unknown as ButtonInteraction), true);
    return response(events);
  }
  async function confirm() { return press((await show()).button('Stop & delete')); }
  return { cmd, show, press, confirm, account, enabled, removed, views, tick: (ms: number) => { now += ms; } };
}

test('/wrapped has one optional integer year, both installs, all contexts and no target account', () => {
  const json = data.toJSON();
  assert.equal(json.name, 'wrapped');
  assert.equal(json.default_member_permissions, undefined);
  assert.deepEqual(json.integration_types, [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall]);
  assert.deepEqual(json.contexts, [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel]);
  assert.equal(json.options?.length, 1);
  assert.equal(json.options?.[0].name, 'year');
  assert.equal(json.options?.[0].type, ApplicationCommandOptionType.Integer);
  assert.notEqual(json.options?.[0].required, true);
});

test('only the caller can start after a private explanation of scope, retention and deletion', async t => {
  const f = fixture(t);
  const { text, buttons, button } = await f.show();
  assert.deepEqual(f.views, [[TEST_USER_ID, 2026]]);
  assert.deepEqual(f.enabled, []);
  for (const term of ['off', 'future commands', 'automatic previews on your posts', 'manual previews you request',
    'encrypted account reference', 'opt-in date', 'current and previous UTC years', 'No links, platform history or message text',
    'does not count', 'Stop & delete', 'never affect server features', '5 minutes']) assert.ok(text.includes(term), term);
  assert.deepEqual(buttons.map(b => b.label), ['Start my Wrapped', 'Privacy details']);
  assert.equal(buttons[1].url, PRIVACY);
  const start = button('Start my Wrapped');
  assert.match((await f.press(start, OTHER)).text, /expired/i);
  assert.match((await f.press(start.replace('enable', 'confirm'))).text, /expired/i);
  assert.deepEqual(f.enabled, []);
  assert.match((await f.press(start)).text, /now enabled/i);
  assert.match((await f.press(start)).text, /expired/i);
  assert.deepEqual(f.enabled, [TEST_USER_ID]);
  assert.deepEqual(f.removed, []);
});

test('recap separates requests, attempts and confirmations, and distinguishes unknown from zero across UTC years', async t => {
  const f = fixture(t, { ...active, totals: { slash: 7, message: 2, button: 5, select: 1, modal: 3,
    automatic: 11, manual: 4, confirmed: 13 } });
  const { text, button } = await f.show();
  assert.ok(button('Stop & delete'));
  for (const term of ['Your 2026 Linky Wrapped', '2026 UTC', 'In progress', '2025-03-14 UTC', '18 requests',
    '**7**  Slash commands', '**2**  Message actions', '**5**  Buttons', '**1**  Menus', '**3**  Forms',
    '15 preview attempts', '**13** of **15** confirmed', '**11**  Automatic', '**4**  Manual', 'Repeats', 'incomplete',
    'Excludes `/wrapped`', '/wrapped year:2025']) assert.ok(text.includes(term), term);
  assert.doesNotMatch(text, /\b33\b|rank|percentile|leaderboard/i);
  f.account.view = () => active;
  const quiet = await f.show(2025);
  assert.match(quiet.text, /2025 UTC.*0 requests.*0 preview attempts.*No activity/);
  assert.doesNotMatch(quiet.text, /In progress/);
  f.account.view = () => ({ status: 'active', since: '2026-04-01', totals: null });
  const missing = await f.show(2025);
  assert.match(missing.text, /2026-04-01 UTC.*No recorded history for 2025 UTC.*unknown/);
  assert.doesNotMatch(missing.text, /Slash commands|preview attempts|confirmed delivered/i);
  f.account.view = () => { throw Error('should not read'); };
  for (const year of [2024, 2027, 2025.5, NaN]) assert.match((await f.show(year)).text, /2025.*2026/);
});

test('stopping requires confirmation, cancellation consumes both options and stale controls cannot erase a rejoin', async t => {
  const f = fixture(t, active);
  const prompt = await f.confirm();
  assert.match(prompt.text, /permanently.*2025.*2026.*Anonymous totals stay intact/);
  const confirm = prompt.button('Confirm stop & delete');
  assert.match((await f.press(prompt.button('Cancel'))).text, /Nothing changed/);
  assert.match((await f.press(confirm)).text, /expired/i);
  assert.deepEqual(f.removed, []);
  const next = (await f.confirm()).button('Confirm stop & delete');
  assert.match((await f.press(next, OTHER)).text, /expired/i);
  assert.match((await f.press(next)).text, /2025.*2026.*deleted.*Anonymous totals stay intact/);
  f.account.view = () => ({ status: 'inactive' });
  const start = (await f.show()).button('Start my Wrapped');
  assert.match((await f.press(start)).text, /now enabled/i);
  for (const id of [next, confirm, start]) assert.match((await f.press(id)).text, /expired/i);
  assert.deepEqual(f.removed, [TEST_USER_ID]);
});

test('buttons expire after five minutes, on a new view, on close and after an undelivered reply', async t => {
  const f = fixture(t, active);
  const first = (await f.show()).button('Stop & delete');
  const latest = (await f.show()).button('Stop & delete');
  assert.match((await f.press(first)).text, /expired/);
  f.tick(FIVE_MINUTES - 1);
  const confirm = (await f.press(latest)).button('Confirm stop & delete');
  f.tick(FIVE_MINUTES);
  assert.match((await f.press(confirm)).text, /expired/);
  const superseded = (await f.confirm()).button('Confirm stop & delete');
  const stop = (await f.show()).button('Stop & delete');
  assert.match((await f.press(superseded)).text, /expired/);
  f.cmd.close();
  assert.match((await f.press(stop)).text, /expired/);
  const events: InteractionEvent[] = [];
  const request = commandInteraction(events, { options: { getInteger: () => null } });
  const send = request.reply;
  request.reply = async payload => { await send(payload); throw Error('Discord unavailable'); };
  await assert.rejects(f.cmd.show(request as unknown as ChatInputCommandInteraction), /Discord unavailable/);
  assert.match((await f.press(response(events).button('Stop & delete'))).text, /expired/);
  assert.deepEqual(f.removed, []);
});

test('idle controls expire without a later request and pending memory stays bounded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  const expired = (await f.show()).button('Start my Wrapped');
  t.mock.timers.tick(FIVE_MINUTES);
  assert.match((await f.press(expired)).text, /expired/);
  const oldest = (await f.show()).button('Start my Wrapped');
  for (let n = 0; n < 999; n++) await f.show(2026, String(n));
  const latest = (await f.show(2026, OTHER)).button('Start my Wrapped');
  assert.match((await f.press(oldest)).text, /expired/);
  assert.match((await f.press(latest, OTHER)).text, /now enabled/);
});

test('overlapping clicks and commands cannot race either save', async t => {
  const f = fixture(t);
  for (const start of [true, false]) {
    const wait = deferred<boolean>();
    let changes = 0;
    f.account[start ? 'enable' : 'remove'] = async () => { changes++; return wait.promise; };
    const control = start ? (await f.show()).button('Start my Wrapped') : (await f.confirm()).button('Confirm stop & delete');
    const completion = f.press(control);
    assert.match((await f.press(control)).text, /expired/);
    assert.match((await f.show()).text, /already in progress/);
    wait.resolve(true);
    assert.match((await completion).text, start ? /enabled/ : /deleted/);
    assert.equal(changes, 1);
    f.account.view = () => active;
  }
});

test('unavailable storage and failures remain private and unacknowledged, without logging error details', async t => {
  const f = fixture(t, { status: 'unavailable' });
  const log = t.mock.method(console, 'error', () => {});
  for (const throws of [false, true]) {
    const failure = () => { throw Error('secret-path'); };
    f.account.view = throws ? failure : () => ({ status: 'unavailable' });
    const unavailable = await f.show();
    assert.match(unavailable.text, /unavailable.*contact the operator/);
    assert.deepEqual(unavailable.buttons.map(b => b.url), [PRIVACY]);
    f.account.enable = f.account.remove = throws ? failure : async () => false;
    f.account.view = () => ({ status: 'inactive' });
    const joined = await f.press((await f.show()).button('Start my Wrapped'));
    assert.match(joined.text, /Could not verify opt-in/);
    assert.doesNotMatch(joined.text, /now enabled/);
    f.account.view = () => active;
    const deleted = await f.press((await f.confirm()).button('Confirm stop & delete'));
    assert.match(deleted.text, /Could not verify deletion/);
    assert.doesNotMatch(deleted.text, /have been deleted/);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('unrelated buttons pass through and malformed controls fail privately', async t => {
  const f = fixture(t);
  for (const customId of ['linky:retry', 'unrelated:button'])
    assert.equal(await f.cmd.press({ customId } as ButtonInteraction), false);
  for (const suffix of ['', 'unknown:abc', 'enable:short', 'enable:aaaaaaaaaaaaaaaaaaaaaa:extra'])
    assert.match((await f.press('linky:wrapped:' + suffix)).text, /expired/);
  assert.deepEqual([f.enabled, f.removed], [[], []]);
});
