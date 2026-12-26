import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ChannelType, ComponentType, type ChatInputCommandInteraction, type MessageContextMenuCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { ReportForms } from '../src/commands/report';
import { ReportStore, type Report, type ReportDetails } from '../src/services/ReportStore';
import { commandInteraction, TEST_BOT_ID, TEST_USER_ID, type InteractionEvent } from './support/discord';

const root = mkdtempSync(join(tmpdir(), 'linky-reports-'));
after(() => rmSync(root, { recursive: true, force: true }));
let next = 0;
const START = Date.parse('2026-12-26T12:00:00Z'), DAY = 86_400_000;
const details = (messageId?: string): ReportDetails => ({ guildId: '1', channelId: '2', links: [], version: '1.5.0', ...(messageId ? { messageId } : {}) });
const setup = () => { const clock = { now: START }, directory = join(root, String(next++)); return { clock, directory, store: new ReportStore(directory, () => clock.now) }; };
const files = (directory: string, state = 'open') => readdirSync(join(directory, state)).map(name => JSON.parse(readFileSync(join(directory, state, name), 'utf8')) as Report);

test('a second report of an open post joins it; a handled post can be reported again', async () => {
  const { directory, store } = setup();
  const first = await store.add(details('10'), 'a', 'broken');
  assert.equal(first.outcome, 'saved');
  assert.equal((await store.add(details('10'), 'b', 'same here')).outcome, 'merged');
  assert.deepEqual(files(directory)[0].notes.map(note => [note.reporterId, note.text]), [['a', 'broken'], ['b', 'same here']]);
  const [name] = readdirSync(join(directory, 'open'));
  renameSync(join(directory, 'open', name), join(directory, 'done', name));
  assert.equal((await store.add(details('10'), 'c', '')).outcome, 'saved');
  assert.equal((await store.add(details(), 'd', 'no message')).outcome, 'saved');
  assert.equal((await store.add(details(), 'd', 'another')).outcome, 'saved', 'reports without a message never merge');
});

test('a person gets five reports a day, handled ones included, and simultaneous sends cannot pass that', async () => {
  const { clock, directory, store } = setup();
  await store.add(details('1'), 'a', '');
  const [name] = readdirSync(join(directory, 'open'));
  renameSync(join(directory, 'open', name), join(directory, 'done', name));
  const results = await Promise.all(['2', '3', '4', '5', '6', '7'].map(id => store.add(details(id), 'a', '')));
  assert.deepEqual(results.map(result => result.outcome), ['saved', 'saved', 'saved', 'saved', 'person-limit', 'person-limit']);
  assert.equal((await store.add(details('8'), 'b', '')).outcome, 'saved');
  clock.now += DAY + 1;
  assert.equal((await store.add(details('9'), 'a', '')).outcome, 'saved');
});

test('two hundred open reports is the limit, and reports are deleted after 30 days', async () => {
  const { clock, directory, store } = setup();
  await store.add(details('0'), 'person', '');
  const [saved] = files(directory), prefix = saved.id.slice(0, -6);
  for (let i = 1; i < 199; i++) {
    const id = prefix + i.toString(16).padStart(6, '0');
    writeFileSync(join(directory, 'open', `${id}.json`), JSON.stringify({ ...saved, id, messageId: String(i) }));
  }
  assert.equal((await store.add(details('199'), 'last', '')).outcome, 'saved');
  assert.equal((await store.add(details('new'), 'z', '')).outcome, 'full');
  assert.equal((await store.add(details('7'), 'z', 'me too')).outcome, 'merged', 'an open post still takes notes');
  clock.now += 30 * DAY + 1;
  await store.prune();
  assert.equal(files(directory).length, 0);
});

