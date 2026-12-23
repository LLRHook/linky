import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
  type APIMessageTopLevelComponent, type AttachmentBuilder, type ChatInputCommandInteraction, type Message,
  type MessageContextMenuCommandInteraction } from 'discord.js';
import type { createDeliveryAttempt } from '../services/DeliveryAttempt';
import type { createDeliveryProgress } from '../services/DeliveryProgress';
import type { EromeAlbumSessions } from '../services/EromeAlbumSessions';
import { eromeMediaComponents, messageHasEromeMedia, sendEromeMedia, watchEromeMedia,
  type EromeMedia, type EromeMediaBinding } from '../services/EromeMedia';
import { preparePrivateMedia, privateMediaSource, type PrivateMediaPreparer } from '../services/PrivateMedia';
import { blockWithTopComment, topCommentInTime } from '../services/TopComment';
import type { ExpectedPreview, PreviewResult } from '../services/PreviewRecovery';

interface ManualMediaBlockDelivery {
  interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction;
  attempt: ReturnType<typeof createDeliveryAttempt>;
  verifyMedia: (message: Message) => Promise<boolean>;
  block: APIMessageTopLevelComponent[];
  files: AttachmentBuilder[];
  buttonRows: () => ActionRowBuilder<ButtonBuilder>[];
  preferencesCurrent: () => boolean;
  sourceCurrent: () => Promise<boolean>;
  expected: readonly ExpectedPreview[];
  failureText?: () => string;
  observePreview?: (expected: readonly ExpectedPreview[], result: PreviewResult) => void;
  /** The caller can publish a card in place of a block whose media is not confirmed. */
  fallback?: boolean;
  /** Added to the block after its media is confirmed, when it is ready in time. */
  pendingComment?: Promise<string | null>;
  /** Reported to `observePreview` on success; false for poster-thumbnail fallbacks. */
  videoMetadata?: boolean;
}

/**
 * V2 is sticky: every failure removes the gallery and uploads while keeping a V2 notice and original links. With
 * `fallback`, media that is not confirmed while the delivery is still current returns `unconfirmed` instead, leaving
 * the block for the caller to replace and the attempt unfinished.
 */
export async function publishManualMediaBlock({ interaction, attempt, verifyMedia, block, files, buttonRows,
  preferencesCurrent, sourceCurrent, expected, failureText, observePreview, fallback = false, pendingComment,
  videoMetadata = true }: ManualMediaBlockDelivery,
): Promise<'unconfirmed' | undefined> {
  const context = attempt.context;
  let published: Message | undefined, rollbackAttempted = false;
  const current = async () => !context.signal?.aborted && preferencesCurrent() && await sourceCurrent() &&
    !context.signal?.aborted && preferencesCurrent();
  const rollback = async () => {
    rollbackAttempted = true;
    attempt.finish(context.signal?.aborted ? 'timeout' : preferencesCurrent() ? 'metadata-unconfirmed' : 'disabled');
    const details = published ? await attempt.controls(published.id) : [];
    await interaction.editReply({ flags: MessageFlags.IsComponentsV2, content: null, embeds: [], attachments: [],
      components: [{ type: ComponentType.TextDisplay,
        content: failureText?.() ?? 'The media preview could not be confirmed or its source or settings changed. The original post is unchanged and available below.' },
      ...buttonRows().map(row => row.toJSON()), ...details.map(row => row.toJSON())], allowedMentions: { parse: [] } });
    observePreview?.(expected, { ok: false, missing: [...expected], videoMetadata: false });
  };
  try {
    if (!await current()) { await rollback(); return undefined; }
    const stage = context.trace?.startStage('publish');
    published = await interaction.editReply({ flags: MessageFlags.IsComponentsV2, content: null, embeds: [], attachments: [], files,
      components: [...block, ...buttonRows().map(row => row.toJSON())], allowedMentions: { parse: [] } });
    stage?.finish();
    if (!await current()) { await rollback(); return undefined; }
    const verified = await verifyMedia(published);
    if (!verified && fallback && await current()) return 'unconfirmed';
    if (!verified || !await current()) { await rollback(); return undefined; }
    const details = await attempt.controls(published.id);
    if (!await current()) { await rollback(); return undefined; }
    published = await interaction.editReply({ components: [...block, ...buttonRows().map(row => row.toJSON()),
      ...details.map(row => row.toJSON())], allowedMentions: { parse: [] } });
    if (!await current() || !await verifyMedia(published) || !await current()) { await rollback(); return undefined; }
    const topComment = await topCommentInTime(pendingComment, context.signal);
    if (topComment) {
      if (!await current()) { await rollback(); return undefined; }
      // The confirmed preview stays as it is when Discord refuses this optional edit.
      await interaction.editReply({ components: [...blockWithTopComment(block, topComment), ...buttonRows().map(row => row.toJSON()),
        ...details.map(row => row.toJSON())], allowedMentions: { parse: [] } }).catch(() => {});
    }
    observePreview?.(expected, { ok: true, missing: [], videoMetadata });
    attempt.finish('confirmed');
  } catch (error) {
    if (rollbackAttempted) throw error;
    await rollback();
  }
  return undefined;
}

