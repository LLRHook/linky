import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, TextDisplayBuilder, type ButtonInteraction } from 'discord.js';
import { manualButtons } from '../src/commands/fixMedia';
import { handleCopyLink } from '../src/services/CopyLink';
import { repostControls } from '../src/services/RepostPresentation';

const post = (id: number) => `https://x.com/a/status/${id}`;
const posts = (count: number) => Array.from({ length: count }, (_, index) => post(index + 1));
type Button = { label?: string; custom_id?: string; emoji?: { name?: string } };
const row = (rows: readonly { toJSON(): unknown }[]) =>
  rows.flatMap(value => (value.toJSON() as { components: Button[] }).components).map(button => button.label ?? button.emoji?.name);

async function click(components: readonly { toJSON(): unknown }[], customId = 'linky:copy-link') {
  const replies: { content: string; flags: number; allowedMentions: unknown }[] = [];
  const handled = await handleCopyLink({ customId, message: { components },
    reply: async (value: never) => { replies.push(value); } } as unknown as ButtonInteraction);
  return { handled, replies };
}

test('an icon-only copy button sits right of Original post and leaves room for Remove', () => {
  const sharer = { id: '123456789012345678', name: 'Ada' };
  assert.deepEqual(row(repostControls(post(1), { sharer })), ['Original post', '🔗', 'Remove', 'Shared by Ada']);
  assert.deepEqual(row(repostControls(post(1), { retry: true })), ['Original post', '🔗', 'Retry preview', 'Remove']);
  assert.deepEqual(row(repostControls(posts(3).join(' '))), ['Original post', 'Original post 2', 'Original post 3', '🔗', 'Remove']);
  for (const remove of [true, false]) assert.ok(!row(repostControls(posts(4).join(' '), { remove })).includes('🔗'), 'four links fill the row');
  assert.ok(!row(repostControls(posts(3).join(' '), { retry: true })).includes('🔗'));
  assert.deepEqual(row(repostControls('no link here')), ['Remove']);
  const rows = repostControls(posts(4).join(' '), { sharer });
  assert.deepEqual(rows.map(value => row([value])), [['Original post', 'Original post 2', 'Original post 3', 'Original post 4', 'Remove'], ['Shared by Ada']],
    'a full row never drops the credit');
  assert.deepEqual(row(repostControls('', { sharer: { id: sharer.id } })), ['Remove', 'Shared']);
});

test('the copy button answers the clicker privately with only the links of the message', async () => {
  const one = await click([new TextDisplayBuilder().setContent('A block'), ...repostControls(`look ${post(1)}#top`)]);
  assert.equal(one.handled, true);
  assert.deepEqual(one.replies, [{ content: post(1), flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds, allowedMentions: { parse: [] } }]);
  const six = manualButtons(posts(6).map(source => ({ source }))).rows();
  const other = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open on QB Dimes').setURL('https://qbdimes.io/'));
  assert.equal((await click([...six, other])).replies[0].content, posts(6).join('\n'), 'both rows, no other link button');
});

test('links that would not fit one message are left out whole', async () => {
  const long = Array.from({ length: 5 }, (_, index) => `https://example.com/${index}${'a'.repeat(490)}`);
  const { content } = (await click(manualButtons(long.map(source => ({ source }))).rows())).replies[0];
  assert.ok(content.length <= 2_000);
  assert.deepEqual(content.split('\n'), long.slice(0, 3));
});

test('other buttons are left alone, and a message without a link says so', async () => {
  assert.deepEqual(await click(repostControls(post(1)), 'linky:remove'), { handled: false, replies: [] });
  assert.equal((await click([])).replies[0].content, 'This post has no link to copy.');
});