const SECRET = 'members-only words';
function message(fromLinky: boolean) {
  return { id: '555555555555555555', author: { id: fromLinky ? TEST_BOT_ID : TEST_USER_ID }, content: fromLinky ? '' : `${SECRET} https://example.com/a?b=1 `,
    embeds: fromLinky ? [{ toJSON: () => ({ title: 'Card title', description: 'Body', url: 'https://example.com/card' }) }] : [],
    components: fromLinky ? [{ type: ComponentType.Container, components: [{ type: ComponentType.TextDisplay, content: 'Block text' }] },
      { type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, label: 'Original post', url: 'https://example.com/original' }] }]
      .map(component => ({ toJSON: () => component })) : [] };
}
function open(target?: ReturnType<typeof message>, id = '1') {
  const modals: any[] = [];
  const interaction = commandInteraction([], { id, client: { user: { id: TEST_BOT_ID } }, isMessageContextMenuCommand: () => Boolean(target), targetMessage: target,
    showModal: async (modal: { toJSON(): unknown }) => { modals.push(modal.toJSON()); } }) as unknown as ChatInputCommandInteraction & MessageContextMenuCommandInteraction;
  return { interaction, modals };
}
const submit = (events: InteractionEvent[], customId: string, note: string, client: object = {}) => commandInteraction(events,
  { customId, client, fields: { getTextInputValue: () => note } }) as unknown as ModalSubmitInteraction;

test('a report keeps Linky\'s own card, but only the links of anyone else\'s message, and the form says so', async () => {
  for (const fromLinky of [true, false]) {
    const { directory, store } = setup(), forms = new ReportForms(store), { interaction, modals } = open(message(fromLinky)), events: InteractionEvent[] = [];
    await forms.show(interaction);
    assert.match(JSON.stringify(modals[0]), fromLinky ? /what Linky's card shows/ : /this message's links/);
    assert.match(JSON.stringify(modals[0]), /Automated coding tools may read it\. Deleted after 30 days/);
    assert.equal(await forms.submit(submit(events, modals[0].custom_id, ' cut off ')), true);
    assert.match(events.at(-1)!.payload.content, /report was sent/);
    const [saved] = files(directory);
    assert.equal(saved.notes[0].text, 'cut off');
    assert.deepEqual(saved.links, fromLinky ? ['https://example.com/card', 'https://example.com/original'] : ['https://example.com/a?b=1']);
    assert.equal(saved.card, fromLinky ? 'Card title\nBody\nBlock text' : undefined);
    assert(!JSON.stringify(saved).includes(SECRET));
  }
});

test('/report needs a description; expired and unknown forms save nothing', async () => {
  const { clock, directory, store } = setup(), forms = new ReportForms(store, undefined, undefined, () => clock.now), { interaction, modals } = open();
  await forms.show(interaction);
  assert.equal(modals[0].components[0].component.required, true);
  clock.now += 15 * 60_000;
  const events: InteractionEvent[] = [];
  await forms.submit(submit(events, modals[0].custom_id, 'late'));
  assert.match(events.at(-1)!.payload.content, /expired/);
  assert.equal(await forms.submit(submit(events, 'linky:other', '')), false);
  assert.throws(() => files(directory), /ENOENT/);
});

test('a configured forum gets one thread per new report; a forum failure still thanks the reporter', async () => {
  for (const type of [ChannelType.GuildForum, ChannelType.GuildText]) {
    const { directory, store } = setup(), threads: any[] = [], failures: string[] = [], events: InteractionEvent[] = [];
    const forms = new ReportForms(store, '777', () => failures.push('failed'));
    const client = { channels: { fetch: async () => ({ type, threads: { create: async (thread: unknown) => { threads.push(thread); } } }) } };
    for (const id of ['1', '2']) {
      const { interaction, modals } = open(message(true), id);
      await forms.show(interaction);
      await forms.submit(submit(events, modals[0].custom_id, 'Hi @everyone', client));
    }
    assert.equal(files(directory).length, 1);
    assert.equal(threads.length, type === ChannelType.GuildForum ? 1 : 0);
    assert.equal(failures.length, type === ChannelType.GuildForum ? 0 : 1);
    if (threads.length) assert.deepEqual(threads[0].message.allowedMentions, { parse: [] });
    assert.match(events[1].payload.content, /report was sent/);
  }
});