/** Original-post link buttons (two rows of five at most) followed by the requester's Remove button. */
export function manualButtons(links: readonly { source: string }[]): {
  buttons: ButtonBuilder[]; rows: () => ActionRowBuilder<ButtonBuilder>[];
} {
  const buttons = links.map((link, index) => new ButtonBuilder().setStyle(ButtonStyle.Link)
    .setLabel(index ? `Original post ${index + 1}` : 'Original post').setURL(link.source));
  buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('Remove').setCustomId('linky:remove-manual'));
  const rows = () => [0, 5].filter(start => buttons.length > start)
    .map(start => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(start, start + 5)));
  return { buttons, rows };
}

export interface HostedEromeDelivery {
  interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction;
  attempt: ReturnType<typeof createDeliveryAttempt>;
  progress: ReturnType<typeof createDeliveryProgress>;
  media: EromeMedia;
  source: string;
  fixed: string;
  buttons: readonly ButtonBuilder[];
  buttonRows: () => ActionRowBuilder<ButtonBuilder>[];
  eromeAllowed: () => boolean;
  preferencesCurrent: () => boolean;
  privateResponse: boolean;
  bindEromeMedia: EromeMediaBinding;
  releaseEromeMedia: (messageId: string) => Promise<void>;
  albums?: EromeAlbumSessions;
  observePreview?: (expected: readonly ExpectedPreview[], result: PreviewResult) => void;
}

