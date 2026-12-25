import { ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, type APIMessageTopLevelComponent, type ButtonInteraction } from 'discord.js';

const COPY_LINK_CUSTOM_ID = 'linky:copy-link';
const ORIGINAL_POST = 'Original post';

export function originalPostButton(url: string, index: number): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(index ? `${ORIGINAL_POST} ${index + 1}` : ORIGINAL_POST).setURL(url);
}

/** Icon only, so the row stays short. */
export function copyLinkButton(): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Secondary).setEmoji('🔗').setCustomId(COPY_LINK_CUSTOM_ID);
}

/** Bots cannot reach the clipboard: answer privately with only the links, read from the message's own Original post buttons. */
export async function handleCopyLink(interaction: ButtonInteraction): Promise<boolean> {
  if (interaction.customId !== COPY_LINK_CUSTOM_ID) return false;
  const urls = interaction.message.components.map(component => component.toJSON() as APIMessageTopLevelComponent)
    .flatMap(component => component.type === ComponentType.ActionRow ? component.components : [])
    .flatMap(button => button.type === ComponentType.Button && button.style === ButtonStyle.Link && button.label?.startsWith(ORIGINAL_POST) ? button.url : []);
  let content = '';
  // A link button holds up to 512 characters; never cut a link to fit the message.
  for (const url of urls) if (content.length + url.length < 2_000) content += (content && '\n') + url;
  await interaction.reply({ content: content || 'This post has no link to copy.',
    flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds, allowedMentions: { parse: [] } });
  return true;
}
