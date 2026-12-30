import { ApplicationIntegrationType, InteractionContextType, MessageFlags, SlashCommandBuilder,
  type ChatInputCommandInteraction } from 'discord.js';
import type { Config } from '../config';
import { DIRECT_PLATFORMS, type DirectPreferences } from '../services/DirectPreferences';
import type { ServerPreferences } from '../services/ServerSettings';
import { effectivePreferences, PLATFORM_NAMES } from './settings';

export const data = new SlashCommandBuilder()
  .setName('personal')
  .setDescription('Privately view or change your previews in DMs and group DMs.')
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.BotDM, InteractionContextType.PrivateChannel)
  .addBooleanOption(option => option.setName('replies').setDescription('Show the top comment on supported posts when available.'))
  .addBooleanOption(option => option.setName('translate_tweets').setDescription('Translate non-English X posts into English when available.'))
  .addStringOption(option => option.setName('youtube_display').setDescription('Choose private details for a single YouTube video.')
    .addChoices({ name: 'Preview only', value: 'preview' }, { name: 'Counts only', value: 'counts' },
      { name: 'Counts and top comment', value: 'counts-and-comment' }))
  .addBooleanOption(option => option.setName('reset').setDescription('Use true by itself to delete your saved DM choices and restore defaults.'));

for (const platform of DIRECT_PLATFORMS) {
  data.addBooleanOption(option => option.setName(platform).setDescription(`Preview ${PLATFORM_NAMES[platform]} links in DMs and group DMs.`));
}

/** /help and /personal show the same operator limits and effective choices. */
export function directSummary(config: Config, saved: ServerPreferences): string[] {
  const effective = effectivePreferences(config, saved, null);
  const names = DIRECT_PLATFORMS.filter(platform => effective.platforms.includes(platform)).map(platform => PLATFORM_NAMES[platform]);
  const translation = effective.translateTweets ? 'On when available' : !config.translateTweets ? 'Off (disabled by the bot operator)' :
    !effective.platforms.includes('x') ? 'Off (X is disabled)' : 'Off';
  const video = effective.youtubeDisplay === 'preview' ? 'Preview only' :
    effective.youtubeDisplay === 'counts' ? 'Counts only' : 'Counts and top comment';
  let details = `${video}. Extra details for a single video are private.`;
  if (!effective.platforms.includes('youtube')) details = `Off (your preference is “${video}”).`;
  else if (effective.youtubeDisplay === 'preview') details = 'Preview only.';
  else if (!config.youtubeApiKey) details = `Preview only. Video details are unavailable (your preference is “${video}”).`;
  else if (effective.youtubeDisplay === 'counts-and-comment' && !effective.replies) {
    details = 'Only counts are shown privately while top comments are off. Your preference is “Counts and top comment”.';
  }
  return [
    names.length ? `Supported platforms: ${names.join(', ')}.` : 'All platforms are currently disabled.',
    `Top comment: ${effective.replies ? 'On for single supported posts when available' : 'Off'}.`,
    `English tweet translation: ${translation}.`,
    `YouTube display: ${details}`,
  ];
}

export async function execute(interaction: ChatInputCommandInteraction, config: Config, directPreferences: DirectPreferences): Promise<void> {
  const allowedMentions = { parse: [] };
  if (interaction.guildId !== null || (interaction.context != null && interaction.context !== InteractionContextType.BotDM &&
      interaction.context !== InteractionContextType.PrivateChannel)) {
    await interaction.reply({ content: 'Use /personal in a DM or group DM.', flags: MessageFlags.Ephemeral, allowedMentions });
    return;
  }
  const patch: ServerPreferences = {};
  const reset = interaction.options.getBoolean('reset') === true;
  const replies = interaction.options.getBoolean('replies');
  const translation = interaction.options.getBoolean('translate_tweets');
  const display = interaction.options.getString('youtube_display');
  if (replies != null) patch.replies = replies;
  if (translation != null) patch.translateTweets = translation;
  if (display != null) patch.youtubeDisplay = display as ServerPreferences['youtubeDisplay'];
  for (const platform of DIRECT_PLATFORMS) {
    const enabled = interaction.options.getBoolean(platform);
    if (enabled != null) (patch.platforms ??= {})[platform] = enabled;
  }
  const changed = Object.keys(patch).length > 0;
  if (reset && changed) {
    await interaction.reply({ content: 'Use /personal reset:true by itself. No choices changed.', flags: MessageFlags.Ephemeral, allowedMentions });
    return;
  }
  const userId = interaction.user.id;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (reset) await directPreferences.reset(userId);
    else if (changed) await directPreferences.update(userId, patch);
  } catch (error) {
    await interaction.editReply({ content: 'Could not save your DM preferences. Your previous choices are unchanged.', allowedMentions });
    throw error;
  }
  const saved = directPreferences.get(userId);
  const off = DIRECT_PLATFORMS.filter(platform => saved.platforms?.[platform] === false);
  const unavailable = DIRECT_PLATFORMS.filter(platform => !config.rewritePlatforms.includes(platform));
  await interaction.editReply({ content: [
    reset ? 'Your DM preferences were reset.' : changed ? 'Your DM preferences were saved.' : 'Your DM preferences',
    ...directSummary(config, saved),
    ...(off.length ? [`Disabled by you: ${off.map(platform => PLATFORM_NAMES[platform]).join(', ')}.`] : []),
    ...(unavailable.length ? [`Disabled by the bot operator: ${unavailable.map(platform => PLATFORM_NAMES[platform]).join(', ')}.`] : []),
    'These choices apply only to your /fix and Apps → Fix with Linky requests in DMs and group DMs. Linky does not monitor DMs.',
    'Use /personal replies:false to hide top comments or /personal youtube_display:preview to skip video details.',
    'For DM preferences, Linky saves only your account ID and choices that differ from the defaults. Use /personal reset:true to delete that record.',
  ].join('\n'), allowedMentions });
}
