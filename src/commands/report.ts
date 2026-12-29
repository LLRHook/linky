import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ActionRowBuilder, ApplicationCommandType, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, ContextMenuCommandBuilder,
  FileUploadBuilder, InteractionContextType, LabelBuilder, MessageFlags, MessageReferenceType, ModalBuilder, RadioGroupBuilder, SlashCommandBuilder, TextInputBuilder,
  TextInputStyle, type Attachment, type ButtonInteraction, type ChatInputCommandInteraction, type Message, type MessageContextMenuCommandInteraction,
  type ModalSubmitInteraction } from 'discord.js';
import type { ReportedAttempt } from '../services/DeliveryDiagnostics';
import { strictHttpsUrl } from '../services/LinkTokens';
import { REPORT_RETENTION_DAYS, type MessageCopy, type NoteReference, type ReportDetails, type ReportExtra, type ReportImage, type ReportKind,
  type ReportStore } from '../services/ReportStore';

const PREFIX = 'linky:report:', LIFETIME = 15 * 60_000, MAX_COPY = 20_000;
const MAX_IMAGES = 3, MAX_IMAGE_BYTES = 8 * 1024 * 1024, MAX_DOWNLOADS = 3;
const DEVICES = ['Computer', 'iPhone or iPad', 'Android'];
const VERSION = (JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string }).version;

export const REPORT_COMMAND = 'Report to Linky';
const contexts = [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel] as const;
const installs = [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall] as const;
export const data = new SlashCommandBuilder().setName('report').setDescription('Tell the Linky operator about a problem.')
  .setIntegrationTypes(...installs).setContexts(...contexts);
export const contextData = new ContextMenuCommandBuilder().setName(REPORT_COMMAND).setType(ApplicationCommandType.Message)
  .setIntegrationTypes(...installs).setContexts(...contexts);

// Preserve the stored format for older reports, but never copy generated cards or a quoted message.
function copyMessage(message: Message): MessageCopy {
  const copy: MessageCopy = { type: message.type, content: message.content, embeds: [], components: [],
    attachments: [...message.attachments.values()].map(({ name, contentType, size }) => ({ name, type: contentType, size })) };
  return JSON.stringify(copy).length <= MAX_COPY ? copy : { ...copy, content: message.content.slice(0, 8_000), attachments: [], cut: true };
}

function reportDetails(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction): ReportDetails {
  const base = { guildId: interaction.guildId, channelId: interaction.channelId, links: [], version: VERSION };
  if (!interaction.isMessageContextMenuCommand()) return base;
  const message = interaction.targetMessage;
  const fromLinky = message.author.id === interaction.client.user.id;
  const target = { ...base, messageId: message.id, fromLinky };
  // Even a Linky-authored repost may contain someone else's words or a reply excerpt.
  if (!interaction.guildId || fromLinky || message.author.id !== interaction.user.id ||
      message.reference?.type === MessageReferenceType.Forward || message.flags?.has(MessageFlags.HasSnapshot) ||
      message.messageSnapshots?.size) return target;
  const links = message.content.match(/https?:\/\/[^\s<>|()\[\]]+/g) ?? [];
  return { ...target, links: [...new Set(links)].filter(link => link.length <= 512).slice(0, 5), message: copyMessage(message) };
}

/** By its first bytes: screenshots are only stored for the operator, never decoded or posted here. */
function imageExtension(bytes: Buffer): ReportImage['extension'] | undefined {
  const start = bytes.toString('latin1', 0, 12);
  return start.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : start.startsWith('\xff\xd8\xff') ? 'jpg' : /^RIFF.{4}WEBP$/s.test(start) ? 'webp' : undefined;
}

async function downloadImage({ url, size }: Attachment, get: typeof fetch): Promise<ReportImage | undefined> {
  const host = strictHttpsUrl(url)?.hostname;
  if (size > MAX_IMAGE_BYTES || host !== 'cdn.discordapp.com' && host !== 'media.discordapp.net') return;
  try {
    const response = await get(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.body) return;
    const chunks: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of response.body) {
      if ((length += chunk.byteLength) > MAX_IMAGE_BYTES) return;
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks), extension = imageExtension(bytes);
    return extension && { bytes, extension };
  } catch { return; }
}

interface AttemptTarget { id: string; channelId: string; command?: { id: string; userId: string } }
interface OpenReport {
  reporterId: string; details: ReportDetails; target?: AttemptTarget; expires: number; timer: NodeJS.Timeout;
  kind?: ReportKind; saved?: NoteReference;
}
export interface ReportOptions { attempts?: (message: AttemptTarget) => ReportedAttempt[]; fetch?: typeof fetch; now?: () => number }

const button = (id: string, action: string, label: string) =>
  new ButtonBuilder().setCustomId(`${PREFIX}${action}:${id}`).setLabel(label).setStyle(ButtonStyle.Secondary);
const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const answer = (content: string, ...components: ActionRowBuilder<ButtonBuilder>[]) => ({ content, components, allowedMentions: { parse: [] } });
const EXPIRED = 'This expired. If you already sent the report, it was kept. Otherwise please start again.', FAILED = 'Your report could not be saved. Please try again later.';
const REFUSED = { 'person-limit': 'You have sent five reports in the last day. Please try again tomorrow.',
  full: 'Too many reports are waiting right now. Please try again later.' };

/** One tap sends a report about a message; the form is optional. /report has no message, so there the form is the report. */
export class ReportForms {
  private readonly open = new Map<string, OpenReport>();
  private readonly now: () => number;
  private downloads = 0;

