import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ApplicationCommandType, PermissionFlagsBits, PermissionsBitField, type ButtonInteraction, type ChatInputCommandInteraction, type Interaction, type MessageContextMenuCommandInteraction } from 'discord.js';
import { USAGE_ACTIONS, usageAction, type UsageAction } from '../src/services/UsageActions';
import { commandDefinitions } from '../src/commands/register';
import { SETUP_ACTIONS } from '../src/commands/setupPanel';
import { manualButtons } from '../src/commands/fixMedia';
import { directVideoButton } from '../src/commands/fixYouTube';
import { execute as executeLeetify } from '../src/commands/leetify';
import { execute as executePrompt } from '../src/commands/prompt';
import { ReportForms } from '../src/commands/report';
import { copyLinkButton } from '../src/services/CopyLink';
import { repostControls } from '../src/services/RepostPresentation';
import { controlsForYouTube } from '../src/services/YouTubeControls';
import { EromeAlbumSessions } from '../src/services/EromeAlbumSessions';
import { LeetifyKeys } from '../src/services/LeetifyKeys';
import { ReportStore } from '../src/services/ReportStore';
import { buttonInteraction, commandInteraction, TEST_BOT_ID, TEST_CHANNEL_ID, TEST_GUILD_ID, TEST_USER_ID, type InteractionEvent } from './support/discord';

const directory = mkdtempSync(join(tmpdir(), 'linky-usage-actions-'));
after(() => rmSync(directory, { recursive: true, force: true }));

const LABEL_PATTERN = /^(slash|message|button|select|modal)\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SNOWFLAKE = '1491242185331576884';
const UUID_V4 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VIDEO_ID = 'dQw4w9WgXcQ';

const basePredicates = {
  isChatInputCommand: () => false,
  isMessageContextMenuCommand: () => false,
  isModalSubmit: () => false,
  isButton: () => false,
  isStringSelectMenu: () => false,
  isChannelSelectMenu: () => false,
  isRoleSelectMenu: () => false,
  isAutocomplete: () => false,
  isUserContextMenuCommand: () => false,
  isUserSelectMenu: () => false,
  isMentionableSelectMenu: () => false,
};

const fake = (overrides: Record<string, unknown>): Interaction =>
  ({ ...basePredicates, ...overrides }) as unknown as Interaction;

const slash = (commandName: string) => fake({ isChatInputCommand: () => true, commandName });
const messageCommand = (commandName: string) => fake({ isMessageContextMenuCommand: () => true, commandName });
const button = (customId: string) => fake({ isButton: () => true, customId });
const stringSelect = (customId: string) => fake({ isStringSelectMenu: () => true, customId });
const channelSelect = (customId: string) => fake({ isChannelSelectMenu: () => true, customId });
const roleSelect = (customId: string) => fake({ isRoleSelectMenu: () => true, customId });
const modal = (customId: string) => fake({ isModalSubmit: () => true, customId });

test('USAGE_ACTIONS is a frozen, unique allowlist of prefixed lowercase kebab-case labels', () => {
  assert.equal(Object.isFrozen(USAGE_ACTIONS), true);
  assert.ok(USAGE_ACTIONS.length > 0);
  const unique = new Set<string>(USAGE_ACTIONS);
  assert.equal(unique.size, USAGE_ACTIONS.length);
  for (const label of USAGE_ACTIONS) {
    assert.match(label, LABEL_PATTERN, `Unexpected label format: ${label}`);
  }
});

