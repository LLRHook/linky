import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, EmbedBuilder,
  InteractionContextType, MessageFlags, SlashCommandBuilder,
  type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import type { WrappedAccount, WrappedView } from '../services/WrappedAccount';
import { annualCard, canShareYear } from './WrappedCard';
import { canPostHere, postCard, REMOVE_CARD, removeCard } from './WrappedShare';

const PREFIX = 'linky:wrapped:';
const PRIVACY = 'https://linkybot.dev/privacy#personal-wrapped';
const SUPPORT = 'https://linkybot.dev/privacy#your-choices-and-requests';
const PRIVATE_VIEW = '`/wrapped private:true`';
const TTL = 5 * 60_000;
const MAX_PENDING = 1_000;
type Stage = 'restart' | 'stop' | 'confirm';
type Pending = {
  stage: Stage;
  nonce: string;
  expires: number;
  timer: NodeJS.Timeout;
  guildId: string | null;
  channelId: string;
  preview?: { year: number; card: EmbedBuilder };
};
type Request = ChatInputCommandInteraction | ButtonInteraction;

export const data = new SlashCommandBuilder()
  .setName('wrapped')
  .setDescription('Post your recap to this channel. Starts command and preview counts. Use private:true to preview.')
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel)
  .addIntegerOption(option => option.setName('year')
    .setDescription('This or last UTC year. Defaults to this year in December and last year otherwise.'))
  .addBooleanOption(option => option.setName('private')
    .setDescription('Show the recap only to me. I can choose to share after reviewing it.'))
  .addBooleanOption(option => option.setName('off')
    .setDescription('Keep Wrapped off. If you already have a recap, confirm before deleting it.'));

function card(title: string, description: string): EmbedBuilder {
  return new EmbedBuilder().setColor(0x455bea).setTitle(title).setDescription(description);
}

function message(embed: EmbedBuilder, buttons: ButtonBuilder[] = [], content?: string) {
  return {
    content, embeds: [embed], allowedMentions: { parse: [] as [] },
    components: buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [],
  };
}

async function reply(request: Request, embed: EmbedBuilder, buttons?: ButtonBuilder[], content?: string): Promise<void> {
  await request.reply({ ...message(embed, buttons, content), flags: MessageFlags.Ephemeral });
}

function privacy(): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Privacy details').setURL(PRIVACY);
}

function unavailable(request: Request): Promise<void> {
  return reply(request, card('Personal Wrapped is unavailable',
    `I couldn’t check your recap. Try again later or [contact the operator](${SUPPORT}) for help with deletion. Other features still work.`), [privacy()]);
}

function stopped(): EmbedBuilder {
  return card('Personal Wrapped is off', [
    'Linky keeps only your encrypted off preference. Future commands will keep it off.',
    'Choose **Restart my Wrapped** to count future commands, controls and preview attempts across Linky, including automatic previews on your posts. You can stop and delete both years at any time.',
    `To erase even the off preference, [contact the operator](${SUPPORT}). A future labeled command could then start a new recap.`,
  ].join('\n\n'));
}

/** Only one short-lived set of controls per caller. No account IDs in outgoing custom IDs. */
export class WrappedCommand {
  private readonly pending = new Map<string, Pending>();
  private readonly inFlight = new Set<string>();

  constructor(private readonly account: WrappedAccount, private readonly now: () => number = Date.now) {}

  private revoke(id: string): void {
    clearTimeout(this.pending.get(id)?.timer);
    this.pending.delete(id);
  }

  close(): void {
    for (const id of this.pending.keys()) this.revoke(id);
  }

  private view(id: string, year: number): WrappedView {
    try { return this.account.view(id, year); }
    catch { return { status: 'unavailable' }; }
  }