/** Publish a prepared hosted-original Erome gallery as the interaction reply, rolling back on any unconfirmed step. */
export async function publishHostedErome({ interaction, attempt, progress, media: preparedMedia, source: eromeSource, fixed,
  buttons, buttonRows, eromeAllowed, preferencesCurrent, privateResponse, bindEromeMedia, releaseEromeMedia, albums,
  observePreview }: HostedEromeDelivery): Promise<void> {
  const context = attempt.context;
  context.trace?.setPath('hosted-original');
  await progress.stop();
  const initialControls = [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(0, -1)).toJSON()];
  if (context.signal?.aborted) {
    attempt.finish('timeout');
    await interaction.editReply({ content: 'This preparation reached its time limit. The album is unchanged; try again later.',
      components: initialControls, allowedMentions: { parse: [] } });
    return;
  }
  if (!eromeAllowed() || !preferencesCurrent()) {
    attempt.finish('disabled');
    await interaction.editReply({ content: 'Erome previews are no longer allowed here. The album is unchanged.',
      components: initialControls, allowedMentions: { parse: [] } });
    return;
  }
  const watcher = watchEromeMedia(interaction.client, interaction.channelId, preparedMedia);
  let published: Message | undefined, rollbackAttempted = false;
  const rollback = async () => {
    rollbackAttempted = true;
    attempt.finish(context.signal?.aborted ? 'timeout' : eromeAllowed() && preferencesCurrent() ? 'metadata-unconfirmed' : 'disabled');
    const details = published ? await attempt.controls(published.id) : [];
    // V2 is sticky. Release media only once Discord confirms the gallery was removed.
    await interaction.editReply({ flags: MessageFlags.IsComponentsV2, content: null, components: [
      { type: ComponentType.TextDisplay, content: `<${eromeSource}>\n-# The media preview could not be confirmed or is no longer allowed here. The album is unchanged.` },
      ...initialControls, ...details.map(row => row.toJSON()),
    ], allowedMentions: { parse: [] } });
    if (published) await releaseEromeMedia(published.id);
  };
  try {
    const publishStage = context.trace?.startStage('publish');
    published = await sendEromeMedia(() => interaction.editReply({ flags: MessageFlags.IsComponentsV2, content: null,
      components: eromeMediaComponents(preparedMedia, fixed, initialControls), allowedMentions: { parse: [] } }), async () => {
      const existing = await interaction.fetchReply();
      return messageHasEromeMedia(existing, preparedMedia.url) ? existing : null;
    });
    publishStage?.finish();
    const ownershipStage = context.trace?.startStage('ownership');
    const bound = await bindEromeMedia(preparedMedia.id, published.id, preparedMedia.reservation).catch(() => false);
    ownershipStage?.finish(bound ? 'ok' : 'failed');
    if (!bound || context.signal?.aborted || !eromeAllowed() || !preferencesCurrent()) {
      if (context.signal?.aborted) attempt.finish('timeout');
      await rollback(); return;
    }
    const previewStage = context.trace?.startStage('preview');
    const verified = await watcher.verify(published).catch(() => false);
    previewStage?.finish(verified ? 'ok' : 'unavailable');
    if (!verified || context.signal?.aborted || !eromeAllowed() || !preferencesCurrent()) {
      if (context.signal?.aborted) attempt.finish('timeout');
      attempt.finish(verified ? 'disabled' : 'metadata-unconfirmed');
      observePreview?.([], { ok: false, missing: [], videoMetadata: false });
      await rollback();
      return;
    }
    const albumControl = !privateResponse && interaction.guildId ? albums?.register({ media: preparedMedia, source: eromeSource,
      requesterId: interaction.user.id, channelId: interaction.channelId, guildId: interaction.guildId,
      messageId: published.id, mode: 'manual',
      ...!interaction.isChatInputCommand() ? { sourceMessageId: interaction.targetMessage.id } : {} }) : undefined;
    const details = await attempt.controls(published.id);
    if (context.signal?.aborted || !eromeAllowed() || !preferencesCurrent()) { await rollback(); return; }
    await interaction.editReply({ components: eromeMediaComponents(preparedMedia, fixed,
      [...buttonRows().map(row => row.toJSON()), ...details.map(row => row.toJSON()),
        ...albumControl ? [albumControl] : []]), allowedMentions: { parse: [] } });
    if (context.signal?.aborted || !eromeAllowed() || !preferencesCurrent()) { await rollback(); return; }
    observePreview?.([], { ok: true, missing: [], videoMetadata: preparedMedia.kind !== 'image' });
    attempt.finish('confirmed');
  } catch (error) {
    if (rollbackAttempted) throw error;
    await rollback();
  } finally { watcher.close(); }
}

/** The explicit files action has one ephemeral reply, independent of guild send permissions. */
export async function privateMediaReply(interaction: ChatInputCommandInteraction, content: string, {
  platforms, prepare = preparePrivateMedia, preferencesCurrent, signal,
}: { platforms: readonly string[]; prepare?: PrivateMediaPreparer; preferencesCurrent: () => boolean; signal?: AbortSignal }): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const failure = 'Private files unavailable. Choose one public, unlabelled Bluesky image post. ' +
    'Only static JPEG, PNG and WebP images are supported: at most 10 files, 8 MiB each and 19 MiB total, ' +
    "within Discord's upload allowance. Disabled platforms, Instagram and other platforms, quotes, videos, animation, unsafe redirects, unavailable posts and timed-out or cancelled downloads cannot be returned.";
  try {
    const source = privateMediaSource(content);
    const result = source && platforms.includes(source.platform) && !signal?.aborted && preferencesCurrent()
      ? await prepare(content, { platforms, uploadLimit: interaction.attachmentSizeLimit, signal }) : null;
    if (result && !signal?.aborted && preferencesCurrent()) {
      await interaction.editReply({ content: `Original post: <${source!.sourceUrl}>`, files: result.files,
        embeds: [], components: [], allowedMentions: { parse: [] } });
      return;
    }
  } catch { /* An upload failure stays on this same private response; no follow-up or card fallback. */ }
  await interaction.editReply({ content: failure, files: [], attachments: [], embeds: [], components: [], allowedMentions: { parse: [] } });
}