test('every USAGE_ACTIONS label is reachable and every recognized interaction maps to its expected label', () => {
  const cases: readonly [Interaction, UsageAction][] = [
    [slash('help'), 'slash.help'],
    [slash('personal'), 'slash.personal'],
    [slash('wrapped'), 'slash.wrapped'],
    [slash('setup'), 'slash.setup'],
    [slash('settings'), 'slash.settings'],
    [slash('autofix'), 'slash.autofix'],
    [slash('diagnose'), 'slash.diagnose'],
    [slash('fix'), 'slash.fix'],
    [slash('prompt'), 'slash.prompt'],
    [slash('leetify'), 'slash.leetify'],
    [slash('report'), 'slash.report'],
    [messageCommand('Fix with Linky'), 'message.fix'],
    [messageCommand('Report to Linky'), 'message.report'],
    [button('linky:copy-link'), 'button.copy-link'],
    [button(`linky:details:${UUID_V4}`), 'button.delivery-details'],
    [button(`linky:album:${UUID_V4}`), 'button.erome-album-next'],
    [button('linky:leetify:remove'), 'button.leetify-remove'],
    [button(`prompt-status:${SNOWFLAKE}`), 'button.prompt-status'],
    [button('linky:remove'), 'button.remove'],
    [button('linky:remove-manual'), 'button.remove-manual'],
    [button('linky:replies:x:20:NASA'), 'button.reply-threads'],
    [button('linky:replies:bsky:did:plc:abcdefghijklmnopqrstuvwx/3k2abc'), 'button.reply-threads'],
    [button('linky:replies:bsky:did:web:example.com/3k2abc'), 'button.reply-threads'],
    [button('linky:replies:linkedin:7500720890129756160'), 'button.reply-threads'],
    [button(`linky:yt:replies:${VIDEO_ID}`), 'button.reply-threads'],
    [button(`linky:report:broken:${SNOWFLAKE}`), 'button.report-broken'],
    [button(`linky:report:more:${SNOWFLAKE}`), 'button.report-details'],
    [button(`linky:report:looks-wrong:${SNOWFLAKE}`), 'button.report-looks-wrong'],
    [button('linky:retry'), 'button.retry'],
    [button('linky:setup:all-channels'), 'button.setup-all-channels'],
    [button('linky:setup:disable'), 'button.setup-disable'],
    [button('linky:setup:enable'), 'button.setup-enable'],
    [button('linky:setup:test'), 'button.setup-test'],
    [button(`linky:yt:comment:${VIDEO_ID}`), 'button.youtube-comment'],
    [button('linky:dm-video:counts'), 'button.youtube-direct'],
    [button('linky:dm-video:full'), 'button.youtube-direct'],
    [button(`linky:yt:stats:${VIDEO_ID}`), 'button.youtube-stats'],
    [channelSelect('linky:setup:channels'), 'select.setup-channels'],
    [stringSelect('linky:setup:mode'), 'select.setup-mode'],
    [stringSelect('linky:setup:platforms'), 'select.setup-platforms'],
    [roleSelect('linky:setup:roles'), 'select.setup-roles'],
    [modal(`linky:report:form:${SNOWFLAKE}`), 'modal.report'],
  ];

  const covered = new Set<UsageAction>();
  for (const [interaction, expected] of cases) {
    const actual = usageAction(interaction);
    assert.equal(actual, expected);
    assert.ok(USAGE_ACTIONS.includes(actual));
    covered.add(actual);
  }
  assert.deepEqual([...covered].sort(), [...USAGE_ACTIONS].sort());
});

