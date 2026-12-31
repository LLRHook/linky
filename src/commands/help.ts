import { SlashCommandBuilder, MessageFlags, ApplicationIntegrationType, InteractionContextType, type ChatInputCommandInteraction } from 'discord.js';
import type { Config } from '../config';
import type { ServerPreferences, ServerSettings } from '../services/ServerSettings';
import { DIRECT_DEFAULTS, type DirectPreferences } from '../services/DirectPreferences';
import { directSummary } from './personal';
import { effectivePreferences, PLATFORM_NAMES } from './settings';
import { evaluateScope } from '../services/ServerScope';
import { EROME_UNAVAILABLE, isEromeAvailable } from '../services/EromeAvailability';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show how link fixing and translation work.')
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);

const support = [
  'For bugs use Apps → Report to Linky or /report. For abuse, rule violations, copyright, or data correction or deletion, email the hosted operator privately at victor.n.ivanov@gmail.com.',
  '[Privacy](<https://linkybot.dev/privacy>) · [Terms](<https://linkybot.dev/terms>) · [Support](<https://linkybot.dev/support>). Self-hosted? Contact that bot’s operator.',
];

export async function execute(interaction: ChatInputCommandInteraction, settings: Config, servers: ServerSettings,
  directPreferences?: DirectPreferences): Promise<void> {
  const recap = settings.personalWrappedKey
    ? '/fix or /wrapped starts counts. /wrapped shares in servers. Use private:true or off:true.'
    : 'Personal Wrapped is off on this bot.';
  if (!interaction.guildId) {
    const saved: ServerPreferences = directPreferences && interaction.user ? directPreferences.get(interaction.user.id) : DIRECT_DEFAULTS;
    await interaction.reply({
      content: [
        '**Linky in DMs and group DMs**',
        'Use /fix link: for a preview. If Discord says it’s outdated, reselect /fix or use Apps → Fix with Linky on the message. Linky keeps the original and does not monitor DMs.',
        ...directSummary(settings, saved),
        'Top comments are on by default for single X, Bluesky, LinkedIn and YouTube posts when available. Use /fix replies:false to hide the comment for one request.',
        'Use /personal to view or change your DM defaults privately. Try /personal replies:false or /personal reset:true.',
        ...(settings.rewritePlatforms.includes('bluesky') && saved.platforms?.bluesky !== false
          ? ['Use /fix media_only:true for private image files from one public Bluesky image post.'] : []),
        'Preview availability and playback depend on Discord and the provider.',
        recap, ...support,
      ].join('\n\n'),
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }
  const override = servers.get(interaction.guildId);
  const saved = servers.getPreferences(interaction.guildId);
  const scope = evaluateScope({ guildId: interaction.guildId, channelId: interaction.channelId,
    threadParentId: interaction.channel?.isThread() ? interaction.channel.parentId : undefined,
    serverEnabled: override, preferences: saved, operatorChannelIds: settings.channelIds, operatorServerIds: settings.serverIds });
  const enabled = scope.enabled;
  const serverEnabled = enabled && saved.channelIds === undefined && ['server', 'operator-server'].includes(scope.source);
  const preferences = effectivePreferences(settings, saved, interaction.guildId);
  const platforms = preferences.platforms.map(platform => PLATFORM_NAMES[platform]);
  await interaction.reply({
    content: [
      '**Linky**',
      serverEnabled ? 'Link fixing is enabled throughout this server wherever I have channel permissions.' :
        enabled ? 'Link fixing is enabled in this channel.' : 'Link fixing is disabled in this channel.',
      platforms.length ? `Supported platforms: ${platforms.join(', ')}.` : 'All platforms are currently disabled.',
      preferences.mode === 'reply'
        ? 'Post a supported link and I reply with a cleaned link or preview, keeping your original message.'
        : 'Post a supported link and I repost with a cleaned link or preview and credit you; the original is removed only after replacement succeeds.',
      'Linky checks for a useful preview. Playback depends on Discord and providers.' +
        (settings.rewritePlatforms.includes('pixiv') ? ' Pixiv: all-ages static art, up to four images; source kept.' : ''),
      isEromeAvailable(settings, interaction.guildId)
        ? 'Automatic Erome previews require an age-restricted server channel or a thread in one. No DMs.' : EROME_UNAVAILABLE,
      'Retry needs send access and no timeout. Remove is for the sharer or manual requester.',
      preferences.translateTweets ? 'Non-English tweets show in English with a small source-language label when available.' : 'X translation is currently disabled.',
      `Top comment: ${preferences.replies ? 'On for single X, Bluesky, LinkedIn and YouTube posts.' : 'Off. Admins: /settings replies:true.'}`,
      'Instagram posts show their media without the caption. 🔗 privately sends a post’s link to copy.',
      recap, ...support,
      'Use !nolinky anywhere to skip a message. Links in <angle brackets>, code or spoilers are left alone.',
      '/autofix enabled:false privately skips your messages in this server; enabled:true restores it. Manual commands still work.',
      'Use /fix link: for previews. If outdated, reselect /fix or use Apps → Fix with Linky. Use /fix media_only:true for private Bluesky image files. Personal installs only run commands.',
      'Manage Server: /setup selects channels, mode and platforms. Test here posts a sample. /diagnose checks privately. /settings has more choices. /leetify shows status.',
    ].join('\n\n'),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
