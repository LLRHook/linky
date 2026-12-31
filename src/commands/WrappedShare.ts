import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, InteractionContextType, InteractionType,
  MessageFlags, PermissionFlagsBits as P, type ButtonInteraction, type ChatInputCommandInteraction, type EmbedBuilder,
} from 'discord.js';

export const REMOVE_CARD = 'linky:wrapped:remove-card';
type Request = ChatInputCommandInteraction | ButtonInteraction;

/** Check on both the private preview and fresh share interaction. Fail closed on unknown access. */
export function canPostHere(request: Request): boolean {
  if (!request.guildId || !request.channelId || request.context !== InteractionContextType.Guild) return false;
  const send = !request.channel ? P.SendMessages | P.SendMessagesInThreads
    : request.channel.isThread() ? P.SendMessagesInThreads : P.SendMessages;
  if (!request.memberPermissions?.has(P.ViewChannel | send) ||
      !request.appPermissions?.has(P.ViewChannel | send | P.EmbedLinks)) return false;
  const owner = request.authorizingIntegrationOwners;
  return owner?.guildId === request.guildId ||
    (owner?.userId === request.user.id && request.memberPermissions.has(P.UseExternalApps));
}

async function privateNotice(request: Request, content: string): Promise<void> {
  const options = { content, flags: MessageFlags.Ephemeral as const, allowedMentions: { parse: [] as [] } };
  if (request.deferred || request.replied) await request.followUp(options);
  else await request.reply(options);
}

/** A disclosed command or a fresh preview button posts only the annual card, never its settings. */
export async function postCard(request: Request, preview: EmbedBuilder): Promise<void> {
  if (!canPostHere(request)) return privateNotice(request, 'I can’t share a card in this channel. Try `/wrapped private:true` in a server channel where you and Linky can post.');
  const remove = new ButtonBuilder().setCustomId(REMOVE_CARD).setLabel('Remove card').setStyle(ButtonStyle.Secondary);
  try {
    await request.reply({
      embeds: [preview], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(remove)],
      flags: MessageFlags.SuppressNotifications, allowedMentions: { parse: [], repliedUser: false },
    });
  } catch {
    // A transport error may follow a successful post. Never retry a public write.
    await privateNotice(request, 'I couldn’t confirm the share. Check this channel for the card before trying again.');
  }
}

/** Discord supplies ownership even after a restart. No public message IDs or owner list to maintain. */
export async function removeCard(request: ButtonInteraction): Promise<void> {
  const { message } = request;
  // User installs can have no cached guild on the message. The interaction and channel still bind the post.
  if (!request.guildId || !request.channelId || message.channelId !== request.channelId ||
      (message.guildId !== null && message.guildId !== request.guildId) ||
      message.author.id !== request.client.user.id || message.webhookId !== request.applicationId ||
      (message.interactionMetadata?.type !== InteractionType.MessageComponent &&
       message.interactionMetadata?.type !== InteractionType.ApplicationCommand) ||
      message.interactionMetadata.user.id !== request.user.id || message.flags.has(MessageFlags.Ephemeral)) {
    return privateNotice(request, 'Only the person who shared this card can remove it.');
  }
  try {
    await request.deferUpdate();
    await request.deleteReply();
  } catch {
    await privateNotice(request, 'I couldn’t confirm removal. If the card is still here, try again or ask a moderator for help.');
  }
}
