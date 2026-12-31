import type { Interaction } from 'discord.js';

/** Fixed anonymous feature labels for host-only daily usage counts. */
export const USAGE_ACTIONS = Object.freeze([
  'slash.help',
  'slash.personal',
  'slash.wrapped',
  'slash.setup',
  'slash.settings',
  'slash.autofix',
  'slash.diagnose',
  'slash.fix',
  'slash.prompt',
  'slash.leetify',
  'slash.report',
  'message.fix',
  'message.report',
  'button.copy-link',
  'button.delivery-details',
  'button.erome-album-next',
  'button.leetify-remove',
  'button.prompt-status',
  'button.remove',
  'button.remove-manual',
  'button.reply-threads',
  'button.report-broken',
  'button.report-details',
  'button.report-looks-wrong',
  'button.retry',
  'button.setup-all-channels',
  'button.setup-disable',
  'button.setup-enable',
  'button.setup-test',
  'button.youtube-comment',
  'button.youtube-direct',
  'button.youtube-stats',
  'select.setup-channels',
  'select.setup-mode',
  'select.setup-platforms',
  'select.setup-roles',
  'modal.report',
] as const);

export type UsageAction = typeof USAGE_ACTIONS[number];

const MAX_CUSTOM_ID = 100;
const SNOWFLAKE = '[1-9]\\d{16,19}';
const UUID_V4 = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const YOUTUBE_ID = '[\\w-]{11}';

