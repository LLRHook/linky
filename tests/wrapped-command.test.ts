import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  ApplicationCommandOptionType, ApplicationIntegrationType, InteractionContextType, MessageFlags,
  type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import { data, WrappedCommand } from '../src/commands/wrapped';
import { data as fix } from '../src/commands/fix';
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
  const { embeds, components, allowedMentions, content } = events.at(-1)!.payload;
  assert.deepEqual(allowedMentions, { parse: [] });
  assert.equal(embeds.length, 1);
  const embed = embeds[0].toJSON();
  assert.equal(embed.color, 0x455bea);
  const buttons: { label: string; custom_id?: string; url?: string }[] = components[0]?.toJSON().components ?? [];
  const text = JSON.stringify([content, embed]);
  assert.doesNotMatch(text, /\/wrapped(?! (?:year:\d{4} )?(?:private|off):true\b)/,
    'Private controls and recovery instructions must never send someone to the public command.');
  assert.doesNotMatch(JSON.stringify([text, buttons]), /777777777777777777|888888888888888888|secret-path/i);
  return {
    text, buttons,
    button(label: string) {
      const id = buttons.find(b => b.label === label)?.custom_id;
      assert.ok(id && id.startsWith('linky:wrapped:') && id.length <= 100, label);
      return id;
    },
  };
}

function fixture(t: TestContext, state: WrappedView = { status: 'inactive' }) {
  let now = START;
  const views: [string, number][] = [], started: string[] = [], enabled: string[] = [], stopped: string[] = [];
  const account: WrappedAccount = {
    view(id, year) { views.push([id, year]); return state; },
    start(id) { started.push(id); state = active; return true; },
    async enable(id) { enabled.push(id); state = active; return true; },
    async stop(id) { stopped.push(id); state = { status: 'stopped' }; return true; },
  };
  const cmd = new WrappedCommand(account, () => now);
  t.after(() => cmd.close());
  async function show(year?: number, id = TEST_USER_ID, off = false) {
    const events: InteractionEvent[] = [];
    const request = commandInteraction(events, { user: { id }, guildId: null,
      options: { getInteger: (name: string) => { assert.equal(name, 'year'); return year ?? null; },
        getBoolean: (name: string) => { assert.equal(name, 'off'); return off; } } });
    await cmd.show(request as unknown as ChatInputCommandInteraction);
    return response(events);
  }
  async function press(customId: string, id = TEST_USER_ID) {
    const events: InteractionEvent[] = [];
    const button = commandInteraction(events, { customId, guildId: null, user: { id } });
    assert.equal(await cmd.press(button as unknown as ButtonInteraction), true);
    return response(events);
  }
  async function confirm() { return press((await show()).button('Stop & delete')); }
  return { cmd, show, press, confirm, account, started, enabled, stopped, views, tick: (ms: number) => { now += ms; } };
}

test('entry commands disclose default counting and offer an off choice before use without a target account', () => {
  const json = data.toJSON();
  assert.equal(json.name, 'wrapped');
  assert.equal(json.default_member_permissions, undefined);
  assert.deepEqual(json.integration_types, [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall]);
  assert.deepEqual(json.contexts, [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel]);
  assert.deepEqual(json.options?.map(o => [o.name, o.type, !!o.required]),
    [['year', ApplicationCommandOptionType.Integer, false], ['private', ApplicationCommandOptionType.Boolean, false],
      ['off', ApplicationCommandOptionType.Boolean, false]]);
  assert.match(json.description, /Post your recap to this channel.*Starts command and preview counts.*private:true/);
  const preview = fix.toJSON();
  assert.match(preview.description, /Starts Wrapped counts.*skip_wrapped/);
  const skip = preview.options?.find(o => o.name === 'skip_wrapped')!;
  assert.equal(skip.type, ApplicationCommandOptionType.Boolean);
  assert.equal(skip.required, false);
  assert.match(skip.description, /off:true/);
});

test('a valid first view starts counting once without a start click and the view stays private', async t => {
  const f = fixture(t);
  for (const year of [2024, 2027, 2025.5, NaN]) assert.match((await f.show(year)).text, /2025.*2026/);
  assert.deepEqual(f.views, []);
  const { text, buttons } = await f.show();
  for (const term of ['Only you', 'Wrapped is on', 'commands, controls and previews', 'automatic previews on your posts',
    'previous UTC year', 'Managing Wrapped never counts', 'Controls expire']) assert.ok(text.includes(term), term);
  assert.deepEqual(buttons.map(b => b.label), ['Stop & delete', 'Privacy details']);
  assert.equal(buttons[1].url, PRIVACY);
  await f.show();
  assert.deepEqual(f.started, [TEST_USER_ID]);
  assert.deepEqual(f.enabled, []);
  assert.deepEqual(f.stopped, []);
});

