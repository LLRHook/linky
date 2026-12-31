import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, EmbedBuilder,
  InteractionContextType, MessageFlags, SlashCommandBuilder,
  type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import type { WrappedAccount, WrappedView } from '../services/WrappedAccount';

const PREFIX = 'linky:wrapped:';
const PRIVACY = 'https://linkybot.dev/privacy#personal-wrapped';
const SUPPORT = 'https://linkybot.dev/privacy#your-choices-and-requests';
const TTL = 5 * 60_000;
const MAX_PENDING = 1_000;
const count = new Intl.NumberFormat('en-US').format;
type Stage = 'enable' | 'stop' | 'confirm';
type Pending = { stage: Stage; nonce: string; expires: number; timer: NodeJS.Timeout };
type Request = ChatInputCommandInteraction | ButtonInteraction;

export const data = new SlashCommandBuilder()
  .setName('wrapped')
  .setDescription('See your private year in review, start counting or delete your recap.')
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel)
  .addIntegerOption(option => option.setName('year').setDescription('This UTC year or the previous one.'));

function card(title: string, description: string): EmbedBuilder {
  return new EmbedBuilder().setColor(0x455bea).setTitle(title).setDescription(description);
}

function message(embed: EmbedBuilder, buttons: ButtonBuilder[] = []) {
  return {
    embeds: [embed], allowedMentions: { parse: [] as [] },
    components: buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [],
  };
}

async function reply(request: Request, embed: EmbedBuilder, buttons?: ButtonBuilder[]): Promise<void> {
  await request.reply({ ...message(embed, buttons), flags: MessageFlags.Ephemeral });
}

function privacy(): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Privacy details').setURL(PRIVACY);
}

function invitation(): EmbedBuilder {
  return card('Your year with Linky', [
    'Personal Wrapped is **off**. Choose **Start my Wrapped** to count future commands and controls wherever you use Linky. We’ll also count automatic previews on your posts and manual previews you request.',
    'Only you can open your recap. Managing `/wrapped` does not count toward it.',
  ].join('\n\n')).addFields(
    { name: 'What Linky keeps', value: 'An encrypted account reference, your opt-in date and counts for the current and previous UTC years. No links, platform history or message text.' },
    { name: 'You can stop anytime', value: 'Open `/wrapped` and choose **Stop & delete** to erase both years. Your choices never affect server features.' },
  );
}

