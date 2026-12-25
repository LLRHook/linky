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
      'Automatic fixing checks for a useful preview before removal. Playback depends on Discord and providers.' +
        (settings.rewritePlatforms.includes('pixiv') ? ' Pixiv: all-ages static art, up to four images; source kept.' : ''),
      isEromeAvailable(settings, interaction.guildId)
        ? 'Automatic Erome previews follow Replace or Reply; Original post opens the album and eligible members can use hosted Load next item. Failures, manual fixes and retries keep the source. Age-restricted by default (/settings erome_channels:all). No DMs; 64 MiB, 5 min. Slow jobs show progress.' : EROME_UNAVAILABLE,
      'Retry preview needs channel access, send permission and no timeout. Only the original sharer or manual requester can use Remove.',
      preferences.translateTweets ? 'Non-English tweets show in English with a small source-language label when available.' : 'X translation is currently disabled.',
      `Top comment: ${preferences.replies ? 'On for single X, Bluesky, LinkedIn and YouTube posts.' : 'Off. Admins: /settings replies:true.'}`,
      'Instagram posts show their media without the caption. A lone X, Bluesky or Instagram media post uses one block (author, media, X/Bluesky text). Original post opens the source; 🔗 privately sends its link to copy.',
      'I join silently.',
      'Use !nolinky anywhere to skip a message. Links in <angle brackets>, code or spoilers are left alone.',
      '/autofix enabled:false privately skips your messages in this server; enabled:true restores it. Manual commands still work.',
      'Use /fix media_only:true for private Bluesky image files, /fix link: or Apps → Fix with Linky for an explicit preview. Personal installs run invoked commands only; no DM monitoring.',
      'Admins with Manage Server: /setup selects channels, mode and platforms (Test here posts a sample on click). /diagnose checks privately; /settings controls the top comment, platforms and details.',
    ].join('\n\n'),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
