import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActionRowBuilder, Collection, ContainerBuilder, MessageFlags, type Attachment, type Message, type MessageCreateOptions } from 'discord.js';
import { deliveryPlatform } from '../src/services/DeliveryAttempt';
import { createQbDimesDays, findQbDimesShare, isQbDimesUrl, qbDimesBlock, type QbDimesDay } from '../src/services/QbDimes';
import { createLinkRepostHandler } from '../src/services/SocialLinkService';
import { botMessage, repostSource, sendableChannel, TEST_CHANNEL_ID } from './support/discord';

// The texts and links are the site's own output on 2026-12-24.
const RESULT = 'Dimes No. 17\n🟢🟢🪙⚪🟢\n121.9 passer rating, 1 dime. Pro Bowl.\nPlayed like Caleb Williams.\nThrowback: 2011 Tony Romo.';
const PRIMETIME = 'Dimes No. 17 Primetime 🌙 💰\n⚫🔴🟡🪙🟢\n66.5 passer rating, 1 dime. Backup QB.';
const KEYS = 'Dimes Keys No. 17\n7/8 right reads · 1.02s\n🟩🟨🟧🟩🟩🟩🟩🟩';
const LINK = 'https://qbdimes.io/?c=17_1600.1500.2000.600.2000_CHK';
const CHALLENGE = LINK.replace('CHK', 'mc0');
const DAY: QbDimesDay = { players: 200, mean: 573.2, scores: new Map([[100, 150], [770, 20], [1000, 30]]) };

const texts = (value: unknown): string[] => value && typeof value === 'object'
  ? Object.entries(value).flatMap(([key, child]) => key === 'content' && typeof child === 'string' ? [child] : texts(child)) : [];
const shown = async (content: string, day: QbDimesDay | null = null) =>
  texts(await qbDimesBlock(findQbDimesShare(content)!, 'lead', async () => day)).slice(1);

test('a shared result keeps every number, name and snap', async () => {
  for (const content of [`${RESULT} https://qbdimes.io/`, `${RESULT}\nqbdimes.io`, `${RESULT} https://qbdimes.io`]) {
    const share = findQbDimesShare(content)!;
    assert.equal(share.rest, '', content);
    assert.deepEqual(await shown(content, DAY), [
      '-# Dimes No. 17 · December 24, 2026\n# 121.9 passer rating\n**Pro Bowl** · 770 of 1,000 points\n**Top 25%** of 200 players · average 90.7',
      '`1` 🟢 Good snap\n`2` 🟢 Good snap\n`3` 🪙 Dime\n`4` ⚪ Miss\n`5` 🟢 Good snap',
      '**1** dime · **1** perfect throw · **0** picks · **0** sacks\nPlayed like **Caleb Williams**\nThrowback: **2011 Tony Romo**',
    ], content);
  }
});

test('Primetime and Keys results have their own card, without the daily comparison', async () => {
  assert.deepEqual(await shown(`${PRIMETIME}\nqbdimes.io`, DAY), [
    '-# Dimes Primetime 🌙 No. 17 · December 24, 2026\n# 66.5 passer rating\n**Backup QB** · 420 of 1,000 points',
    '`1` ⚫ Sacked\n`2` 🔴 Pick\n`3` 🟡 Laser\n`4` 🪙 Dime\n`5` 🟢 Good snap',
    '**1** dime · **2** perfect throws · **1** pick · **1** sack\n💰 Hit the money snap']);
  assert.deepEqual(await shown(`${KEYS}\nhttps://qbdimes.io`, DAY), [
    '-# Dimes Keys No. 17 · December 24, 2026\n# 7/8\nright reads · **1.02s** average',
    '🟩🟨🟧🟩🟩🟩🟩🟩\n-# 🟩 Right · 🟨 Right, they swapped jobs · 🟧 Wrong']);
});

