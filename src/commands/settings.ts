import { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, InteractionContextType, ApplicationIntegrationType, type ChatInputCommandInteraction } from 'discord.js';
import type { Config } from '../config';
import type { ServerPreferences, ServerSettings } from '../services/ServerSettings';
import { REWRITE_PLATFORMS } from '../services/LinkConfiguration';
import { describeScope, evaluateScope } from '../services/ServerScope';
import { EROME_UNAVAILABLE, isEromeAvailable } from '../services/EromeAvailability';

export const PLATFORM_NAMES = { x: 'X', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube',
  bluesky: 'Bluesky', reddit: 'Reddit', twitch: 'Twitch clips', facebook: 'Facebook', articles: 'Articles', erome: 'Erome', pixiv: 'Pixiv', qbdimes: 'QB Dimes' };

export function effectivePreferences(config: Config, preferences: ServerPreferences, guildId?: string | null) {
  const platforms = config.rewritePlatforms.filter(platform => preferences.platforms?.[platform] !== false &&
    (platform !== 'erome' || isEromeAvailable(config, guildId)));
  return {
    replies: preferences.replies === true,
    mode: preferences.mode ?? 'replace',
    replySuppressEmbeds: preferences.mode === 'reply' && preferences.replySuppressEmbeds === true,
    platforms,
    translateTweets: config.translateTweets && preferences.translateTweets !== false && platforms.includes('x'),
    youtubeDisplay: preferences.youtubeDisplay ?? 'counts-and-comment',
    eromeChannels: preferences.eromeChannels ?? 'age-restricted',
  };
}