  private async offer(request: Request, stage: Stage, embed: EmbedBuilder, note = '', shareYear?: number): Promise<void> {
    const id = request.user.id;
    if (this.pending.size >= MAX_PENDING) this.revoke(this.pending.keys().next().value!);
    const nonce = randomBytes(16).toString('base64url');
    const now = this.now();
    const expires = Math.min(now + TTL, Date.UTC(new Date(now).getUTCFullYear() + 1, 0, 1));
    const timer = setTimeout(() => this.revoke(id), expires - now).unref();
    const action = (name: Stage | 'cancel' | 'share', label: string, style: ButtonStyle) =>
      new ButtonBuilder().setCustomId(`${PREFIX}${name}:${nonce}`).setLabel(label).setStyle(style);
    const buttons = stage === 'confirm'
      ? [action(stage, 'Confirm stop & delete', ButtonStyle.Danger), action('cancel', 'Cancel', ButtonStyle.Secondary)]
      : [stage === 'restart' ? action(stage, 'Restart my Wrapped', ButtonStyle.Primary) :
        action(stage, 'Stop & delete', ButtonStyle.Danger), privacy()];
    const entry: Pending = { stage, nonce, expires, timer, guildId: request.guildId, channelId: request.channelId };
    if (shareYear !== undefined) {
      entry.preview = { year: shareYear, card: embed };
      buttons.unshift(action('share', 'Share here', ButtonStyle.Primary));
    }
    this.pending.set(id, entry);
    try {
      const expiry = `Controls expire <t:${Math.floor(expires / 1000)}:R>.`;
      await reply(request, embed, buttons, [note, expiry].filter(Boolean).join('\n'));
    } catch (error) {
      if (this.pending.get(id)?.nonce === nonce) this.revoke(id);
      throw error;
    }
  }

  private confirm(request: Request): Promise<void> {
    return this.offer(request, 'confirm', card('Stop counting and delete your recap?',
      'This permanently erases your start date and both years of counts. Linky keeps an encrypted off preference so you stay off. Anonymous totals stay intact. Shared cards stay up until you use **Remove card** on each post.'));
  }

  async show(request: ChatInputCommandInteraction): Promise<void> {
    const id = request.user.id;
    const now = this.now();
    const date = new Date(now);
    const current = date.getUTCFullYear();
    const off = request.options.getBoolean('off');
    // Stopping applies to both years, even if the caller also supplied a stale year.
    const year = off ? current : request.options.getInteger('year') ?? (date.getUTCMonth() === 11 ? current : current - 1);
    if (this.inFlight.has(id)) return reply(request, card('One moment', `An update is already in progress. Try ${PRIVATE_VIEW} again shortly.`));
    this.revoke(id);
    if (year !== current && year !== current - 1) return reply(request, card('Choose a different year',
      `Your recap is available for ${current - 1} and ${current} UTC.`));

    let view = this.view(id, year);
    if (view.status === 'unavailable') return unavailable(request);
    if (view.status === 'stopped') return this.offer(request, 'restart', stopped());
    if (off) {
      return view.status === 'active' ? this.confirm(request) : this.save(request, 'off');
    }
    const first = view.status === 'inactive';
    if (view.status === 'inactive') {
      try { if (!this.account.start(id)) return unavailable(request); }
      catch { return unavailable(request); }
      view = this.view(id, year);
    }
    if (view.status !== 'active') return unavailable(request);

    const embed = view.totals ? annualCard(view.totals, year, now)
      : card(`No recorded history for ${year} UTC`, 'This year came before your current recap. Linky can’t reconstruct earlier activity.');
    const eligible = canShareYear(view.totals, year, now);
    const share = eligible && canPostHere(request);
    // Posting is the disclosed command action. A private or settings request can never post directly.
    if (share && off === null && request.options.getBoolean('private') !== true) {
      return postCard(request, embed);
    }
    const other = year === current ? current - 1 : current;
    const note = [
      `**Only you can see this preview.** Counting since ${view.since} UTC. View the other year privately with \`/wrapped year:${other} private:true\`.`,
      first ? 'Wrapped is on. It counts your commands, controls and previews across Linky, including automatic previews on your posts. It keeps this and the previous UTC year. Managing Wrapped never counts.' : '',
      share ? '**Share here** posts the card below to this channel. Everyone here can see who shared it and your counts across Linky. Use **Remove card** to take it down.'
        : eligible ? `To share, preview with \`/wrapped year:${year} private:true\` in a server channel where you and Linky can post. Then choose **Share here**.`
          : year === current ? 'You can share a recap with activity in December and throughout the following year.' : '',
    ].filter(Boolean).join('\n');
    await this.offer(request, 'stop', embed, note, share ? year : undefined);
  }

