import { SlashCommandBuilder, MessageFlags, ApplicationIntegrationType, InteractionContextType, type ChatInputCommandInteraction } from 'discord.js';
import type { Config } from '../config';
import type { ServerSettings } from '../services/ServerSettings';
import { effectivePreferences, PLATFORM_NAMES } from './settings';
import { evaluateScope } from '../services/ServerScope';
import { EROME_UNAVAILABLE, isEromeAvailable } from '../services/EromeAvailability';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show how link fixing and translation work.')
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);

export async function execute(interaction: ChatInputCommandInteraction, settings: Config, servers: ServerSettings): Promise<void> {
  const override = interaction.guildId ? servers.get(interaction.guildId) : undefined;
  const saved = interaction.guildId ? servers.getPreferences(interaction.guildId) : {};
  const scope = evaluateScope({ guildId: interaction.guildId ?? '', channelId: interaction.channelId,
    threadParentId: interaction.channel?.isThread() ? interaction.channel.parentId : undefined,
    serverEnabled: override, preferences: saved, operatorChannelIds: settings.channelIds, operatorServerIds: settings.serverIds });
  const enabled = interaction.guildId !== null && scope.enabled;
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
      'For bugs use Apps → Report to Linky or /report. For abuse, rule violations, copyright, or data correction or deletion, email the hosted operator privately at victor.n.ivanov@gmail.com.',
      '[Privacy](<https://linkybot.dev/privacy>) · [Terms](<https://linkybot.dev/terms>) · [Support](<https://linkybot.dev/support>). Self-hosted? Contact that bot’s operator.',
      'Use !nolinky anywhere to skip a message. Links in <angle brackets>, code or spoilers are left alone.',
      '/autofix enabled:false privately skips your messages in this server; enabled:true restores it. Manual commands still work.',
      'Use /fix media_only:true for private Bluesky image files, /fix link: or Apps → Fix with Linky for an explicit preview. Personal installs run commands only; no DM monitoring.',
      'Manage Server: /setup selects channels, mode and platforms. Test here posts a sample. /diagnose checks privately. /settings has more choices. /leetify shows status.',
    ].join('\n\n'),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