test('matches real registered commands, setup controls, preview builders, report forms and album sessions', async () => {
  // Every registered application command in register.ts must be classified.
  for (const command of commandDefinitions) {
    const interaction = command.type === ApplicationCommandType.Message
      ? messageCommand(command.name)
      : slash(command.name);
    const label = usageAction(interaction);
    assert.ok(label, `Missing usage action for registered command ${command.name}`);
  }

  // Setup panel constants match their exact component types.
  assert.equal(usageAction(stringSelect(SETUP_ACTIONS.mode)), 'select.setup-mode');
  assert.equal(usageAction(stringSelect(SETUP_ACTIONS.platforms)), 'select.setup-platforms');
  assert.equal(usageAction(channelSelect(SETUP_ACTIONS.channels)), 'select.setup-channels');
  assert.equal(usageAction(roleSelect(SETUP_ACTIONS.roles)), 'select.setup-roles');
  assert.equal(usageAction(button(SETUP_ACTIONS.enable)), 'button.setup-enable');
  assert.equal(usageAction(button(SETUP_ACTIONS.disable)), 'button.setup-disable');
  assert.equal(usageAction(button(SETUP_ACTIONS.allChannels)), 'button.setup-all-channels');
  assert.equal(usageAction(button(SETUP_ACTIONS.test)), 'button.setup-test');

  // Preview controls from real builders: active controls match; disabled Shared-by credit is ignored.
  const copyId = (copyLinkButton().toJSON() as { custom_id?: string }).custom_id!;
  assert.equal(usageAction(button(copyId)), 'button.copy-link');

  const repostJson = repostControls('https://x.com/jack/status/20', {
    retry: true, remove: true, sharer: { id: TEST_USER_ID, name: 'Sharer' },
  }).flatMap(row => row.toJSON().components);
  const activeRepost = repostJson.flatMap(item => 'custom_id' in item && !item.disabled ? [usageAction(button(item.custom_id))] : []);
  assert.deepEqual(activeRepost, ['button.copy-link', 'button.retry', 'button.remove']);
  const disabledSharer = repostJson.find(item => 'custom_id' in item && item.disabled);
  assert.ok(disabledSharer && 'custom_id' in disabledSharer);
  assert.equal(usageAction(button(disabledSharer.custom_id)), undefined);

  const manualJson = manualButtons([{ source: 'https://x.com/jack/status/20' }]).rows().flatMap(row => row.toJSON().components);
  const manualLabels = manualJson.flatMap(item => 'custom_id' in item ? [usageAction(button(item.custom_id))] : []);
  assert.deepEqual(manualLabels, ['button.copy-link', 'button.remove-manual']);

  for (const comments of [false, true]) {
    const id = (directVideoButton(comments).toJSON() as { custom_id?: string }).custom_id!;
    assert.equal(usageAction(button(id)), 'button.youtube-direct');
  }

  const ytControls = controlsForYouTube([{
    url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    fields: [
      { name: 'Views', value: '1,234' },
      { name: 'Top comment', value: 'Synthetic comment' },
    ],
  }]);
  assert.ok(ytControls);
  assert.deepEqual(
    ytControls.controls[0].components.map(item => usageAction(button(item.custom_id))),
    ['button.youtube-stats', 'button.youtube-comment'],
  );

  // Report flow buttons and modal from ReportForms using a real snowflake interaction ID.
  const store = new ReportStore(join(directory, 'reports'));
  const forms = new ReportForms(store);
  const events: InteractionEvent[] = [];
  const modals: { custom_id: string }[] = [];
  await forms.show(commandInteraction(events, {
    id: SNOWFLAKE, client: { user: { id: TEST_BOT_ID } }, isMessageContextMenuCommand: () => true,
    targetMessage: { id: '1491242185331576885', type: 0, author: { id: TEST_BOT_ID }, content: '', attachments: new Map() },
  }) as unknown as ChatInputCommandInteraction & MessageContextMenuCommandInteraction);
  const choiceIds: string[] = JSON.parse(JSON.stringify(events.at(-1)!.payload.components))
    .flatMap((row: { components: { custom_id: string }[] }) => row.components.map(item => item.custom_id));
  assert.deepEqual(choiceIds.map(id => usageAction(button(id))), ['button.report-broken', 'button.report-looks-wrong']);

  await forms.press(buttonInteraction(events, {
    customId: choiceIds[0],
    editReply: async (payload: unknown) => { events.push({ name: 'edit', payload }); },
    update: async (payload: unknown) => { events.push({ name: 'update', payload }); },
  }) as unknown as ButtonInteraction);
  const moreIds: string[] = JSON.parse(JSON.stringify(events.at(-1)!.payload.components))
    .flatMap((row: { components: { custom_id: string }[] }) => row.components.map(item => item.custom_id));
  assert.deepEqual(moreIds.map(id => usageAction(button(id))), ['button.report-details']);

  await forms.press(buttonInteraction(events, {
    customId: moreIds[0],
    showModal: async (built: { toJSON(): { custom_id: string } }) => { modals.push(built.toJSON()); },
  }) as unknown as ButtonInteraction);
  assert.equal(usageAction(modal(modals[0].custom_id)), 'modal.report');

  // Erome album control generated by EromeAlbumSessions.register.
  const albums = new EromeAlbumSessions({
    prepare: async () => null, bind: async () => true, unbind: async () => {},
    cancelReservation: async () => {}, allowed: async () => true,
  });
  const albumRow = albums.register({
    requesterId: TEST_USER_ID, channelId: TEST_CHANNEL_ID, guildId: TEST_GUILD_ID,
    messageId: '1491242185331576886', source: 'https://www.erome.com/a/Example1', mode: 'manual',
    media: {
      id: '1'.repeat(32), url: 'https://media.example.test/item.mp4', sha256: 'a'.repeat(64),
      kind: 'video', videoCount: 2, size: 1024,
      metadata: { width: 1280, height: 720, duration: 12, fps: 30 },
      itemIndex: 0, itemCount: 2,
      itemFingerprint: 'a'.repeat(64),
      itemFingerprints: ['a'.repeat(64), 'b'.repeat(64)],
    },
  });
  assert.ok(albumRow && 'custom_id' in albumRow.components[0]);
  assert.equal(usageAction(button(albumRow.components[0].custom_id)), 'button.erome-album-next');
  albums.close();

  // Leetify panel Remove key button generated by executeLeetify.
  const leetifyEvents: InteractionEvent[] = [];
  const leetifyKeys = { get: () => 'synthetic-key' } as unknown as LeetifyKeys;
  await executeLeetify(commandInteraction(leetifyEvents, {
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.ManageGuild),
  }) as unknown as ChatInputCommandInteraction, leetifyKeys, () => false);
  const leetifyIds: string[] = JSON.parse(JSON.stringify(leetifyEvents.at(-1)!.payload.components))
    .flatMap((row: { components: { custom_id?: string }[] }) => row.components.flatMap(item => item.custom_id ? [item.custom_id] : []));
  assert.deepEqual(leetifyIds.map(id => usageAction(button(id))), ['button.leetify-remove']);

  // Prompt status button generated by executePrompt.
  const promptEvents: InteractionEvent[] = [];
  await executePrompt(commandInteraction(promptEvents, {
    id: SNOWFLAKE,
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    options: { getString: () => null },
  }) as unknown as ChatInputCommandInteraction, {
    available: () => true,
    submit: async () => { throw new Error('unexpected submit'); },
    status: async () => ({ id: SNOWFLAKE, state: 'queued', message: 'Synthetic job' }),
  });
  const promptIds: string[] = JSON.parse(JSON.stringify(promptEvents.at(-1)!.payload.components))
    .flatMap((row: { components: { custom_id?: string }[] }) => row.components.flatMap(item => item.custom_id ? [item.custom_id] : []));
  assert.deepEqual(promptIds.map(id => usageAction(button(id))), ['button.prompt-status']);
});