const REPORT_MODAL = new RegExp(`^linky:report:form:${SNOWFLAKE}$`);
const REPORT_BUTTON = new RegExp(`^linky:report:(broken|looks-wrong|more):${SNOWFLAKE}$`);
const PROMPT_STATUS = new RegExp(`^prompt-status:${SNOWFLAKE}$`);
const YOUTUBE_CONTROL = new RegExp(`^linky:yt:(stats|comment):${YOUTUBE_ID}$`);
const EROME_ALBUM = new RegExp(`^linky:album:${UUID_V4}$`);
const DELIVERY_DETAILS = new RegExp(`^linky:details:${UUID_V4}$`);
const LEGACY_X_REPLIES = /^linky:replies:x:\d{1,20}:[A-Za-z0-9_]{1,15}$/;
const LEGACY_LINKEDIN_REPLIES = /^linky:replies:linkedin:\d{15,22}$/;
const LEGACY_YT_REPLIES = new RegExp(`^linky:yt:replies:${YOUTUBE_ID}$`);
const LEGACY_BSKY_REPLIES =
  /^linky:replies:bsky:(?:did:plc:[a-z2-7]{24}|did:web:(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)\/([A-Za-z0-9._:~-]{1,80})$/;

const SLASH_ACTIONS = new Map<string, UsageAction>([
  ['help', 'slash.help'],
  ['personal', 'slash.personal'],
  ['wrapped', 'slash.wrapped'],
  ['setup', 'slash.setup'],
  ['settings', 'slash.settings'],
  ['autofix', 'slash.autofix'],
  ['diagnose', 'slash.diagnose'],
  ['fix', 'slash.fix'],
  ['prompt', 'slash.prompt'],
  ['leetify', 'slash.leetify'],
  ['report', 'slash.report'],
]);

const MESSAGE_ACTIONS = new Map<string, UsageAction>([
  ['Fix with Linky', 'message.fix'],
  ['Report to Linky', 'message.report'],
]);

const STATIC_BUTTONS = new Map<string, UsageAction>([
  ['linky:copy-link', 'button.copy-link'],
  ['linky:dm-video:counts', 'button.youtube-direct'],
  ['linky:dm-video:full', 'button.youtube-direct'],
  ['linky:leetify:remove', 'button.leetify-remove'],
  ['linky:remove', 'button.remove'],
  ['linky:remove-manual', 'button.remove-manual'],
  ['linky:retry', 'button.retry'],
  ['linky:setup:all-channels', 'button.setup-all-channels'],
  ['linky:setup:disable', 'button.setup-disable'],
  ['linky:setup:enable', 'button.setup-enable'],
  ['linky:setup:test', 'button.setup-test'],
]);

const REPORT_BUTTON_ACTIONS = new Map<string, UsageAction>([
  ['broken', 'button.report-broken'],
  ['looks-wrong', 'button.report-looks-wrong'],
  ['more', 'button.report-details'],
]);

const STRING_SELECTS = new Map<string, UsageAction>([
  ['linky:setup:mode', 'select.setup-mode'],
  ['linky:setup:platforms', 'select.setup-platforms'],
]);

const CHANNEL_SELECTS = new Map<string, UsageAction>([
  ['linky:setup:channels', 'select.setup-channels'],
]);

const ROLE_SELECTS = new Map<string, UsageAction>([
  ['linky:setup:roles', 'select.setup-roles'],
]);

type InteractionPredicate =
  | 'isChatInputCommand'
  | 'isMessageContextMenuCommand'
  | 'isModalSubmit'
  | 'isButton'
  | 'isStringSelectMenu'
  | 'isChannelSelectMenu'
  | 'isRoleSelectMenu';

function isKind(interaction: Interaction, predicate: InteractionPredicate): boolean {
  const check = (interaction as unknown as Partial<Record<InteractionPredicate, unknown>>)[predicate];
  return typeof check === 'function' && check.call(interaction) === true;
}

function readString(interaction: Interaction, key: 'commandName' | 'customId'): string | undefined {
  const value = (interaction as unknown as Partial<Record<'commandName' | 'customId', unknown>>)[key];
  return typeof value === 'string' ? value : undefined;
}

function validCustomId(interaction: Interaction): string | undefined {
  const customId = readString(interaction, 'customId');
  return customId && customId.length <= MAX_CUSTOM_ID ? customId : undefined;
}

function isLegacyReplyThreads(customId: string): boolean {
  if (LEGACY_X_REPLIES.test(customId) || LEGACY_LINKEDIN_REPLIES.test(customId) || LEGACY_YT_REPLIES.test(customId)) {
    return true;
  }
  const bsky = LEGACY_BSKY_REPLIES.exec(customId);
  return Boolean(bsky && bsky[1] !== '.' && bsky[1] !== '..');
}

function buttonAction(customId: string): UsageAction | undefined {
  const direct = STATIC_BUTTONS.get(customId);
  if (direct) return direct;
  const youtube = YOUTUBE_CONTROL.exec(customId);
  if (youtube) return youtube[1] === 'stats' ? 'button.youtube-stats' : 'button.youtube-comment';
  const report = REPORT_BUTTON.exec(customId);
  if (report) return REPORT_BUTTON_ACTIONS.get(report[1]);
  if (PROMPT_STATUS.test(customId)) return 'button.prompt-status';
  if (EROME_ALBUM.test(customId)) return 'button.erome-album-next';
  if (DELIVERY_DETAILS.test(customId)) return 'button.delivery-details';
  if (isLegacyReplyThreads(customId)) return 'button.reply-threads';
  return undefined;
}

/** Map a recognized Discord interaction request to its fixed anonymous usage label. */
export function usageAction(interaction: Interaction): UsageAction | undefined {
  if (!interaction || typeof interaction !== 'object') return undefined;
  if (isKind(interaction, 'isChatInputCommand')) {
    const name = readString(interaction, 'commandName');
    return name ? SLASH_ACTIONS.get(name) : undefined;
  }
  if (isKind(interaction, 'isMessageContextMenuCommand')) {
    const name = readString(interaction, 'commandName');
    return name ? MESSAGE_ACTIONS.get(name) : undefined;
  }
  if (isKind(interaction, 'isModalSubmit')) {
    const customId = validCustomId(interaction);
    return customId && REPORT_MODAL.test(customId) ? 'modal.report' : undefined;
  }
  if (isKind(interaction, 'isButton')) {
    const customId = validCustomId(interaction);
    return customId ? buttonAction(customId) : undefined;
  }
  if (isKind(interaction, 'isStringSelectMenu')) {
    const customId = validCustomId(interaction);
    return customId ? STRING_SELECTS.get(customId) : undefined;
  }
  if (isKind(interaction, 'isChannelSelectMenu')) {
    const customId = validCustomId(interaction);
    return customId ? CHANNEL_SELECTS.get(customId) : undefined;
  }
  if (isKind(interaction, 'isRoleSelectMenu')) {
    const customId = validCustomId(interaction);
    return customId ? ROLE_SELECTS.get(customId) : undefined;
  }
  return undefined;
}
