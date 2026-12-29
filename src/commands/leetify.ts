import { ActionRowBuilder, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, InteractionContextType, MessageFlags,
  PermissionFlagsBits, SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import type { LeetifyKeys } from '../services/LeetifyKeys';

const GUIDE = 'https://github.com/LLRHook/linky/blob/main/docs/leetify-setup.md';
const REMOVE = 'linky:leetify:remove';
/** The Add key button and key form of panels sent before key entry ended. */
const RETIRED = ['linky:leetify:add', 'linky:leetify:form'];

export const data = new SlashCommandBuilder()
  .setName('leetify').setDescription('See whether Leetify match cards are on here, or remove this server\'s saved key.')
  .setContexts(InteractionContextType.Guild).setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

type LeetifyInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

async function allowed(interaction: LeetifyInteraction): Promise<string | null> {
  if (interaction.guildId && interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return interaction.guildId;
  await interaction.reply({ content: 'Use /leetify in a server where you have Manage Server permission.',
    flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  return null;
}

function panel(own: boolean, operator: boolean, notice?: string) {
  return { content: [
    ...(notice ? [`**${notice}**`] : []),
    own ? 'Leetify match cards are on, using this server\'s key.'
      : operator ? 'Leetify match cards are on, using the bot operator\'s key.'
        : 'Leetify match cards are off. Shared match links stay as they are.',
    'Linky does not accept API keys through Discord.',
    ...(own ? ['This server\'s key was saved earlier. Only Leetify receives it. Linky never shows it, and deletes it when you remove it or remove Linky.'] : []),
  ].join('\n\n'), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...(own ? [new ButtonBuilder().setStyle(ButtonStyle.Danger).setLabel('Remove key').setCustomId(REMOVE)] : []),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Guide').setURL(GUIDE),
  )], allowedMentions: { parse: [] } };
}

export async function execute(interaction: ChatInputCommandInteraction, keys: LeetifyKeys,
  operatorKey: (guildId: string) => boolean): Promise<void> {
  const guildId = await allowed(interaction);
  if (guildId) await interaction.reply({ ...panel(Boolean(keys.get(guildId)), operatorKey(guildId)), flags: MessageFlags.Ephemeral });
}

/** Remove key deletes a saved key after a fresh permission check. Old Add buttons and key forms are refused for everyone. */
export async function handleLeetify(interaction: ButtonInteraction | ModalSubmitInteraction, keys: LeetifyKeys,
  operatorKey: (guildId: string) => boolean): Promise<boolean> {
  if (RETIRED.includes(interaction.customId)) {
    // Discord's Developer Policy forbids asking for credentials, so a submitted key is never read.
    await interaction.reply({ content: 'Linky no longer accepts API keys through Discord. Nothing was saved or sent to Leetify.',
      flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return true;
  }
  if (interaction.customId !== REMOVE) return false;
  const guildId = await allowed(interaction);
  if (!guildId) return true;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const answer = (notice: string) => interaction.editReply(panel(Boolean(keys.get(guildId)), operatorKey(guildId), notice));
  try { await keys.remove(guildId); }
  catch (error) { await answer('The change could not be saved. Nothing changed; try again later.'); throw error; }
  await answer('Key removed.');
  return true;
}