test('UsageActions has no runtime imports so reporting CLIs stay independent of bot runtime', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'services', 'UsageActions.ts'), 'utf8');
  const imports = source.match(/^\s*import\b.+$/gm) ?? [];
  assert.ok(imports.length > 0);
  for (const line of imports) {
    assert.match(line, /^\s*import\s+type\b/, `Expected type-only import in UsageActions.ts: ${line}`);
  }
  assert.doesNotMatch(source, /\brequire\s*\(/);
});

test('ignores unknown, disabled, retired, autocomplete, cross-type and malformed interactions', () => {
  const ignored: readonly [string, Interaction][] = [
    ['unknown slash command', slash('unknown')],
    ['uppercase slash command', slash('FIX')],
    ['slash command prototype key', slash('constructor')],
    ['slash command __proto__', slash('__proto__')],
    ['slash command toString', slash('toString')],
    ['unknown message command', messageCommand('Unknown action')],
    ['slash name as message command', messageCommand('fix')],
    ['message command as slash command', slash('Fix with Linky')],
    ['autocomplete on supported command', fake({ isAutocomplete: () => true, commandName: 'fix' })],
    ['user context menu', fake({ isUserContextMenuCommand: () => true, commandName: 'Fix with Linky' })],
    ['user select menu with setup id', fake({ isUserSelectMenu: () => true, customId: 'linky:setup:roles' })],
    ['mentionable select menu with setup id', fake({ isMentionableSelectMenu: () => true, customId: 'linky:setup:roles' })],
    ['disabled sharer button', button(`linky:shared-by:${TEST_USER_ID}`)],
    ['retired leetify add button', button('linky:leetify:add')],
    ['retired leetify form modal', modal('linky:leetify:form')],
    ['leetify remove submitted as modal', modal('linky:leetify:remove')],
    ['report modal customId on button', button(`linky:report:form:${SNOWFLAKE}`)],
    ['report button customId on modal', modal(`linky:report:broken:${SNOWFLAKE}`)],
    ['setup string select customId on button', button('linky:setup:platforms')],
    ['setup button customId on string select', stringSelect('linky:setup:enable')],
    ['setup channels on string select', stringSelect('linky:setup:channels')],
    ['setup roles on channel select', channelSelect('linky:setup:roles')],
    ['setup mode on role select', roleSelect('linky:setup:mode')],
    ['unknown button', button('linky:unknown')],
    ...['enable', 'stop', 'confirm', 'cancel'].map(action =>
      [`private Wrapped ${action}`, button(`linky:wrapped:${action}:aaaaaaaaaaaaaaaaaaaaaa`)] as [string, Interaction]),
    ['unknown modal', modal('linky:modal:other')],
    ['empty button customId', button('')],
    ['whitespace padded button', button('linky:retry ')],
    ['prefix spoofed button', button('prefix:linky:retry')],
    ['suffix spoofed button', button('linky:retry:extra')],
    ['malformed youtube stats short id', button('linky:yt:stats:short')],
    ['malformed youtube stats 12-char id', button('linky:yt:stats:123456789012')],
    ['malformed youtube stats bad char', button('linky:yt:stats:dQw4w9WgXc!')],
    ['malformed youtube unknown action', button(`linky:yt:other:${VIDEO_ID}`)],
    ['malformed dm-video preview', button('linky:dm-video:preview')],
    ['malformed dm-video empty', button('linky:dm-video:')],
    ['malformed dm-video extra', button('linky:dm-video:full:extra')],
    ['malformed report button empty id', button('linky:report:broken:')],
    ['malformed report button short id', button('linky:report:broken:1')],
    ['malformed report button leading zero snowflake', button('linky:report:broken:012345678901234567')],
    ['malformed report button 21-digit snowflake', button('linky:report:broken:123456789012345678901')],
    ['malformed report button extra segment', button(`linky:report:broken:${SNOWFLAKE}:extra`)],
    ['malformed report button unknown action', button(`linky:report:other:${SNOWFLAKE}`)],
    ['malformed report modal non-snowflake', modal('linky:report:form:not-a-snowflake')],
    ['malformed report modal extra segment', modal(`linky:report:form:${SNOWFLAKE}:extra`)],
    ['malformed prompt status empty', button('prompt-status:')],
    ['malformed prompt status leading zero', button('prompt-status:012345678901234567')],
    ['malformed prompt status non-digits', button('prompt-status:149124218533157688a')],
    ['malformed album empty', button('linky:album:')],
    ['malformed album non-uuid', button('linky:album:test')],
    ['malformed album uuid v1', button('linky:album:aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa')],
    ['malformed album uppercase uuid', button(`linky:album:${UUID_V4.toUpperCase()}`)],
    ['malformed details empty', button('linky:details:')],
    ['malformed details old string', button('linky:details:old')],
    ['malformed details uuid v1', button('linky:details:aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa')],
    ['malformed legacy replies empty', button('linky:replies:')],
    ['malformed legacy replies arbitrary', button('linky:replies:forged')],
    ['malformed legacy x replies non-numeric', button('linky:replies:x:abc:NASA')],
    ['malformed legacy x replies bad handle', button('linky:replies:x:20:bad-handle!')],
    ['malformed legacy bsky replies short did', button('linky:replies:bsky:did:plc:short/3k2abc')],
    ['malformed legacy bsky replies dotdot rkey', button('linky:replies:bsky:did:plc:abcdefghijklmnopqrstuvwx/..')],
    ['malformed legacy bsky replies handle instead of did', button('linky:replies:bsky:alice.bsky.social/3k2abc')],
    ['malformed legacy linkedin replies short id', button('linky:replies:linkedin:7')],
    ['malformed legacy yt replies short id', button('linky:yt:replies:short')],
    ['oversized customId', button(`linky:replies:bsky:did:plc:abcdefghijklmnopqrstuvwx/${'a'.repeat(80)}`)],
    ['button prototype key', button('__proto__')],
    ['select prototype key', stringSelect('toString')],
  ];

  for (const [name, interaction] of ignored) {
    assert.equal(usageAction(interaction), undefined, `Expected undefined for ${name}`);
  }
});

