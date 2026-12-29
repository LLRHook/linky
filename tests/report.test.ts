import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { crc32 } from 'node:zlib';
import { ComponentType, MessageFlags, MessageFlagsBitField, MessageReferenceType, type ButtonInteraction, type ChatInputCommandInteraction, type MessageContextMenuCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { ReportForms, type ReportOptions } from '../src/commands/report';
import type { ReportedAttempt } from '../src/services/DeliveryDiagnostics';
import { ReportStore, type Report, type ReportDetails } from '../src/services/ReportStore';
import { buttonInteraction, commandInteraction, TEST_BOT_ID, TEST_USER_ID, type InteractionEvent } from './support/discord';

const root = mkdtempSync(join(tmpdir(), 'linky-reports-'));
after(() => rmSync(root, { recursive: true, force: true }));
let next = 0;
const START = Date.parse('2026-12-26T12:00:00Z'), DAY = 86_400_000;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const details = (messageId?: string): ReportDetails => ({ guildId: '1', channelId: '2', links: [], version: '1.5.0', ...(messageId ? { messageId } : {}) });
const setup = () => { const clock = { now: START }, directory = join(root, String(next++)); return { clock, directory, store: new ReportStore(directory, () => clock.now) }; };
const files = (directory: string, state = 'open') => readdirSync(join(directory, state)).map(name => JSON.parse(readFileSync(join(directory, state, name), 'utf8')) as Report);
const handle = (directory: string) => { const [name] = readdirSync(join(directory, 'open')); renameSync(join(directory, 'open', name), join(directory, 'done', name)); };

test('a second report of an open post joins it; a handled post can be reported again', async () => {
  const { directory, store } = setup();
  assert.equal((await store.add(details('10'), 'a', 'broken')).outcome, 'saved');
  assert.deepEqual(await store.add(details('10'), 'b', 'looks-wrong'), { outcome: 'saved', reference: { reportId: files(directory)[0].id, note: 1 }, images: 0 });
  assert.deepEqual(files(directory)[0].notes.map(note => [note.reporterId, note.kind]), [['a', 'broken'], ['b', 'looks-wrong']]);
  handle(directory);
  assert.equal((await store.add(details('10'), 'c', 'broken')).outcome, 'saved');
  assert.equal((await store.add(details(), 'd', 'broken')).outcome, 'saved');
  assert.equal((await store.add(details(), 'd', 'broken')).outcome, 'saved');
  assert.equal(files(directory).length, 3, 'reports without a message never merge');
});

test('a person gets five reports a day, handled ones included, and simultaneous sends cannot pass that', async () => {
  const { clock, directory, store } = setup();
  await store.add(details('1'), 'a', 'broken');
  handle(directory);
  const results = await Promise.all(['2', '3', '4', '5', '6', '7'].map(id => store.add(details(id), 'a', 'broken')));
  assert.deepEqual(results.map(result => result.outcome), ['saved', 'saved', 'saved', 'saved', 'person-limit', 'person-limit']);
  assert.equal((await store.add(details('8'), 'b', 'broken')).outcome, 'saved');
  clock.now += DAY + 1;
  assert.equal((await store.add(details('9'), 'a', 'broken')).outcome, 'saved');
});

test('two hundred open reports and ten notes are the limits; reports and screenshots go after 30 days', async () => {
  const { clock, directory, store } = setup();
  await store.add(details('0'), 'person', 'broken', { images: [{ bytes: PNG, extension: 'png' }] });
  const [saved] = files(directory), prefix = saved.id.slice(0, -6);
  assert.deepEqual(readFileSync(join(directory, 'images', saved.notes[0].images![0])), PNG);
  for (let i = 1; i < 199; i++) {
    const id = prefix + i.toString(16).padStart(6, '0');
    writeFileSync(join(directory, 'open', `${id}.json`), JSON.stringify({ ...saved, id, messageId: String(i), notes: Array(i === 8 ? 10 : 1).fill(saved.notes[0]) }));
  }
  assert.equal((await store.add(details('199'), 'last', 'broken')).outcome, 'saved');
  assert.equal((await store.add(details('new'), 'z', 'broken')).outcome, 'full');
  assert.equal((await store.add(details('7'), 'z', 'broken')).outcome, 'saved', 'an open post still takes notes');
  assert.equal((await store.add(details('8'), 'z', 'broken')).outcome, 'full');
  clock.now += 30 * DAY + 1;
  await store.prune();
  assert.equal(files(directory).length, 0);
  assert.deepEqual(readdirSync(join(directory, 'images')), []);
});

function message(fromLinky: boolean, text = 'look at https://example.com/a?b=1 ') {
  return { id: '555555555555555555', type: 0, author: { id: fromLinky ? TEST_BOT_ID : TEST_USER_ID }, content: fromLinky ? '' : text,
    attachments: new Map([['1', { name: 'clip.mp4', contentType: 'video/mp4', size: 5 }]]),
    embeds: fromLinky ? [{ toJSON: () => ({ title: 'Card title', url: 'https://example.com/card' }) }] : [],
    components: fromLinky ? [{ toJSON: () => ({ type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, label: 'Original post', url: 'https://example.com/original' }] }) }] : [] };
}
const attempt = { platform: 'x', mode: 'automatic', outcome: 'unavailable', stages: [] } satisfies ReportedAttempt;