test('off before first use saves only a preference and only the caller can explicitly restart', async t => {
  const f = fixture(t);
  assert.match((await f.show(undefined, TEST_USER_ID, true)).text, /Wrapped is off.*encrypted off preference/);
  const { text, buttons, button } = await f.show();
  assert.deepEqual(f.started, []);
  assert.deepEqual(f.stopped, [TEST_USER_ID]);
  assert.match(text, /keep it off.*future commands.*contact the operator/);
  assert.deepEqual(buttons.map(b => b.label), ['Restart my Wrapped', 'Privacy details']);
  const restart = button('Restart my Wrapped');
  assert.match((await f.press(restart, OTHER)).text, /expired/i);
  assert.match((await f.press(restart.replace('restart', 'confirm'))).text, /expired/i);
  assert.deepEqual(f.enabled, []);
  assert.match((await f.press(restart)).text, /on again/i);
  assert.match((await f.press(restart)).text, /expired/i);
  assert.deepEqual(f.enabled, [TEST_USER_ID]);
  assert.deepEqual(f.started, []);
});

test('private recovery links stay private and an invalid year cannot block an off request', async t => {
  const f = fixture(t);
  const saved = await f.show(2018, TEST_USER_ID, true);
  assert.match(saved.text, /Wrapped is off.*\/wrapped private:true/);
  assert.deepEqual(f.started, []);
  const restart = (await f.show()).button('Restart my Wrapped');
  assert.match((await f.press(restart)).text, /starts fresh.*\/wrapped private:true/);
  assert.match((await f.press(restart)).text, /expired.*\/wrapped private:true/);
  const prompt = await f.show(1999, TEST_USER_ID, true);
  assert.deepEqual(f.stopped, [TEST_USER_ID]);
  assert.match((await f.press(prompt.button('Confirm stop & delete'))).text, /deleted/);
  assert.deepEqual(f.stopped, [TEST_USER_ID, TEST_USER_ID]);
});

test('recap separates requests from attempts and distinguishes unavailable history from zero activity', async t => {
  const f = fixture(t, { ...active, totals: { slash: 7, message: 2, button: 5, select: 1, modal: 3,
    automatic: 11, manual: 4, confirmed: 13 } });
  const { text, buttons } = await f.show();
  assert.deepEqual(buttons.map(b => b.label), ['Stop & delete', 'Privacy details']);
  for (const term of ['My 2026 Linky Wrapped', '2026 UTC', 'Year to date', '2025-03-14 UTC', '18 requests',
    '15 preview attempts', '**13** of **15** deliveries confirmed', 'retries', 'partial', '/wrapped year:2025']) assert.ok(text.includes(term), term);
  assert.doesNotMatch(text, /\b33\b|rank|percentile|leaderboard/i);
  f.account.view = () => active;
  const quiet = await f.show(2025);
  assert.match(quiet.text, /2025 UTC.*No activity.*0 requests.*0 preview attempts/);
  assert.doesNotMatch(quiet.text, /Year to date/);
  f.account.view = () => ({ status: 'active', since: '2026-04-01', totals: null });
  const missing = await f.show(2025);
  assert.match(missing.text, /2026-04-01 UTC.*No recorded history for 2025 UTC/);
  assert.doesNotMatch(missing.text, /Slash commands|preview attempts|deliveries confirmed/i);
});

test('off on an active account requires confirmation, cancellation consumes both options and stale clicks cannot erase a rejoin', async t => {
  const f = fixture(t, active);
  const prompt = await f.show(undefined, TEST_USER_ID, true);
  assert.match(prompt.text, /permanently.*both years.*off preference.*Anonymous totals.*Remove card/);
  const confirm = prompt.button('Confirm stop & delete');
  assert.match((await f.press(prompt.button('Cancel'))).text, /Nothing changed/);
  assert.match((await f.press(confirm)).text, /expired/i);
  assert.deepEqual(f.stopped, []);
  const next = (await f.confirm()).button('Confirm stop & delete');
  assert.match((await f.press(next, OTHER)).text, /expired/i);
  assert.match((await f.press(next)).text, /both years.*deleted.*Anonymous totals and shared cards/);
  const restart = (await f.show()).button('Restart my Wrapped');
  assert.match((await f.press(restart)).text, /on again/i);
  for (const id of [next, confirm, restart]) assert.match((await f.press(id)).text, /expired/i);
  assert.deepEqual(f.stopped, [TEST_USER_ID]);
});