test('handles partial interaction mocks safely without throwing', () => {
  assert.equal(usageAction({ isChatInputCommand: () => true, commandName: 'help' } as unknown as Interaction), 'slash.help');
  assert.equal(usageAction({ isButton: () => true, customId: 'linky:retry' } as unknown as Interaction), 'button.retry');
  assert.equal(usageAction({ isModalSubmit: () => true, customId: `linky:report:form:${SNOWFLAKE}` } as unknown as Interaction), 'modal.report');
  assert.equal(usageAction({ isStringSelectMenu: () => true, customId: 'linky:setup:mode' } as unknown as Interaction), 'select.setup-mode');
  assert.equal(usageAction({ isChatInputCommand: () => true, commandName: 'diagnose', customId: 'linky:setup:enable' } as unknown as Interaction), 'slash.diagnose');
  assert.equal(usageAction({} as unknown as Interaction), undefined);
  assert.equal(usageAction({ isButton: () => true } as unknown as Interaction), undefined);
  assert.equal(usageAction({ isButton: () => true, customId: 123 } as unknown as Interaction), undefined);
  assert.equal(usageAction({ isChatInputCommand: () => true, commandName: null } as unknown as Interaction), undefined);
  assert.equal(usageAction(null as unknown as Interaction), undefined);
  assert.equal(usageAction(undefined as unknown as Interaction), undefined);
});