/** Drives the private message, its buttons and the form the way Discord does. */
function reporter(target?: ReturnType<typeof message>, options: ReportOptions = {}, guildId: string | null = '1') {
  const { clock, directory, store } = setup(), events: InteractionEvent[] = [], modals: any[] = [];
  const forms = new ReportForms(store, { now: () => clock.now, ...options });
  const showModal = async (modal: { toJSON(): unknown }) => { modals.push(modal.toJSON()); };
  const buttons = (): string[] => JSON.parse(JSON.stringify(events.at(-1)!.payload.components)).flatMap((row: any) => row.components.map((item: any) => item.custom_id));
  return { clock, directory, events, modals, forms, buttons, text: () => events.at(-1)!.payload.content as string,
    start: () => forms.show(commandInteraction(events, { id: '1', client: { user: { id: TEST_BOT_ID } }, isMessageContextMenuCommand: () => Boolean(target),
      guildId, targetMessage: target }) as unknown as ChatInputCommandInteraction & MessageContextMenuCommandInteraction),
    press: (customId: string) => forms.press(buttonInteraction(events, { customId, showModal,
      update: async (payload: any) => { events.push({ name: 'update', payload }); }, editReply: async (payload: any) => { events.push({ name: 'edit', payload }); } }) as unknown as ButtonInteraction),
    submit: (answers: { text?: string; link?: string; device?: string; images?: object[] }, customId = modals.at(-1)?.custom_id) =>
      forms.submit(commandInteraction(events, { customId, deferUpdate: async () => {}, fields: {
        getTextInputValue: (name: 'text' | 'link') => answers[name] ?? '', getRadioGroup: () => answers.device ?? null,
        getUploadedFiles: () => answers.images ? new Map(answers.images.map((image, index) => [index, image])) : null } }) as unknown as ModalSubmitInteraction) };
}

test('one tap saves delivery details and only the reporter’s own server text', async () => {
  for (const [fromLinky, index, kind] of [[true, 0, 'broken'], [false, 1, 'looks-wrong']] as const) {
    const report = reporter(message(fromLinky), { attempts: () => [attempt] });
    await report.start();
    assert.match(report.text(), fromLinky ? /without message content or links/ : /your message text, links and attachment names/);
    assert.match(report.text(), /AI providers.*expire after 30 days.*violations.*linkybot\.dev\/privacy/s);
    const choice = report.buttons()[index];
    await Promise.all([report.press(choice), report.press(choice)]);
    const edits = report.events.filter(event => event.name === 'edit');
    assert.match(edits.at(-1)!.payload.content, /look into it/);
    const [saved] = files(report.directory);
    assert.ok(report.text().includes(saved.id));
    assert.deepEqual(saved.notes.map(note => note.kind), [kind], 'a double tap is one report');
    assert.deepEqual(saved.attempts, [attempt]);
    assert.deepEqual(saved.links, fromLinky ? [] : ['https://example.com/a?b=1']);
    if (fromLinky) { assert.equal(saved.message, undefined); continue; }
    assert.equal(saved.message!.content, 'look at https://example.com/a?b=1 ');
    assert.equal(saved.message!.embeds.length, 0);
    assert.deepEqual(saved.message!.attachments, [{ name: 'clip.mp4', type: 'video/mp4', size: 5 }]);
    assert(!JSON.stringify(saved.message).includes(TEST_USER_ID), 'the copy does not name its author');
  }
});

test('DMs, forwarded messages and other authors send IDs and diagnostics without a copy or prefilled links', async () => {
  const forward = { ...message(false), messageSnapshots: new Map([['1', message(false)]]) };
  const forwardedReference = { ...message(false), reference: { type: MessageReferenceType.Forward } };
  const snapshotFlag = { ...message(false), flags: new MessageFlagsBitField(MessageFlags.HasSnapshot) };
  for (const [target, guildId] of [[forward, '1'], [forwardedReference, '1'], [snapshotFlag, '1'], [{ ...message(false), author: { id: 'someone-else' } }, '1'],
    [message(true), null], [message(false), null]] as const) {
    const report = reporter(target, { attempts: () => [attempt] }, guildId);
    await report.start();
    assert.match(report.text(), /without message content or links/);
    await report.press(report.buttons()[0]);
    const [saved] = files(report.directory);
    assert.equal(saved.messageId, target.id);
    assert.deepEqual(saved.attempts, [attempt]);
    assert.deepEqual(saved.links, []);
    assert.equal(saved.message, undefined);
    await report.press(report.buttons()[0]);
    assert.equal(report.modals[0].components[1].component.value, undefined);
  }
});

