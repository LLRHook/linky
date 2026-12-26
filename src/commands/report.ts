import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ActionRowBuilder, ApplicationCommandType, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, ComponentType, ContextMenuCommandBuilder,
  FileUploadBuilder, InteractionContextType, LabelBuilder, MessageFlags, ModalBuilder, RadioGroupBuilder, SlashCommandBuilder, TextInputBuilder,
  TextInputStyle, type Attachment, type ButtonInteraction, type ChatInputCommandInteraction, type Message, type MessageContextMenuCommandInteraction,
  type ModalSubmitInteraction } from 'discord.js';
import type { ArchivedDelivery } from '../services/DeliveryArchive';
import { strictHttpsUrl } from '../services/LinkTokens';
import { REPORT_RETENTION_DAYS, type MessageCopy, type NoteReference, type ReportDetails, type ReportExtra, type ReportImage, type ReportKind,
  type ReportStore } from '../services/ReportStore';
import { staticImageMagic, type StaticImageMime } from '../services/VideoAttachment';

const PREFIX = 'linky:report:', LIFETIME = 15 * 60_000, MAX_COPY = 20_000;
const MAX_IMAGES = 3, MAX_IMAGE_BYTES = 8 * 1024 * 1024, MAX_DOWNLOADS = 3;
const IMAGE_TYPES: Record<string, ReportImage['extension']> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const DEVICES = ['Computer', 'iPhone or iPad', 'Android'];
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

/** The message as Discord sent it, so the operator can see what the reporter saw. */
function copyMessage(message: Message, text: string): MessageCopy {
  const attachments = [...message.attachments.values()].map(({ name, contentType, size }) => ({ name, type: contentType, size }));
  const copy = { content: message.content, embeds: message.embeds.map(embed => embed.toJSON()),
    components: message.components.map(component => component.toJSON()), attachments };
  return JSON.stringify(copy).length <= MAX_COPY ? copy : { content: text.slice(0, 8_000), embeds: [], components: [], attachments, cut: true };
}

export function reportDetails(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction,
  attempts: (message: Message) => ArchivedDelivery[] = () => []): ReportDetails {
  const base = { guildId: interaction.guildId, channelId: interaction.channelId, links: [], version: VERSION };
  if (!interaction.isMessageContextMenuCommand()) return base;
  const message = interaction.targetMessage, { text, links } = contents(message);
  return { ...base, messageId: message.id, fromLinky: message.author.id === interaction.client.user.id,
    links: [...new Set(links)].filter(link => link.length <= 512).slice(0, 5), message: copyMessage(message, text), attempts: attempts(message) };
}

async function downloadImage({ url, contentType, size }: Attachment, get: typeof fetch): Promise<ReportImage | undefined> {
  const type = contentType?.split(';')[0] ?? '', host = strictHttpsUrl(url)?.hostname;
  if (!Object.hasOwn(IMAGE_TYPES, type) || size > MAX_IMAGE_BYTES || host !== 'cdn.discordapp.com' && host !== 'media.discordapp.net') return;
  try {
    const response = await get(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.body) return;
    const chunks: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of response.body) {
      if ((length += chunk.byteLength) > MAX_IMAGE_BYTES) return;
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    return staticImageMagic(bytes, type as StaticImageMime) ? { bytes, extension: IMAGE_TYPES[type] } : undefined;
  } catch { return; }
}

interface OpenReport { details: ReportDetails; expires: number; kind?: ReportKind; saved?: NoteReference }
export interface ReportOptions { attempts?: (message: Message) => ArchivedDelivery[]; fetch?: typeof fetch; now?: () => number }

const button = (id: string, action: string, label: string) =>
  new ButtonBuilder().setCustomId(`${PREFIX}${action}:${id}`).setLabel(label).setStyle(ButtonStyle.Secondary);
const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const answer = (content: string, ...components: ActionRowBuilder<ButtonBuilder>[]) => ({ content, components, allowedMentions: { parse: [] } });
const EXPIRED = 'This report expired. Please start again.', FAILED = 'Your report could not be saved. Please try again later.';
const REFUSED = { 'person-limit': 'You have sent five reports in the last day. Please try again tomorrow.',
  full: 'Too many reports are waiting right now. Please try again later.' };

/** One tap sends a report about a message; the form is optional. /report has no message, so there the form is the report. */
export class ReportForms {
  private readonly open = new Map<string, OpenReport>();
  private readonly now: () => number;
  private downloads = 0;

  constructor(private readonly store: ReportStore, private readonly options: ReportOptions = {}) { this.now = options.now ?? Date.now; }