test('never reads message content, options, submitted values, user or attachment data', () => {
  const forbidden = () => {
    const props = [
      'id', 'user', 'member', 'guild', 'guildId', 'channel', 'channelId',
      'options', 'fields', 'values', 'message', 'targetMessage', 'content', 'attachments',
    ];
    const target: Record<string, unknown> = {};
    for (const prop of props) {
      Object.defineProperty(target, prop, {
        enumerable: true,
        get() { assert.fail(`usageAction must not read interaction.${prop}`); },
      });
    }
    return target;
  };

  const withForbidden = (overrides: Record<string, unknown>): Interaction => {
    const base = { ...basePredicates, ...overrides };
    return Object.defineProperties(base, Object.getOwnPropertyDescriptors(forbidden())) as unknown as Interaction;
  };

  assert.equal(usageAction(withForbidden({ isChatInputCommand: () => true, commandName: 'fix' })), 'slash.fix');
  assert.equal(usageAction(withForbidden({ isMessageContextMenuCommand: () => true, commandName: 'Fix with Linky' })), 'message.fix');
  assert.equal(usageAction(withForbidden({ isButton: () => true, customId: `linky:yt:stats:${VIDEO_ID}` })), 'button.youtube-stats');
  assert.equal(usageAction(withForbidden({ isStringSelectMenu: () => true, customId: 'linky:setup:platforms' })), 'select.setup-platforms');
  assert.equal(usageAction(withForbidden({ isModalSubmit: () => true, customId: `linky:report:form:${SNOWFLAKE}` })), 'modal.report');
});

test('preserves method this-binding like real discord.js Interaction instances', () => {
  class SyntheticInteraction {
    constructor(private readonly kind: 'slash' | 'button', readonly commandName?: string, readonly customId?: string) {}
    isChatInputCommand() { return this.kind === 'slash'; }
    isButton() { return this.kind === 'button'; }
  }
  assert.equal(usageAction(new SyntheticInteraction('slash', 'settings') as unknown as Interaction), 'slash.settings');
  assert.equal(usageAction(new SyntheticInteraction('button', undefined, 'linky:copy-link') as unknown as Interaction), 'button.copy-link');
});
