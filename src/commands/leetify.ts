import { ActionRowBuilder, ApplicationIntegrationType, ButtonBuilder, ButtonStyle, InteractionContextType, LabelBuilder, MessageFlags,
  ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder, TextInputStyle, type ButtonInteraction,
  type ChatInputCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { checkLeetifyKey, LEETIFY_KEY, type LeetifyKeys } from '../services/LeetifyKeys';

const KEY_PAGE = 'https://leetify.com/app/developer';
const GUIDE = 'https://github.com/LLRHook/linky/blob/main/docs/leetify-setup.md';
const ADD = 'linky:leetify:add', REMOVE = 'linky:leetify:remove', FORM = 'linky:leetify:form', FIELD = 'key';

export const data = new SlashCommandBuilder()
  .setName('leetify').setDescription('Turn on Leetify match cards in this server with your own free Leetify key.')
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
      : operator ? 'Leetify match cards are on, using the bot operator\'s key. You can add your own instead.'
        : 'Leetify match cards are off. Shared match links stay as they are until you add a key.',
    ...(own ? [] : ['1. Get a free key from Leetify.\n2. Press **Add key** and paste it.\n3. Share a match link.']),
    'Only Leetify receives the key. Linky never shows it again, and deletes it when you remove it or remove Linky.',
  ].join('\n\n'), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Get a free key').setURL(KEY_PAGE),
    new ButtonBuilder().setStyle(ButtonStyle.Primary).setLabel(own ? 'Replace key' : 'Add key').setCustomId(ADD),
    ...(own ? [new ButtonBuilder().setStyle(ButtonStyle.Danger).setLabel('Remove key').setCustomId(REMOVE)] : []),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Guide').setURL(GUIDE),
  )], allowedMentions: { parse: [] } };
}

export async function execute(interaction: ChatInputCommandInteraction, keys: LeetifyKeys,
  operatorKey: (guildId: string) => boolean): Promise<void> {
  const guildId = await allowed(interaction);
  if (guildId) await interaction.reply({ ...panel(Boolean(keys.get(guildId)), operatorKey(guildId)), flags: MessageFlags.Ephemeral });
}

/** The panel's buttons and its key form. Permission is checked again on every press. */
export async function handleLeetify(interaction: ButtonInteraction | ModalSubmitInteraction, keys: LeetifyKeys,
  operatorKey: (guildId: string) => boolean, check = checkLeetifyKey): Promise<boolean> {
  if (![ADD, REMOVE, FORM].includes(interaction.customId)) return false;
  const guildId = await allowed(interaction);
  if (!guildId) return true;
  if (interaction.isButton() && interaction.customId === ADD) {
    await interaction.showModal(new ModalBuilder().setCustomId(FORM).setTitle('Leetify key').addLabelComponents(new LabelBuilder()
      .setLabel('API key').setDescription('From leetify.com/app/developer')
      .setTextInputComponent(new TextInputBuilder().setCustomId(FIELD).setStyle(TextInputStyle.Short).setMinLength(16).setMaxLength(128))));
    return true;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const answer = (notice: string) => interaction.editReply(panel(Boolean(keys.get(guildId)), operatorKey(guildId), notice));
  const failed = 'The change could not be saved. Nothing changed; try again later.';
  if (interaction.isModalSubmit()) {
    const key = interaction.fields.getTextInputValue(FIELD).trim();
    const valid = LEETIFY_KEY.test(key) ? await check(key) : false;
    if (!valid) {
      await answer(valid === false ? 'Leetify did not accept that key. Copy it again from the key page.' : 'Leetify could not be reached. Try again in a minute.');
      return true;
    }
    try { await keys.set(guildId, key); } catch (error) { await answer(failed); throw error; }
    await answer('Key saved.');
  } else {
    try { await keys.remove(guildId); } catch (error) { await answer(failed); throw error; }
    await answer('Key removed.');
  }
  return true;
}
