import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApplicationCommandType, ApplicationIntegrationType, ChannelType, ComponentType, ContextMenuCommandBuilder, InteractionContextType,
  LabelBuilder, MessageFlags, ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle, type ChatInputCommandInteraction,
  type Message, type MessageContextMenuCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { REPORT_RETENTION_DAYS, type Report, type ReportDetails, type ReportStore } from '../services/ReportStore';

const FORM = 'linky:report:', FIELD = 'note', FORM_LIFETIME = 15 * 60_000;
const VERSION = (JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string }).version;

export const REPORT_COMMAND = 'Report to Linky';
const contexts = [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel] as const;
const installs = [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall] as const;
export const data = new SlashCommandBuilder().setName('report').setDescription('Tell the Linky operator about a problem.')
  .setIntegrationTypes(...installs).setContexts(...contexts);
export const contextData = new ContextMenuCommandBuilder().setName(REPORT_COMMAND).setType(ApplicationCommandType.Message)
  .setIntegrationTypes(...installs).setContexts(...contexts);

/** Every piece of text and every link in a message, in reading order. */
function contents(message: Message): { text: string; links: string[] } {
  const text = [message.content], links: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const part = value as Record<string, unknown>;
    if (part.type === ComponentType.TextDisplay && typeof part.content === 'string') text.push(part.content);
    if (part.type === ComponentType.Button && typeof part.url === 'string') links.push(part.url);
    visit(part.components);
  };
  for (const embed of message.embeds) {
    const { author, title, description, fields, footer, url } = embed.toJSON();
    text.push(...[author?.name, title, description, ...(fields ?? []).flatMap(field => [field.name, field.value]), footer?.text].filter(item => item !== undefined));
    if (url) links.push(url);
  }
  visit(message.components.map(component => component.toJSON()));
  const shown = text.filter(Boolean).join('\n');
  return { text: shown, links: [...links, ...shown.match(/https?:\/\/[^\s<>|()\[\]]+/g) ?? []] };
}

/** Another person's message contributes only its links; only Linky's own card is copied. */
export function reportDetails(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction): ReportDetails {
  const base = { guildId: interaction.guildId, channelId: interaction.channelId, links: [], version: VERSION };
  if (!interaction.isMessageContextMenuCommand()) return base;
  const message = interaction.targetMessage, fromLinky = message.author.id === interaction.client.user.id;
  const { text, links } = contents(message);
  return { ...base, messageId: message.id, fromLinky, links: [...new Set(links)].filter(link => link.length <= 512).slice(0, 5),
    ...(fromLinky && text ? { card: text.slice(0, 3_000) } : {}) };
}

/** One forum thread per new report, for an operator who set a forum channel. The saved file stays the record. */
async function postToForum(interaction: ModalSubmitInteraction, channelId: string, report: Report): Promise<void> {
  const channel = await interaction.client.channels.fetch(channelId);
  if (channel?.type !== ChannelType.GuildForum) throw new Error('The report channel is not a forum channel.');
  const [note] = report.notes;
  await channel.threads.create({ name: `${report.id} ${note.text || report.links[0] || 'Report'}`.replace(/\s+/g, ' ').slice(0, 100), message: {
    content: [note.text || '(no description)', ...report.links.map(link => `<${link}>`),
      `-# Server ${report.guildId ?? 'none'} · reporter ${note.reporterId} · Linky ${report.version}`].join('\n').slice(0, 2_000),
    ...(report.card ? { files: [{ name: 'card.txt', attachment: Buffer.from(report.card) }] } : {}),
    flags: MessageFlags.SuppressEmbeds, allowedMentions: { parse: [] } } });
}

export class ReportForms {
  private readonly open = new Map<string, { details: ReportDetails; expires: number }>();

  constructor(private readonly store: ReportStore, private readonly forumId?: string,
    private readonly onForumError: () => void = () => {}, private readonly now: () => number = Date.now) {}

  async show(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction): Promise<void> {
    for (const [id, form] of this.open) if (form.expires <= this.now() || this.open.size >= 500) this.open.delete(id);
    const details = reportDetails(interaction), selected = details.messageId !== undefined;
    this.open.set(interaction.id, { details, expires: this.now() + FORM_LIFETIME });
    const sent = !selected ? 'your description' : details.fromLinky ? 'your description, this post\'s links and what Linky\'s card shows' : 'your description and this message\'s links';
    await interaction.showModal(new ModalBuilder().setCustomId(FORM + interaction.id).setTitle('Report a problem')
      .addLabelComponents(new LabelBuilder().setLabel('What went wrong?')
        .setTextInputComponent(new TextInputBuilder().setCustomId(FIELD).setStyle(TextInputStyle.Paragraph).setRequired(!selected).setMaxLength(1_000)))
      .addTextDisplayComponents(text => text.setContent(`-# Sends the Linky operator ${sent}, with the server, channel, message and your account ID. ` +
        `Automated coding tools may read it. Deleted after ${REPORT_RETENTION_DAYS} days.`)));
  }

  async submit(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith(FORM)) return false;
    const id = interaction.customId.slice(FORM.length), form = this.open.get(id);
    this.open.delete(id);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const answer = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } });
    if (!form || form.expires <= this.now()) { await answer('This form expired. Please report it again.'); return true; }
    try {
      const result = await this.store.add(form.details, interaction.user.id, interaction.fields.getTextInputValue(FIELD).trim());
      await answer(result.outcome === 'saved' ? 'Thanks, your report was sent.'
        : result.outcome === 'merged' ? 'Thanks. This post was already reported, so your note was added.'
          : result.outcome === 'person-limit' ? 'You have sent five reports in the last day. Please try again tomorrow.'
            : 'Too many reports are waiting right now. Please try again later.');
      if (result.outcome === 'saved' && this.forumId) await postToForum(interaction, this.forumId, result.report).catch(this.onForumError);
    } catch (error) { await answer('Your report could not be saved. Please try again later.'); throw error; }
    return true;
  }
}
