import { ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction,
  type Message, type MessageContextMenuCommandInteraction } from 'discord.js';
import type { LinkRepostOptions } from '../services/SocialLinkService';
import type { ServerPreferences } from '../services/ServerSettings';
import { contentWithTopComment, formatTopComment } from '../services/TopComment';
import { formatYouTubeStatistics, parseYouTubeUrl, type YouTubeDisplay, type YouTubeLink } from '../services/YouTube';
import { YOUTUBE_STATS_TTL } from '../services/YouTubeStats';

interface ManualYouTubeOptions extends Pick<LinkRepostOptions, 'lookupYouTube' | 'publishYouTube'> {
  interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction;
  message: Message;
  video: YouTubeLink;
  content: string;
  display?: YouTubeDisplay;
  replies?: boolean;
  current: () => Promise<boolean>;
  signal?: AbortSignal;
  direct: boolean;
}

// Allow the two sequential five-second API requests, but bound queued lookups and Discord work too.
const ENRICHMENT_WAIT_MS = 12_000;
const allowedMentions = { parse: [], users: [], roles: [], repliedUser: false };
const DIRECT_DETAILS = 'linky:dm-video:';

// A personal install has no durable channel access. Keep API data out of the shared message.
export function directVideoButton(comments: boolean): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('YouTube details')
    .setCustomId(DIRECT_DETAILS + (comments ? 'full' : 'counts'));
}

/** Other people in a DM can request the same private details without saving DM IDs or interaction tokens. */
export async function directVideoDetails(interaction: ButtonInteraction, lookup: LinkRepostOptions['lookupYouTube'],
  preferences: (userId: string) => ServerPreferences): Promise<boolean> {
  if (!interaction.customId.startsWith(DIRECT_DETAILS)) return false;
  const message = interaction.message;
  const video = parseYouTubeUrl(message.content);
  const mode = interaction.customId.slice(DIRECT_DETAILS.length);
  const display = (): YouTubeDisplay => {
    const saved = preferences(interaction.user.id);
    if (saved.platforms?.youtube === false || saved.youtubeDisplay === 'preview') return 'preview';
    return mode === 'full' && saved.replies !== false && saved.youtubeDisplay !== 'counts' ? 'counts-and-comment' : 'counts';
  };
  const fresh = () => message.createdTimestamp + YOUTUBE_STATS_TTL > Date.now();
  if (!lookup || !video || !['full', 'counts'].includes(mode) || interaction.guildId !== null || message.guildId ||
      message.channelId !== interaction.channelId || message.author.id !== interaction.client.user.id ||
      message.webhookId !== interaction.applicationId || !message.interactionMetadata || !fresh() || display() === 'preview') {
    await interaction.reply({ flags: MessageFlags.Ephemeral, allowedMentions,
      content: 'YouTube details are unavailable or expired. Check /personal or request a new preview.' });
    return true;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const requested = display();
  const result = requested === 'preview' || !fresh() ? undefined : await lookup([video.id], requested).catch(() => null);
  const stats = result?.get(video.id);
  const card = stats && fresh() && display() === requested && formatYouTubeStatistics(stats, video.url, requested);
  await interaction.editReply({ allowedMentions, ...(card ? { embeds: [card] } : { content: 'YouTube details are unavailable right now.' }) });
  return true;
}

/** The caller has already confirmed one native video and checked installation and channel eligibility. */
export async function enrichManualYouTube({ interaction, message, video, content, display = 'counts-and-comment',
  direct, replies = direct, lookupYouTube, publishYouTube, current, signal }: ManualYouTubeOptions): Promise<void> {
  if (!lookupYouTube || display === 'preview' || signal?.aborted ||
      !direct && (!publishYouTube || !interaction.guildId || message.flags?.has(MessageFlags.Ephemeral))) return;

  // A server's replies setting controls inline text independently of its private Top comment button.
  const mode = direct && !replies ? 'counts' : display;
  let cancelled = false;
  let cancel!: () => void;
  const stopped = new Promise<false>(resolve => {
    cancel = () => { cancelled = true; resolve(false); };
  });
  const timer = setTimeout(cancel, ENRICHMENT_WAIT_MS);
  signal?.addEventListener('abort', cancel, { once: true });
  const isCurrent = async () => !cancelled && await Promise.race([current(), stopped]) && !cancelled;

  const publish = async () => {
    let rollback: (() => Promise<unknown>) | undefined;
    try {
      if (!await isCurrent()) return;
      const results = await Promise.race([lookupYouTube([video.id], mode), stopped]);
      const stats = results && results.get(video.id);
      if (!stats) return;
      const card = formatYouTubeStatistics(stats, video.url, mode);
      if (!card || !await isCurrent()) return;
      if (direct) {
        const details = await interaction.followUp({ flags: MessageFlags.Ephemeral, embeds: [card], allowedMentions });
        if (details.id && details.id !== message.id) rollback = () => interaction.deleteReply(details.id);
      } else {
        // Only a successful journaled bot edit authorizes adding API text to the native message.
        if (message.content !== content) return;
        const publication = await publishYouTube!(message, [card]);
        if (!publication) return;
        rollback = () => publication.remove();
        const top = replies && mode === 'counts-and-comment' && stats.topComment;
        const comment = top && formatTopComment({ name: top.author, text: top.text }, 'YouTube comment');
        const updated = comment ? contentWithTopComment(content, comment) : content;
        if (updated !== content) {
          if (!await isCurrent() || message.content !== content) return;
          await message.edit({ content: updated, allowedMentions });
        }
      }
      if (await isCurrent()) rollback = undefined;
    } finally {
      await rollback?.();
    }
  };

  try {
    // An in-flight write can still succeed after cancellation. Let it settle and undo it in order.
    await Promise.race([publish(), stopped]);
  } catch { /* Optional details never replace a confirmed native player with an error. */ }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