test('controls expire after five minutes, on a new view, on close and after an undelivered reply', async t => {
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
  const request = commandInteraction(events, { guildId: null, options: { getInteger: () => null, getBoolean: () => null } });
  const send = request.reply;
  request.reply = async payload => { await send(payload); throw Error('Discord unavailable'); };
  await assert.rejects(f.cmd.show(request as unknown as ChatInputCommandInteraction), /Discord unavailable/);
  assert.match((await f.press(response(events).button('Stop & delete'))).text, /expired/);
  assert.deepEqual(f.stopped, []);
});

test('idle controls expire without a later request and pending memory stays bounded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t, { status: 'stopped' });
  const expired = (await f.show()).button('Restart my Wrapped');
  t.mock.timers.tick(FIVE_MINUTES);
  assert.match((await f.press(expired)).text, /expired/);
  const oldest = (await f.show()).button('Restart my Wrapped');
  for (let n = 0; n < 999; n++) await f.show(2026, String(n));
  const latest = (await f.show(2026, OTHER)).button('Restart my Wrapped');
  assert.match((await f.press(oldest)).text, /expired/);
  assert.match((await f.press(latest, OTHER)).text, /on again/);
});

test('overlapping clicks and commands cannot race either save', async t => {
  for (const restart of [true, false]) {
    const f = fixture(t, restart ? { status: 'stopped' } : active);
    const wait = deferred<boolean>();
    let changes = 0;
    f.account[restart ? 'enable' : 'stop'] = async () => { changes++; return wait.promise; };
    const control = restart ? (await f.show()).button('Restart my Wrapped') : (await f.confirm()).button('Confirm stop & delete');
    const completion = f.press(control);
    assert.match((await f.press(control)).text, /expired/);
    assert.match((await f.show()).text, /already in progress/);
    wait.resolve(true);
    assert.match((await completion).text, restart ? /on again/ : /deleted/);
    assert.equal(changes, 1);
  }
});

test('changed state cannot be undone by stale controls', async t => {
  const f = fixture(t, active);
  const confirm = (await f.confirm()).button('Confirm stop & delete');
  f.account.view = () => ({ status: 'stopped' });
  assert.match((await f.press(confirm)).text, /expired/);
  const restart = (await f.show()).button('Restart my Wrapped');
  f.account.view = () => active;
  assert.match((await f.press(restart)).text, /expired/);
  assert.deepEqual([f.enabled, f.stopped], [[], []]);
});

test('unavailable storage and failures remain private and unacknowledged, without logging error details', async t => {
  const f = fixture(t);
  const log = t.mock.method(console, 'error', () => {});
  for (const throws of [false, true]) {
    const failure = () => { throw Error('secret-path'); };
    f.account.view = throws ? failure : () => ({ status: 'unavailable' });
    const unavailable = await f.show();
    assert.match(unavailable.text, /unavailable.*contact the operator/);
    assert.deepEqual(unavailable.buttons.map(b => b.url), [PRIVACY]);
    f.account.enable = f.account.stop = throws ? failure : async () => false;
    f.account.start = throws ? failure : () => false;
    f.account.view = () => ({ status: 'inactive' });
    assert.match((await f.show()).text, /unavailable/);
    assert.match((await f.show(undefined, TEST_USER_ID, true)).text, /Could not verify/);
    f.account.view = () => ({ status: 'stopped' });
    assert.match((await f.press((await f.show()).button('Restart my Wrapped'))).text, /Could not verify/);
    f.account.view = () => active;
    const deleted = await f.press((await f.confirm()).button('Confirm stop & delete'));
    assert.match(deleted.text, /Could not verify/);
    assert.doesNotMatch(deleted.text, /have been deleted/);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('unrelated buttons pass through and malformed controls fail privately', async t => {
  const f = fixture(t);
  for (const customId of ['linky:retry', 'unrelated:button'])
    assert.equal(await f.cmd.press({ customId } as ButtonInteraction), false);
  for (const suffix of ['', 'unknown:abc', 'restart:short', 'restart:aaaaaaaaaaaaaaaaaaaaaa:extra'])
    assert.match((await f.press('linky:wrapped:' + suffix)).text, /expired/);
  assert.deepEqual([f.started, f.enabled, f.stopped], [[], [], []]);
});