test('a challenge link adds points per snap and keeps its button', async () => {
  const alone = findQbDimesShare(`I threw a 121.9 on Dimes No. 17. Think you can read it better? ${CHALLENGE}`)!;
  assert.equal(alone.rest, '');
  assert.match((await shown(CHALLENGE))[1], /^`1` \*\*160\*\* pts\n`2` \*\*150\*\* pts\n`3` \*\*200\*\* pts\n`4` \*\*60\*\* pts\n`5` \*\*200\*\* pts$/);
  const both = findQbDimesShare(`${RESULT}\n${CHALLENGE}`)!;
  assert.equal(both.results.length, 1, 'one game is one card');
  assert.match((await shown(`${RESULT}\n${CHALLENGE}`))[1], /^`1` 🟢 Good snap · \*\*160\*\* pts\n/);
  assert.match(JSON.stringify(await qbDimesBlock(both, 'lead')), /"label":"Beat this score","url":"https:\/\/qbdimes\.io\/\?c=17_1600/);
  assert.match(JSON.stringify(await qbDimesBlock(findQbDimesShare(`${RESULT} qbdimes.io`)!, 'lead')), /"label":"Play QB Dimes","url":"https:\/\/qbdimes\.io\/"/);
  const reply = findQbDimesShare(`I threw a 121.9 on Dimes No. 17, you had 95.0. Your move.\n${CHALLENGE}`)!;
  assert.equal(reply.rest, 'I threw a 121.9 on Dimes No. 17, you had 95.0. Your move.');
  const primetime = findQbDimesShare(CHALLENGE.replace('?c=', '?p='))!.results[0];
  assert.ok(primetime.game === 'dimes' && primetime.primetime);
});

test('the sharer’s own words stay, and names with full stops are read whole', async () => {
  const names = RESULT.replace('Caleb Williams', 'C.J. Stroud').replace('Tony Romo', 'Michael Vick Jr.');
  const share = findQbDimesShare(`beat this <@123>\n${names} https://qbdimes.io/ lol`)!;
  assert.equal(share.rest, 'beat this <@123>\n\nlol');
  assert.match((await shown(`${names} https://qbdimes.io/`))[2], /Played like \*\*C\.J\. Stroud\*\*\nThrowback: \*\*2011 Michael Vick Jr\.\*\*$/);
  assert.doesNotMatch((await shown(`${RESULT.replace('Caleb Williams', '@everyone **x**')}\nqbdimes.io`)).join(), /@everyone|\*\*x\*\*/);
  const two = findQbDimesShare(`${RESULT}\nqbdimes.io\n${PRIMETIME}\nqbdimes.io\n${KEYS}\nhttps://qbdimes.io`)!;
  assert.equal(two.results.length, 3); assert.equal(two.rest, '');
});

test('anything the card could not show in full is left alone', () => {
  for (const content of ['https://qbdimes.io/', 'play qbdimes.io', RESULT, `||${RESULT}|| https://qbdimes.io/`, `\`\`\`${RESULT}\`\`\` qbdimes.io`,
    `${RESULT} <https://qbdimes.io/>`, `${RESULT} https://qbdimes.io/ https://example.com/a`, `${RESULT} https://qbdimes.io/faq/`,
    `${RESULT} https://qbdimes.io/?room=abc`, `${RESULT} https://qbdimes.io.evil.test/`, LINK.replace('CHK', 'abc'), CHALLENGE.replace('1600', '2000'),
    `${RESULT.replace('121.9', '999.9')} qbdimes.io`, Array(4).fill(RESULT).join('\n') + '\nqbdimes.io']) {
    assert.equal(findQbDimesShare(content), undefined, content);
  }
  assert.ok(isQbDimesUrl('https://qbdimes.io')); assert.ok(!isQbDimesUrl('http://qbdimes.io/'));
  assert.equal(deliveryPlatform(`${RESULT} https://qbdimes.io/`), 'qbdimes');
});

test('the daily numbers are asked once per date and never trusted blindly', async () => {
  const body = { day: '2026-12-24', finished: { n: 200, mean: 573.2, hist: { 100: 150, 770: 20, 1000: 30 } } };
  const now = Date.UTC(2026, 11, 24, 12), asked: string[] = [];
  const answer = (value: unknown, status = 200) => createQbDimesDays(async url => { asked.push(String(url)); return new Response(JSON.stringify(value), { status }); }, () => now);
  const lookup = answer(body);
  assert.deepEqual(await Promise.all([lookup(17), lookup(17)]), [DAY, DAY]);
  assert.deepEqual(asked, ['https://qbdimes.io/api/split?day=2026-12-24']);
  asked.length = 0;
  assert.equal(await lookup(19), null); assert.equal(await lookup(0), null);
  assert.deepEqual(asked, [], 'a day that has not started is not asked for');
  for (const finished of [{ ...body.finished, n: 201 }, { ...body.finished, n: 2, hist: { 1: 2 } }, { ...body.finished, mean: 1001 },
    { ...body.finished, hist: { 100: -1 } }, { ...body.finished, hist: { x: 200 } }, undefined]) assert.equal(await answer({ ...body, finished })(17), null, JSON.stringify(finished));
  assert.equal(await answer({ ...body, day: '2026-12-23' })(17), null);
  assert.equal(await answer(body, 500)(17), null);
  assert.equal(await createQbDimesDays(async () => { throw new Error('offline'); }, () => now)(17), null);
});

function delivery(content: string, options: Parameters<typeof createLinkRepostHandler>[3] = {}, attachments = new Collection<string, Attachment>()) {
  const events: string[] = [], sends: MessageCreateOptions[] = [], edits: { components?: { type: number }[] }[] = [];
  const replacement = botMessage({ edit: async (payload: typeof edits[number]) => { edits.push(payload); return replacement; }, delete: async () => { events.push('remove card'); } });
  const source = repostSource({ content, attachments, delete: async () => { events.push('delete original'); },
    channel: sendableChannel({ send: async (payload: MessageCreateOptions) => { events.push('send'); sends.push(payload); return replacement; } }) });
  const run = () => createLinkRepostHandler([TEST_CHANNEL_ID], { info() {}, warn() {}, error(...args: unknown[]) { events.push(`error ${JSON.stringify(args)}`); } }, undefined, {
    rememberRepost: async () => true, lookupArticle: async () => assert.fail('the card is not an article'), lookupQbDimesDay: async () => DAY, ...options })(source as unknown as Message);
  return { events, sends, edits, run };
}

test('automatic fixing replaces the share with one valid block that keeps Remove', async () => {
  for (const site of ['https://qbdimes.io/', 'qbdimes.io']) {
    const f = delivery(`gg\n${RESULT}\n${site}`);
    await f.run();
    assert.deepEqual(f.events, ['send', 'delete original'], site);
    const [sent] = f.sends, components = sent.components as { type: number }[];
    assert.equal(sent.flags, MessageFlags.IsComponentsV2); assert.equal(sent.content, undefined);
    assert.equal(texts(components)[0], 'gg');
    // discord.js checks the component rules Discord enforces.
    const container = components.find(component => component.type === 17)!;
    assert.deepEqual(new ContainerBuilder(container as never).toJSON(), container);
    const controls = f.edits.at(-1)!.components!;
    assert.deepEqual(controls.slice(0, 2), components.slice(0, 2), 'the final edit keeps the card');
    assert.match(JSON.stringify(components[2]), /linky:shared-by/);
    assert.match(JSON.stringify(controls.slice(2)), /linky:remove/); assert.doesNotMatch(JSON.stringify(controls), /Original post/);
    assert.ok(new ActionRowBuilder(controls[2] as never).toJSON());
  }
});

test('Reply mode and an uploaded picture keep the original; a failed comparison keeps the card', async () => {
  const picture = new Collection([['1', { id: '1', name: 'a.png', size: 10, url: 'https://cdn.discordapp.com/a.png', flags: { has: () => false } } as unknown as Attachment]]);
  for (const f of [delivery(`${RESULT} https://qbdimes.io/`, { serverPreferences: () => ({ mode: 'reply' }) }), delivery(`${RESULT} https://qbdimes.io/`, {}, picture)]) {
    await f.run();
    assert.deepEqual(f.events, ['send']); assert.ok(f.sends[0].reply); assert.equal((f.sends[0].files as unknown[]).length, 0);
  }
  const f = delivery(`${RESULT} https://qbdimes.io/`, { lookupQbDimesDay: async () => { throw new Error('offline'); } });
  await f.run();
  assert.deepEqual(f.events, ['send', 'delete original']); assert.doesNotMatch(JSON.stringify(f.sends), /Top \d/);
});

test('the switch, !nolinky and an overlong message leave the share untouched', async () => {
  const off = { serverPreferences: () => ({ platforms: { qbdimes: false, articles: false } }) };
  for (const f of [delivery(`${RESULT} https://qbdimes.io/`, off), delivery(`${RESULT}\nqbdimes.io`, off), delivery(`!nolinky ${RESULT} https://qbdimes.io/`),
    delivery(`${'a'.repeat(3_000)}\n${RESULT} https://qbdimes.io/`), delivery('see qbdimes.io')]) {
    await f.run();
    assert.deepEqual(f.events, []);
  }
});