test('a Linky replacement never copies the sharer, quoted reply, card or buttons into a report or form', async () => {
  const card = message(true);
  const target = { ...card, content: 'another member wrote this https://example.com/private',
    components: [{ toJSON: () => ({ type: ComponentType.TextDisplay, content: 'quoted reply' }) }, ...card.components] };
  const report = reporter(target as ReturnType<typeof message>, { attempts: () => [attempt] });
  await report.start();
  await report.press(report.buttons()[0]);
  await report.press(report.buttons()[0]);
  await report.submit({ text: 'Image missing' });
  const [saved] = files(report.directory);
  assert.doesNotMatch(JSON.stringify([saved, report.modals]), /another member|quoted reply|Card title|example\.com|clip\.mp4/);
  assert.equal(saved.messageId, target.id);
  assert.equal(saved.fromLinky, true);
  assert.deepEqual(saved.attempts, [attempt]);
  assert.equal(saved.notes[0].text, 'Image missing');
});

test('only Linky answers contribute command metadata to the private lookup, never to stored reports', async () => {
  const interactionMetadata = { id: '100000000000000015', user: { id: '100000000000000016' } };
  for (const fromLinky of [false, true]) {
    const target = { ...message(fromLinky), interactionMetadata };
    const lookups: unknown[] = [];
    const report = reporter(target, { attempts: value => { lookups.push(value.command); return [attempt]; } });
    await report.start();
    await report.press(report.buttons()[0]);
    assert.deepEqual(lookups, [fromLinky ? { id: interactionMetadata.id, userId: interactionMetadata.user.id } : undefined]);
    const stored = JSON.stringify(files(report.directory));
    assert(!stored.includes(interactionMetadata.id) && !stored.includes(interactionMetadata.user.id));
  }
});

test('reporting your own message omits third-party previews while keeping your typed link', async () => {
  const card = message(true);
  const report = reporter({ ...message(false), embeds: card.embeds, components: card.components });
  await report.start();
  await report.press(report.buttons()[0]);
  const [saved] = files(report.directory);
  assert.deepEqual(saved.links, ['https://example.com/a?b=1']);
  assert.doesNotMatch(JSON.stringify(saved), /Card title|example\.com\/(card|original)/);
});

test('report actions bind to the original reporter and reject forged form submissions before reading fields', async () => {
  const report = reporter(message(true));
  await report.start();
  const [customId] = report.buttons();
  await report.forms.press(buttonInteraction(report.events, { customId, user: { id: 'other' },
    update: async (payload: any) => { report.events.push({ name: 'update', payload }); } }) as unknown as ButtonInteraction);
  assert.match(report.text(), /expired/);
  assert.equal(existsSync(report.directory), false);
  await report.press(customId);
  await report.forms.submit(commandInteraction(report.events, { customId: 'linky:report:form:1',
    user: { id: 'other' }, deferUpdate: async () => {} }) as unknown as ModalSubmitInteraction);
  assert.match(report.text(), /expired/);
  assert.equal(files(report.directory)[0].notes[0].reporterId, TEST_USER_ID);
});

test('the delivery log is read when the report is sent, and a later report refreshes it', async () => {
  const outcomes: ReportedAttempt['outcome'][] = ['unfinished', 'timeout'];
  const report = reporter(message(true), { attempts: () => [{ ...attempt, outcome: outcomes.shift()! }] });
  for (const expected of ['unfinished', 'timeout']) {
    await report.start(); await report.press(report.buttons()[0]);
    assert.equal(files(report.directory)[0].attempts![0].outcome, expected);
  }
});

test('an oversized message is kept as bounded text', async () => {
  const report = reporter(message(false, 'x'.repeat(25_000)));
  await report.start(); await report.press(report.buttons()[0]);
  const copy = files(report.directory)[0].message!;
  assert.equal(copy.cut, true); assert.equal(copy.content.length, 8_000); assert.deepEqual(copy.attachments, []);
});

const upload = (overrides = {}) => ({ url: 'https://cdn.discordapp.com/ephemeral-attachments/1/2/a.png', size: PNG.length, ...overrides });