  async show(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction): Promise<void> {
    for (const [id, report] of this.open) if (report.expires <= this.now() || this.open.size >= 500) this.open.delete(id);
    const details = reportDetails(interaction, this.options.attempts), id = interaction.id;
    this.open.set(id, { details, expires: this.now() + LIFETIME });
    await interaction.reply({ flags: MessageFlags.Ephemeral, ...answer(`**What went wrong?**\n-# Sends the Linky operator ` +
      `${details.messageId ? 'a copy of this message' : 'what you write next'}, with the server, channel and your account ID. ` +
      `Automated coding tools may read it. Deleted after ${REPORT_RETENTION_DAYS} days.`,
    row(button(id, 'broken', 'It didn\'t work'), button(id, 'looks-wrong', 'It looks wrong'))) });
  }

  async press(interaction: ButtonInteraction): Promise<boolean> {
    const [action, id] = this.parse(interaction.customId);
    if (!action) return false;
    const report = this.find(id);
    if (!report) { await interaction.update(answer(EXPIRED)); return true; }
    const again = report.kind !== undefined;
    if (action === 'broken' || action === 'looks-wrong') report.kind = action;
    if (action === 'more' || !report.details.messageId) { await interaction.showModal(this.form(id, report)); return true; }
    await interaction.deferUpdate();
    if (again) return true; // A double tap is one report.
    try {
      const result = await this.store.add(report.details, interaction.user.id, report.kind!);
      if (result.outcome === 'saved') report.saved = result.reference;
      await interaction.editReply(result.outcome === 'saved'
        ? answer('Thanks, we\'ll look into it.', row(button(id, 'more', 'Add details'))) : answer(REFUSED[result.outcome]));
    } catch (error) { await interaction.editReply(answer(FAILED)); throw error; }
    return true;
  }

  async submit(interaction: ModalSubmitInteraction): Promise<boolean> {
    const [action, id] = this.parse(interaction.customId);
    if (action !== 'form') return false;
    await interaction.deferUpdate();
    const report = this.find(id);
    if (!report?.kind) { await interaction.editReply(answer(EXPIRED)); return true; }
    this.open.delete(id);
    try {
      const { fields } = interaction, files = [...fields.getUploadedFiles('images')?.values() ?? []].slice(0, MAX_IMAGES);
      const images = await this.download(files), link = fields.getTextInputValue('link').trim(), text = fields.getTextInputValue('text').trim();
      const device = fields.getRadioGroup('device');
      const extra: ReportExtra = { ...(text ? { text } : {}), ...(link && link !== report.details.links[0] ? { link } : {}), ...(device ? { device } : {}), images };
      const lost = files.length > images.length ? ' Some screenshots could not be saved. Use PNG, JPEG or WebP files up to 8 MB.' : '';
      if (report.saved) {
        await interaction.editReply(answer(await this.store.describe(report.saved, extra)
          ? `Thanks, your details were added.${lost}` : 'This report was already handled. Please send a new one if the problem is still there.'));
      } else {
        const result = await this.store.add(report.details, interaction.user.id, report.kind, extra);
        await interaction.editReply(answer(result.outcome === 'saved' ? `Thanks, we'll look into it.${lost}` : REFUSED[result.outcome]));
      }
    } catch (error) { await interaction.editReply(answer(FAILED)); throw error; }
    return true;
  }

  private parse(customId: string): string[] { return customId.startsWith(PREFIX) ? customId.slice(PREFIX.length).split(':') : []; }

  private find(id: string): OpenReport | undefined {
    const report = this.open.get(id);
    return report && report.expires > this.now() ? report : undefined;
  }

  private form(id: string, { details }: OpenReport): ModalBuilder {
    const link = new TextInputBuilder().setCustomId('link').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(512);
    if (details.links[0]) link.setValue(details.links[0]);
    return new ModalBuilder().setCustomId(`${PREFIX}form:${id}`).setTitle('Report a problem').addLabelComponents(
      new LabelBuilder().setLabel('What happened?').setTextInputComponent(new TextInputBuilder().setCustomId('text')
        .setStyle(TextInputStyle.Paragraph).setRequired(!details.messageId).setMaxLength(1_000)),
      new LabelBuilder().setLabel('Which link?').setTextInputComponent(link),
      new LabelBuilder().setLabel('Where did you see it?').setRadioGroupComponent(new RadioGroupBuilder().setCustomId('device').setRequired(false)
        .setOptions(DEVICES.map(device => ({ label: device, value: device })))),
      new LabelBuilder().setLabel('Screenshots').setDescription(`Up to ${MAX_IMAGES}. Sent to the Linky operator.`)
        .setFileUploadComponent(new FileUploadBuilder().setCustomId('images').setRequired(false).setMinValues(0).setMaxValues(MAX_IMAGES)
          .setFileTypes('.png', '.jpg', '.jpeg', '.webp')));
  }

  /** Discord's links to uploads expire, so the files are kept. */
  private async download(files: Attachment[]): Promise<ReportImage[]> {
    if (!files.length || this.downloads >= MAX_DOWNLOADS) return [];
    this.downloads++;
    try { return (await Promise.all(files.map(file => downloadImage(file, this.options.fetch ?? fetch)))).filter(image => image !== undefined); }
    finally { this.downloads--; }
  }
}
