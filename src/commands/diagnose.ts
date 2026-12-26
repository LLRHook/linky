import {
  ApplicationIntegrationType, GuildMFALevel, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { Config } from '../config';
import type { ServerSettings } from '../services/ServerSettings';
import { describeScope, evaluateScope } from '../services/ServerScope';
import type { RewritePlatform } from '../services/LinkConfiguration';
import { parseSocialUrl } from '../services/SocialProviders';
import { parseYouTubeUrl } from '../services/YouTube';
import { parseYouTubeCommunityUrl } from '../services/YouTubeCommunity';
import { parseArticleUrl } from '../services/ArticlePreview';
import { parseTruthSocialUrl } from '../services/TruthSocial';
import { isMastodonHost, parseMastodonUrl } from '../services/Mastodon';
import { parseLeetifyUrl } from '../services/Leetify';
import { isPixivUrl, parsePixivUrl } from '../services/Pixiv';
import { isQbDimesUrl } from '../services/QbDimes';
import { isLinkedInPostUrl } from '../services/LinkedIn';
import { hasMobileShareLinks } from '../services/MobileShareLinks';
import { roleExclusion } from '../services/RepostEligibility';
import { effectivePreferences, PLATFORM_NAMES } from './settings';
import { parseEromeUrl } from '../services/Erome';
import { canPreviewErome } from '../services/EromeDelivery';
import { EROME_UNAVAILABLE, isEromeAvailable } from '../services/EromeAvailability';

/** Returns known observations; diagnostics do not require an external network probe. */
export type ProviderDiagnostic = (link: string) => Promise<string>;

export const data = new SlashCommandBuilder()
  .setName('diagnose').setDescription('Privately check Linky’s scope, permissions and a supported link.')
  .setContexts(InteractionContextType.Guild).setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addStringOption(option => option.setName('link').setDescription('Optional HTTPS link to check without posting it.')
    .setMinLength(1).setMaxLength(2000));

function platformFor(link: string): RewritePlatform | undefined {
  try { if (new URL(link).protocol !== 'https:' || /\s/.test(link)) return undefined; }
  catch { return undefined; }
  if (parseYouTubeUrl(link) || parseYouTubeCommunityUrl(link)) return 'youtube';
  if (isPixivUrl(link)) return 'pixiv';
  if (isQbDimesUrl(link)) return 'qbdimes';
  if (parseEromeUrl(link)) return 'erome';
  if (hasMobileShareLinks(link, ['instagram'])) return 'instagram';
  if (hasMobileShareLinks(link, ['reddit'])) return 'reddit';
  if (hasMobileShareLinks(link, ['facebook'])) return 'facebook';
  return parseSocialUrl(link)?.platform ?? (parseArticleUrl(link) ? 'articles' : undefined);
}

function plainObservation(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 450)
    .replace(/[\\`*_{}\[\]()<>~|#+\-]/g, '\\$&').replace(/@/g, '@\u200b');
}

export async function execute(interaction: ChatInputCommandInteraction, config: Config, servers: ServerSettings,
  providerDiagnostic?: ProviderDiagnostic, hasLeetifyKey: (guildId: string) => boolean = () => false): Promise<void> {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: 'Use /diagnose in a server where you have Manage Server permission.',
      flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const preferences = servers.getPreferences(interaction.guildId);
  const effective = effectivePreferences(config, preferences, interaction.guildId);
  const channel = interaction.channel;
  const scope = evaluateScope({ guildId: interaction.guildId, channelId: interaction.channelId,
    threadParentId: channel?.isThread() ? channel.parentId : undefined,
    serverEnabled: servers.get(interaction.guildId), preferences,
    operatorChannelIds: config.channelIds, operatorServerIds: config.serverIds });
  const required = [
    ['View Channel', PermissionFlagsBits.ViewChannel],
    ['Read Message History', PermissionFlagsBits.ReadMessageHistory],
    ['Embed Links', PermissionFlagsBits.EmbedLinks],
    channel?.isThread() ? ['Send Messages in Threads', PermissionFlagsBits.SendMessagesInThreads] :
      ['Send Messages', PermissionFlagsBits.SendMessages],
    ...(effective.mode === 'replace' ? [['Manage Messages', PermissionFlagsBits.ManageMessages]] : []),
  ] as [string, bigint][];
  const member = interaction.guild?.members.me;
  const permissions = member && channel && 'permissionsFor' in channel ? channel.permissionsFor(member) : null;
  const missing = permissions ? required.filter(([, bit]) => !permissions.has(bit)).map(([name]) => name) : undefined;
  const roles = await roleExclusion(interaction.guild, interaction.user.id, preferences.excludedRoleIds);
  const lines = [
    '**Linky diagnostics**', describeScope(scope),
    `Role exclusions: ${preferences.excludedRoleIds?.length ? `${preferences.excludedRoleIds.length} configured in this server` : 'none configured'}.`,
    `Your automatic previews: ${roles === 'excluded' ? 'excluded by a configured role' : roles === 'allowed'
      ? 'not excluded by a configured role'
      : 'role membership could not be verified; automatic previews stay off for you until it can be checked'}.`,
    `Mode: ${effective.mode === 'reply' ? 'Reply (keeps originals)' : 'Replace'}.`,
    `Hide native previews in Reply: ${effective.replySuppressEmbeds && scope.enabled ? 'On for eligible single-link messages' : 'Off'}${preferences.replySuppressEmbeds && effective.mode !== 'reply' ? ' (saved on; requires Reply mode)' : ''}.`,
    `Manage Messages in this channel: ${permissions ? permissions.has(PermissionFlagsBits.ManageMessages) ? 'present' : 'missing; Reply still posts, native preview stays' : 'unknown'}.`,
    `Platforms: ${effective.platforms.map(platform => PLATFORM_NAMES[platform]).join(', ') || 'none'}.`,
    isEromeAvailable(config, interaction.guildId)
      ? `Erome channels: ${effective.eromeChannels === 'all' ? 'All enabled channels (chosen by a server admin).' : 'Age-restricted channels only.'}` : EROME_UNAVAILABLE,
    channel?.isSendable() ? undefined : 'This channel cannot receive Linky messages. For a forum or media post, check inside its thread.',
    missing === undefined ? 'Channel permissions could not be checked. Check Linky’s role and channel overrides.' :
      missing.length ? `Missing channel permissions: ${missing.join(', ')}.` : 'Required permissions for a plain link are present.',
    effective.mode === 'replace' && interaction.guild?.mfaLevel === GuildMFALevel.Elevated
      ? 'This server requires two-factor authentication for moderation. Discord refuses Linky’s original-message deletion (error 60003) unless the bot owner account has 2FA enabled; until then Linky keeps originals and posts its preview alongside. Enable 2FA on the bot owner account or use /settings mode:reply.' : undefined,
    permissions && !permissions.has(PermissionFlagsBits.AttachFiles)
      ? effective.mode === 'replace' ? 'Attach Files is also needed when copying attachments or sending a long translation file.'
        : 'Attach Files is needed for Erome videos and long translation files. Original attachments stay on the source.' : undefined,
  ];
  const link = interaction.options.getString('link')?.trim();
  if (link) {
    const platform = platformFor(link);
    if (!platform) lines.push('Link format: unsupported. Use an HTTPS post link for a listed platform.');
    else {
      lines.push(platform === 'articles' ? parseTruthSocialUrl(link) ? 'Link format: recognized Truth Social post; the post has not been fetched.'
        : isMastodonHost(new URL(link).hostname) ? parseMastodonUrl(link)
          ? 'Link format: recognized Mastodon status on a supported instance; eligibility has not been fetched.'
          : 'Link format: supported Mastodon instance, but not a supported status URL; no article fallback is allowed.'
        : parseLeetifyUrl(link) ? 'Link format: recognized Leetify match; the match has not been fetched.'
        : isLinkedInPostUrl(link) ? 'Link format: recognized LinkedIn post; the post has not been fetched.'
        : 'Link format: public article candidate; metadata has not been fetched.' : `Link format: recognized ${PLATFORM_NAMES[platform]} URL.`);
      if (hasMobileShareLinks(link, [platform])) lines.push('This mobile/share URL shape is recognized. Redirect shares require a public destination before previewing; direct Reddit aliases already contain the post ID. No link was resolved or fetched by this check.');
      if (!effective.platforms.includes(platform)) lines.push(config.rewritePlatforms.includes(platform) &&
        (platform !== 'erome' || isEromeAvailable(config, interaction.guildId))
        ? 'This platform is disabled in this server’s preferences.' : 'This platform is unavailable from the bot operator.');
      else if (platform === 'pixiv') {
        lines.push(!parsePixivUrl(link) ? 'Unsupported Pixiv URL: profiles, novels and legacy URLs have no article fallback. No request was made.'
          : providerDiagnostic ? plainObservation(await providerDiagnostic(link).catch(() => 'Pixiv observation unavailable; no request was made.'))
          : 'Pixiv eligibility has not been fetched. Restricted/unverified-rating, deleted, ugoira, partial and failed cases keep the source. Only public static artwork qualifies; partial galleries show images shown/available. No media was requested.');
      } else if (platform === 'qbdimes') {
        lines.push('Linky shows a shared Dimes, Primetime or Keys result, or a challenge link, as one card. The result is in the shared text, so the plain site link alone has none. Automatic fixing only; no request was made.');
      } else if (platform === 'erome') {
        if (permissions && !permissions.has(PermissionFlagsBits.AttachFiles)) lines.push('Missing Erome permission: Attach Files.');
        if (canPreviewErome(channel, effective.eromeChannels)) {
          lines.push(effective.eromeChannels === 'all' ? 'The server admin permits Erome in all enabled channels.'
            : 'This channel meets the server’s age restriction for Erome.');
          lines.push('When enabled here, automatic Erome previews follow Replace or Reply mode and retain full-album access through Original post. Failed previews, manual fixes and retries keep the source. Video limits: 64 MiB input and 5 minutes; hosted originals fit 24 MiB. JPEG/PNG images fit 8 MiB. Eligible channel members can use hosted Load next item; anyone viewing a public preview can open Details for private delivery timings. Remove remains owner-only. No media was fetched by this check.');
        } else lines.push('Erome previews require an age-restricted server channel or a thread in one under this server’s setting. An admin can change /settings erome_channels. No media was fetched.');
      } else if (platform === 'articles' && isMastodonHost(new URL(link).hostname)) {
        lines.push('Mastodon supports only mastodon.social and hachyderm.io under the Articles setting. A local public status with sensitive:false and no content warning can show author, text, first approved static image, counts and time. Unlisted, private, direct, sensitive, warned, boosted, remote, deleted or unverified statuses and non-status pages keep the source, without an article fallback. Audio and video are excluded. No post was fetched by this check.');
      } else if (platform === 'articles' && parseTruthSocialUrl(link)) {
        lines.push('Public Truth Social posts use a Linky card with the author, text and, when available, the first image or video poster, counts and post time. Videos get a Play video link when the operator’s Truth Social relay or the @realDonaldTrump archive supplies one; otherwise they play on Truth Social. Private, sensitive or content-warning posts keep the original. The Articles setting controls these cards. No post was fetched by this check.');
      } else if (platform === 'articles' && parseLeetifyUrl(link)) {
        lines.push(interaction.guildId && hasLeetifyKey(interaction.guildId)
          ? 'Leetify match links use a Linky card with the map, score, match type and each player’s kills, deaths, assists, ADR and Leetify Rating. A match Leetify has not finished processing keeps the original. The Articles setting controls these cards. No match was fetched by this check.'
          : 'Leetify match cards need this server’s own free Leetify key. An admin can add one with /leetify. Until then the original link stays unchanged.');
      } else if (platform === 'articles' && isLinkedInPostUrl(link)) {
        lines.push('Public LinkedIn posts use a Linky card with the author, post text, first image, reactions, comments and post time. A video post uploads its MP4 (up to 15 MiB) so Discord plays it; without Attach Files, or when the video is larger or slow, the card shows the poster and a Play video link. lnkd.in share links resolve to the post first. The Articles setting controls these cards. No post was fetched by this check.');
      } else if (platform === 'articles') {
        lines.push('Articles normally need public HTTPS pages with usable article metadata. Linky shows the publisher’s headline, short excerpt and image when available. When The Telegraph blocks the bot, Linky uses Bing News’s entry for that exact article (labelled Headline via Bing News), or else a card labelled Title from URL. Public PDFs get a document card with a title from the document’s metadata, first-page heading or file name (labelled), page count and size. Up to three articles can share one preview; keep them separate from other links. Other pages without usable metadata stay unchanged. No page was fetched by this check.');
      } else if (parseYouTubeCommunityUrl(link)) {
        lines.push('Public YouTube community image and text posts use a Linky card with creator attribution and ordered images. Share up to five community posts together, in separate messages from other supported post links or YouTube videos; mixed messages keep the original and receive guidance without Retry. Counts and comments apply only to videos. Polls, quizzes, video attachments and unavailable posts keep the original. No post was fetched by this check.');
      } else if (platform === 'youtube' && effective.youtubeDisplay === 'preview') {
        lines.push('YouTube display is preview only: Linky leaves the native video link without fetching counts or comments.');
      } else if (hasMobileShareLinks(link, [platform])) {
        lines.push('Provider status: this URL shape was checked locally. Preview confirmation happens only when the shared post is processed.');
      } else if (providerDiagnostic) {
        try { lines.push(`Provider observation: ${plainObservation(await providerDiagnostic(link))}`); }
        catch { lines.push('Provider status is unavailable. This check did not test a live preview.'); }
      } else lines.push('Provider status: no recent observation is available. This check did not test a live preview.');
    }
  } else lines.push('Add the optional link argument to check whether a URL format is supported.');
  lines.push('No message was posted or removed. Preview availability still depends on Discord and the provider.');
  await interaction.editReply({ content: lines.filter(Boolean).join('\n'), allowedMentions: { parse: [] } });
}