export const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('View or change this server’s link preferences without enabling it.')
  .setContexts(InteractionContextType.Guild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addStringOption(option => option.setName('mode').setDescription('Replace the original message or keep it and reply.')
    .addChoices({ name: 'Replace', value: 'replace' }, { name: 'Reply', value: 'reply' }))
  .addBooleanOption(option => option.setName('reply_suppress_embeds').setDescription('Hide the native preview after a confirmed single-link Reply; stays hidden after Remove.'))
  .addBooleanOption(option => option.setName('instagram').setDescription('Fix Instagram links in this server.'))
  .addBooleanOption(option => option.setName('tiktok').setDescription('Fix TikTok links in this server.'))
  .addBooleanOption(option => option.setName('x').setDescription('Fix X links in this server.'))
  .addBooleanOption(option => option.setName('youtube').setDescription('Fix YouTube links when available from the bot operator.'))
  .addBooleanOption(option => option.setName('bluesky').setDescription('Fix Bluesky post previews in this server.'))
  .addBooleanOption(option => option.setName('reddit').setDescription('Fix Reddit post previews in this server.'))
  .addBooleanOption(option => option.setName('twitch').setDescription('Fix Twitch clip previews in this server.'))
  .addBooleanOption(option => option.setName('facebook').setDescription('Fix Facebook Reel and video previews in this server.'))
  .addBooleanOption(option => option.setName('articles').setDescription('Preview public articles, PDFs and supported publisher link cards in this server.'))
  .addBooleanOption(option => option.setName('pixiv').setDescription('Pilot public all-ages static Pixiv galleries; always keep the source.'))
  .addBooleanOption(option => option.setName('qbdimes').setDescription('Show shared QB Dimes results as one card in this server.'))
  .addBooleanOption(option => option.setName('erome').setDescription('Preview Erome albums when available from the bot operator.'))
  .addStringOption(option => option.setName('erome_channels').setDescription('Choose where this server permits Erome previews.')
    .addChoices({ name: 'Age-restricted channels', value: 'age-restricted' }, { name: 'All enabled channels', value: 'all' }))
  .addBooleanOption(option => option.setName('replies').setDescription('Show the top comment under X, Bluesky, LinkedIn and YouTube posts (off by default).'))
  .addBooleanOption(option => option.setName('translate_tweets').setDescription('Translate non-English tweets when enabled by the bot operator.'))
  .addStringOption(option => option.setName('youtube_display').setDescription('Choose the extra details shown with YouTube previews.')
    .addChoices({ name: 'Preview only', value: 'preview' }, { name: 'Counts only', value: 'counts' },
      { name: 'Counts and top comment', value: 'counts-and-comment' }));

export async function execute(interaction: ChatInputCommandInteraction, config: Config, servers: ServerSettings): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: 'Use /settings in a server where you have Manage Server permission.',
      flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
    });
    return;
  }
  const patch: ServerPreferences = {};
  const eromeAvailable = isEromeAvailable(config, interaction.guildId);
  const mode = interaction.options.getString('mode');
  if (mode !== null) patch.mode = mode as ServerPreferences['mode'];
  for (const platform of REWRITE_PLATFORMS) {
    const enabled = interaction.options.getBoolean(platform);
    if (enabled !== null && (platform !== 'erome' || eromeAvailable || enabled === false)) (patch.platforms ??= {})[platform] = enabled;
  }
  const suppressEmbeds = interaction.options.getBoolean('reply_suppress_embeds');
  if (suppressEmbeds != null) patch.replySuppressEmbeds = suppressEmbeds;
  const replies = interaction.options.getBoolean('replies');
  if (replies != null) patch.replies = replies;
  const translateTweets = interaction.options.getBoolean('translate_tweets');
  if (translateTweets !== null) patch.translateTweets = translateTweets;
  const youtubeDisplay = interaction.options.getString('youtube_display');
  if (youtubeDisplay !== null) patch.youtubeDisplay = youtubeDisplay as ServerPreferences['youtubeDisplay'];
  const eromeChannels = interaction.options.getString('erome_channels');
  if (eromeChannels !== null && eromeAvailable) patch.eromeChannels = eromeChannels as ServerPreferences['eromeChannels'];
  const changed = Object.keys(patch).length > 0;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (changed) {
    try {
      await servers.update(interaction.guildId, patch);
    } catch (err) {
      await interaction.editReply({
        content: 'Could not save these preferences. Linky’s previous configuration is unchanged. Try again or contact the bot operator.',
        allowedMentions: { parse: [] },
      });
      throw err;
    }
  }
  const preferences = servers.getPreferences(interaction.guildId);
  const effective = effectivePreferences(config, preferences, interaction.guildId);
  const scope = describeScope(evaluateScope({ guildId: interaction.guildId, channelId: interaction.channelId,
    threadParentId: interaction.channel?.isThread() ? interaction.channel.parentId : undefined,
    serverEnabled: servers.get(interaction.guildId), preferences,
    operatorChannelIds: config.channelIds, operatorServerIds: config.serverIds }));
  await interaction.editReply({
    content: [
      changed ? 'Server preferences saved. Enablement and channel scope are unchanged.' : 'Current server preferences:',
      scope,
      `Mode: ${effective.mode === 'reply' ? 'Reply (keep the original message).' : 'Replace (remove the original only after a replacement is sent).'}`,
      `Hide native previews in Reply: ${effective.replySuppressEmbeds ? 'On (needs Manage Messages)' : preferences.replySuppressEmbeds ? 'Off (saved on; requires Reply mode)' : 'Off'}. Stays hidden after Remove. No Linky undo; repost with this off for a new preview.`,
      ...REWRITE_PLATFORMS.map(platform => `${PLATFORM_NAMES[platform]}: ${effective.platforms.includes(platform) ? 'On' :
        !config.rewritePlatforms.includes(platform) || platform === 'erome' && !eromeAvailable ? 'Off (disabled by the bot operator)' : 'Off'}.`),
      eromeAvailable ? `Erome channels: ${effective.eromeChannels === 'all' ? 'All enabled channels (chosen by a server admin).' : 'Age-restricted channels only.'}` : EROME_UNAVAILABLE,
      `English tweet translation: ${effective.translateTweets ? 'On when translation is available' :
        !config.translateTweets ? 'Off (disabled by the bot operator)' :
          !effective.platforms.includes('x') ? 'Off (X link fixing is disabled)' : 'Off'}.`,
      `Top comment: ${effective.replies ? 'On (single X, Bluesky, LinkedIn and YouTube posts)' : 'Off'}.`,
      `Role exclusions: ${preferences.excludedRoleIds?.length ?? 0} configured. Use /setup to select or clear excluded roles.`,
      config.rewritePlatforms.includes('pixiv')
        ? 'Instagram posts show their author and media without the caption. Pixiv static all-ages galleries always keep the source.'
        : 'Instagram posts show their author and media without the caption.',
      `YouTube display: ${effective.youtubeDisplay === 'preview' ? 'Preview only' :
        effective.youtubeDisplay === 'counts' ? 'Counts only' : 'Counts and top comment'}${effective.platforms.includes('youtube') ? '.' : ' (YouTube is currently off).'}`,
      ...(effective.platforms.includes('youtube') && !config.youtubeApiKey ? ['Video counts/comments are unavailable; community posts need no API key.'] : []),
      'Use /setup to choose channels or change server enablement. Preview availability depends on the source and preview provider.',
    ].join('\n'),
    allowedMentions: { parse: [] },
  });
}
