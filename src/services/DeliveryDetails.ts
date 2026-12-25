import { MessageFlags, type ButtonInteraction } from 'discord.js';

export const DELIVERY_DETAILS_PREFIX = 'linky:details:';

/** Posts from earlier versions keep their Details button; clicking it answers privately. */
export async function handleDeliveryDetails(interaction: ButtonInteraction): Promise<boolean> {
  if (!interaction.customId.startsWith(DELIVERY_DETAILS_PREFIX)) return false;
  await interaction.reply({ content: 'Delivery details are no longer shown in Discord.',
    flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  return true;
}