  constructor(private readonly store: ReportStore, private readonly options: ReportOptions = {}) { this.now = options.now ?? Date.now; }

  async show(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction): Promise<void> {
    const details = reportDetails(interaction), id = interaction.id;
    const message = interaction.isMessageContextMenuCommand() ? interaction.targetMessage : undefined;
    const metadata = details.fromLinky && message?.interactionMetadata;
    const target = message && { id: message.id, channelId: message.channelId,
      ...(metadata && { command: { id: metadata.id, userId: metadata.user.id } }) };
    const disclosure = details.messageId
      ? `Tapping a choice sends the message ID and delivery details${details.message ? ' plus your message text, links and attachment names (no cards or attached files)' : ' without message content or links'}.`
      : 'Submitting the form sends what you write next and any screenshots.';
    for (const [key, report] of this.open) if (report.expires <= this.now() || this.open.size >= 500 || key === id) this.close(key);
    const timer = setTimeout(() => this.open.delete(id), LIFETIME).unref();
    this.open.set(id, { reporterId: interaction.user.id, details, target, expires: this.now() + LIFETIME, timer });
    try {
      await interaction.reply({ flags: MessageFlags.Ephemeral, ...answer(`**What went wrong?**\n${disclosure}\n` +
        'The operator receives your account, channel and any server ID. Automated coding tools may send reports to AI providers. ' +
        `Reports expire after ${REPORT_RETENTION_DAYS} days and are removed at cleanup. Only share material you can disclose. Keep private data and credentials out.\n` +
        'For violations, abuse, or data requests, email the hosted operator at victor.n.ivanov@gmail.com. [Privacy](<https://linkybot.dev/privacy>)',
      row(button(id, 'broken', 'It didn\'t work'), button(id, 'looks-wrong', 'It looks wrong'))) });
    } catch (error) { this.close(id); throw error; }
  }

  async press(interaction: ButtonInteraction): Promise<boolean> {
    const [action, id] = this.parse(interaction.customId);
    if (!['broken', 'looks-wrong', 'more'].includes(action)) return false;
    const report = this.find(id, interaction.user.id);
    if (!report) { await interaction.update(answer(EXPIRED)); return true; }
    if (action === 'more' && !report.saved) { await interaction.update(answer(EXPIRED)); return true; }
    report.timer.refresh();
    report.expires = this.now() + LIFETIME;
    if (action !== 'more' && report.kind && report.details.messageId) { await interaction.deferUpdate(); return true; }
    if (action === 'broken' || action === 'looks-wrong') report.kind = action;
    if (action === 'more' || !report.details.messageId) { await interaction.showModal(this.form(id, report)); return true; }
    await interaction.deferUpdate();
    try {
      const result = await this.store.add({ ...report.details, attempts: report.target && this.options.attempts?.(report.target) }, interaction.user.id, report.kind!);
      if (result.outcome === 'saved') {
        report.saved = result.reference;
        delete report.details.message;
        delete report.target;
      } else this.close(id);
      await interaction.editReply(result.outcome === 'saved'
        ? answer(`Thanks, we'll look into it. Report ID: ${result.reference.reportId}`, row(button(id, 'more', 'Add details'))) : answer(REFUSED[result.outcome]));
    } catch (error) { this.close(id); await interaction.editReply(answer(FAILED)); throw error; }
    return true;
  }

  async submit(interaction: ModalSubmitInteraction): Promise<boolean> {
    const [action, id] = this.parse(interaction.customId);
    if (action !== 'form') return false;
    await interaction.deferUpdate();
    const report = this.find(id, interaction.user.id);
    if (!report?.kind || (report.details.messageId && !report.saved)) { await interaction.editReply(answer(EXPIRED)); return true; }
    this.close(id);
    try {
      const { fields } = interaction, files = [...fields.getUploadedFiles('images')?.values() ?? []].slice(0, MAX_IMAGES);
      const images = await this.download(files), link = fields.getTextInputValue('link').trim(), text = fields.getTextInputValue('text').trim();
      const device = fields.getRadioGroup('device');
      const extra: ReportExtra = { ...(text ? { text } : {}), ...(link && link !== report.details.links[0] ? { link } : {}), ...(device ? { device } : {}), images };
      const lost = (kept: number) => files.length > kept ? ' Some screenshots could not be saved.' : '';
      if (report.saved) {
        const added = await this.store.describe(report.saved, extra);
        await interaction.editReply(answer(added ? `Thanks, your details were added.${lost(added.images)} Report ID: ${report.saved.reportId}`
          : 'This report was already handled. Please send a new one if the problem is still there.'));
      } else {
        const result = await this.store.add(report.details, interaction.user.id, report.kind, extra);
        await interaction.editReply(answer(result.outcome === 'saved' ? `Thanks, we'll look into it.${lost(result.images)} Report ID: ${result.reference.reportId}` : REFUSED[result.outcome]));
      }
    } catch (error) { await interaction.editReply(answer(FAILED)); throw error; }
    return true;
  }

  private parse(customId: string): string[] { return customId.startsWith(PREFIX) ? customId.slice(PREFIX.length).split(':') : []; }

  private close(id: string): void {
    clearTimeout(this.open.get(id)?.timer);
    this.open.delete(id);
  }

  private find(id: string, userId: string): OpenReport | undefined {
    const report = this.open.get(id);
    return report && report.reporterId === userId && report.expires > this.now() ? report : undefined;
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
      new LabelBuilder().setLabel('Screenshots').setDescription(`Up to ${MAX_IMAGES}, 8 MB each. Remove private details. The operator and AI tools may see them.`)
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