test('details join the report already sent; only real images from Discord are kept', async () => {
  const asked: string[] = [];
  const report = reporter(message(true), { fetch: (async (url: string) => { asked.push(url); return new Response(url.endsWith('fake.png') ? 'not an image' : PNG); }) as typeof fetch });
  await report.start(); await report.press(report.buttons()[0]);
  await report.press(report.buttons()[0]);
  const labels = report.modals[0].components.map((item: any) => item.label);
  assert.deepEqual(labels, ['What happened?', 'Which link?', 'Where did you see it?', 'Screenshots']);
  assert.equal(report.modals[0].components[0].component.required, false);
  assert.equal(report.modals[0].components[1].component.value, undefined);
  await report.submit({ text: ' cut off ', link: 'https://example.com/other', device: 'Android',
    images: [upload(), upload({ url: 'https://cdn.discordapp.com/fake.png' }), upload({ url: 'https://evil.example/a.png' })] });
  assert.match(report.text(), /details were added\. Some screenshots could not be saved/);
  assert(!asked.some(url => url.includes('evil')));
  const [{ id, notes: [note] }] = files(report.directory);
  assert.deepEqual([note.kind, note.text, note.link, note.device, note.images], ['broken', 'cut off', 'https://example.com/other', 'Android', [`${id}-0-0.png`]]);
  assert.deepEqual(readFileSync(join(report.directory, 'images', `${id}-0-0.png`)), PNG);
});

/** A valid PNG made larger by an unused text chunk. */
function paddedPng(size: number): Buffer {
  const body = Buffer.concat([Buffer.from('tEXt'), Buffer.alloc(size, 'a')]), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(size); checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([PNG.subarray(0, -12), length, body, checksum, PNG.subarray(-12)]);
}

test('screenshots stop at the storage limit, and the report is still saved', async () => {
  const { directory, store } = setup(), images = join(directory, 'images');
  mkdirSync(images, { recursive: true });
  const old = join(images, `${START.toString(36)}-aaaaaa-0-0.png`);
  writeFileSync(old, ''); truncateSync(old, 200 * 1024 * 1024 - PNG.length);
  const extra = { images: [{ bytes: PNG, extension: 'png' as const }, { bytes: PNG, extension: 'png' as const }] };
  const result = await store.add(details('1'), 'a', 'broken', extra);
  assert.equal(result.outcome === 'saved' && result.images, 1);
  assert.equal(files(directory)[0].notes[0].images!.length, 1);
});

test('an image larger than its declared size, or of another type, is not kept', async () => {
  const report = reporter(message(true), { fetch: (async (url: string) => new Response(url.endsWith('.gif') ? 'GIF89a' : new Uint8Array(paddedPng(8 * 1024 * 1024)))) as typeof fetch });
  await report.start(); await report.press(report.buttons()[0]); await report.press(report.buttons()[0]);
  await report.submit({ images: [upload(), upload({ url: 'https://cdn.discordapp.com/a.gif' }), upload({ size: 9 * 1024 * 1024 })] });
  assert.match(report.text(), /could not be saved/);
  assert.equal(existsSync(join(report.directory, 'images')), false);
});

test('opening the form gives a fresh 15 minutes', async () => {
  const report = reporter(message(true));
  await report.start(); await report.press(report.buttons()[0]);
  report.clock.now += 14 * 60_000;
  await report.press(report.buttons()[0]);
  report.clock.now += 14 * 60_000;
  await report.submit({ text: 'slow typist' });
  assert.equal(files(report.directory)[0].notes[0].text, 'slow typist');
});

test('details for a report handled meanwhile are refused plainly', async () => {
  const report = reporter(message(true));
  await report.start(); await report.press(report.buttons()[0]); await report.press(report.buttons()[0]);
  handle(report.directory);
  await report.submit({ text: 'late' });
  assert.match(report.text(), /already handled/);
});

test('/report opens the form, needs a description and saves only when it is sent', async () => {
  const report = reporter();
  await report.start();
  assert.match(report.text(), /what you write next/);
  await report.press(report.buttons()[1]);
  assert.equal(report.modals[0].components[0].component.required, true);
  assert.equal(existsSync(report.directory), false);
  await report.submit({ text: 'Setup menu is empty' });
  assert.match(report.text(), /look into it/);
  const [saved] = files(report.directory);
  assert.deepEqual([saved.message, saved.notes[0].kind, saved.notes[0].text], [undefined, 'looks-wrong', 'Setup menu is empty']);
});

test('expired reports save nothing, and other buttons and forms are left alone', async () => {
  const report = reporter(message(true));
  await report.start();
  const [broken] = report.buttons();
  report.clock.now += 15 * 60_000;
  await report.press(broken);
  assert.match(report.text(), /expired/);
  await report.submit({ text: 'late' }, 'linky:report:form:1');
  assert.match(report.text(), /expired/);
  assert.equal(await report.press('linky:remove'), false);
  assert.equal(await report.submit({}, 'linky:leetify:key'), false);
  assert.equal(existsSync(report.directory), false);
});