function recap(view: Extract<WrappedView, { status: 'active' }>, year: number, current: number): EmbedBuilder {
  const { totals: t, since } = view;
  const other = year === current ? current - 1 : current;
  const embed = card(`Your ${year} Linky Wrapped`, [
    `**${year} UTC**${year === current ? ' · In progress' : ''} · Opted in on **${since} UTC**`,
    `See the other year with \`/wrapped year:${other}\`.`,
  ].join('\n'));
  if (!t) return embed.addFields({ name: `No recorded history for ${year} UTC`,
    value: 'This year came before you opted in. Your usage is unknown.' });

  const requests = t.slash + t.message + t.button + t.select + t.modal;
  const attempts = t.automatic + t.manual;
  const line = (label: string, value: number) => `**${count(value)}**  ${label}`;
  return embed.addFields(
    { name: `${count(requests)} ${requests === 1 ? 'request' : 'requests'}`, inline: true, value: [
      line('Slash commands', t.slash), line('Message actions', t.message), line('Buttons', t.button),
      line('Menus', t.select), line('Forms', t.modal),
    ].join('\n') },
    { name: `${count(attempts)} preview ${attempts === 1 ? 'attempt' : 'attempts'}`, inline: true, value: [
      line('Automatic', t.automatic), line('Manual', t.manual), '',
      `**${count(t.confirmed)}** of **${count(attempts)}** confirmed delivered`,
    ].join('\n') },
    { name: 'How to read this', value: [
      !requests && !attempts ? 'No activity was recorded while you were opted in this year.' : '',
      'One request can trigger several previews. Repeats and retries count. Excludes `/wrapped`.',
      'Counts can be incomplete during outages. Confirmed means Linky delivered a preview.',
    ].filter(Boolean).join(' ') },
  );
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

  private async offer(request: Request, stage: Stage, embed: EmbedBuilder): Promise<void> {
    const id = request.user.id;
    if (this.pending.size >= MAX_PENDING) this.revoke(this.pending.keys().next().value!);
    const nonce = randomBytes(16).toString('base64url');
    const timer = setTimeout(() => this.revoke(id), TTL).unref();
    const action = (name: Stage | 'cancel', label: string, style: ButtonStyle) =>
      new ButtonBuilder().setCustomId(`${PREFIX}${name}:${nonce}`).setLabel(label).setStyle(style);
    const buttons = stage === 'confirm'
      ? [action(stage, 'Confirm stop & delete', ButtonStyle.Danger), action('cancel', 'Cancel', ButtonStyle.Secondary)]
      : [stage === 'enable' ? action(stage, 'Start my Wrapped', ButtonStyle.Primary) :
        action(stage, 'Stop & delete', ButtonStyle.Danger), privacy()];
    this.pending.set(id, { stage, nonce, expires: this.now() + TTL, timer });
    try { await reply(request, embed.setFooter({ text: 'These controls expire in 5 minutes.' }), buttons); }
    catch (error) {
      if (this.pending.get(id)?.nonce === nonce) this.revoke(id);
      throw error;
    }
  }

  async show(request: ChatInputCommandInteraction): Promise<void> {
    const id = request.user.id;
    const current = new Date(this.now()).getUTCFullYear();
    const year = request.options.getInteger('year') ?? current;
    if (this.inFlight.has(id)) return reply(request, card('One moment', 'An update is already in progress. Try `/wrapped` again shortly.'));
    this.revoke(id);
    if (year !== current && year !== current - 1) return reply(request, card('Choose a different year',
      `Your recap is available for ${current - 1} and ${current} UTC.`));

    let view: WrappedView;
    try { view = this.account.view(id, year); }
    catch { view = { status: 'unavailable' }; }
    if (view.status === 'unavailable') return reply(request, card('Personal Wrapped is unavailable',
      `Could not load your recap. Other server features are unaffected. Try again later or [contact the operator](${SUPPORT}) for help with deletion.`), [privacy()]);
    if (view.status === 'inactive') return this.offer(request, 'enable', invitation());
    return this.offer(request, 'stop', recap(view, year, current));
  }

  async press(request: ButtonInteraction): Promise<boolean> {
    const { customId } = request;
    if (!customId?.startsWith(PREFIX)) return false;
    const id = request.user.id;
    const entry = this.pending.get(id);
    const cancel = entry?.stage === 'confirm' && customId === `${PREFIX}cancel:${entry.nonce}`;
    if (!entry || this.now() >= entry.expires || (!cancel && customId !== `${PREFIX}${entry.stage}:${entry.nonce}`)) {
      await reply(request, card('Control expired', 'Run `/wrapped` to get fresh controls for your account.'));
      return true;
    }

    // A click consumes both options before the first await, including on Discord failures.
    this.revoke(id);
    const year = new Date(this.now()).getUTCFullYear();
    if (cancel) {
      await reply(request, card('Nothing changed', 'Your recap is still on.'));
    } else if (entry.stage === 'stop') {
      await this.offer(request, 'confirm', card('Stop counting and delete your recap?',
        `This permanently erases your opt-in and all personal counts for ${year - 1} and ${year} UTC. Anonymous totals stay intact. If you join again, you’ll start fresh.`));
    } else {
      this.inFlight.add(id);
      try {
        await request.deferReply({ flags: MessageFlags.Ephemeral });
        const start = entry.stage === 'enable';
        let saved = false;
        try { saved = await (start ? this.account.enable(id) : this.account.remove(id)); }
        catch { /* Never acknowledge an unconfirmed write. */ }
        const result = !saved ? card(`Could not verify ${start ? 'opt-in' : 'deletion'}`,
          `Run \`/wrapped\` to check your status. If you still need help, [contact the operator](${SUPPORT}).`)
          : start ? card('Your Wrapped is now enabled', 'Counting starts now. Open `/wrapped` to see your recap or stop and delete it.')
          : card('Personal Wrapped is off', `Your opt-in and counts for ${year - 1} and ${year} UTC have been deleted. Anonymous totals stay intact.`);
        await request.editReply(message(result));
      } finally { this.inFlight.delete(id); }
    }
    return true;
  }
}