  private async save(request: Request, choice: 'off' | 'restart' | 'delete'): Promise<void> {
    const id = request.user.id;
    this.inFlight.add(id);
    try {
      // Reserve the change synchronously, before a simultaneous /fix can create a new record.
      const restart = choice === 'restart';
      const saving = (async () => {
        try { return await (restart ? this.account.enable(id) : this.account.stop(id)); }
        catch { return false; }
      })();
      let saved: boolean;
      try { await request.deferReply({ flags: MessageFlags.Ephemeral }); }
      finally { saved = await saving; }
      const result = !saved ? card('Could not verify the change',
        `Until confirmed, use \`skip_wrapped:true\` on fixes. Retry \`/wrapped off:true\` to stay off or [contact the operator](${SUPPORT}).`)
        : restart ? card('Wrapped is on again', `Counting starts fresh now. Open ${PRIVATE_VIEW} to see your private recap.`)
          : card('Personal Wrapped is off', [
            choice === 'delete' ? 'Your start date and both years of counts have been deleted. Anonymous totals and shared cards stay intact.' : '',
            `Only your encrypted off preference remains. Open ${PRIVATE_VIEW} to restart, or contact the operator to remove the preference.`,
          ].filter(Boolean).join(' '));
      await request.editReply(message(result, [privacy()]));
    } finally { this.inFlight.delete(id); }
  }

  async press(request: ButtonInteraction): Promise<boolean> {
    const { customId } = request;
    if (!customId?.startsWith(PREFIX)) return false;
    if (customId === REMOVE_CARD) { await removeCard(request); return true; }
    const id = request.user.id;
    const entry = this.pending.get(id);
    const now = this.now();
    const cancel = entry?.stage === 'confirm' && customId === `${PREFIX}cancel:${entry.nonce}`;
    const share = entry?.preview && customId === `${PREFIX}share:${entry.nonce}`;
    if (!entry || now >= entry.expires || request.channelId !== entry.channelId || request.guildId !== entry.guildId ||
        (!cancel && !share && customId !== `${PREFIX}${entry.stage}:${entry.nonce}`)) {
      await reply(request, card('Control expired', `Run ${PRIVATE_VIEW} to get fresh controls for your account.`));
      return true;
    }

    this.revoke(id); // Consume every alternative before the first await.
    const view = this.view(id, entry.preview?.year ?? new Date(now).getUTCFullYear());
    if (view.status === 'unavailable') await unavailable(request);
    else if (cancel) await reply(request, card('Nothing changed', 'No counts were deleted.'));
    else if (entry.stage === 'restart' && view.status === 'stopped') await this.save(request, 'restart');
    else if (entry.stage === 'restart' || view.status !== 'active') await reply(request, card('Control expired', `Open ${PRIVATE_VIEW} again.`));
    else if (share && entry.preview) {
      if (canShareYear(view.totals, entry.preview.year, now)) await postCard(request, entry.preview.card);
      else await reply(request, card('Sharing unavailable', `Open ${PRIVATE_VIEW} for a fresh preview.`));
    } else if (entry.stage === 'stop') await this.confirm(request);
    else await this.save(request, 'delete');
    return true;
  }
}
