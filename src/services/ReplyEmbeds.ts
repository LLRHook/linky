import { MessageFlags, PermissionFlagsBits, type Message } from 'discord.js';
import { mapLinks } from './LinkTokens';
import { canCopy, sourceVersion } from './RepostEligibility';

/** Suppression hides every embed, including unrelated or deliberately hidden links. */
export function singleSourceLink(content: string): boolean {
  let links = 0;
  const remainder = mapLinks(content, () => { links++; return ''; });
  return links === 1 && !/\bwww\./i.test(remainder);
}

/** Optional, one-shot cleanup after delivery. Discord failures must never roll back the reply. */
export async function hideReplySourceEmbeds(source: Message, replacement: Message, version: string,
  enabled: () => boolean, suppress: (source: Message, replacementId: string) => Promise<boolean>): Promise<void> {
  try {
    const member = await source.guild!.members.fetchMe({ force: true });
    const channel = await source.guild!.channels.fetch(source.channelId, { force: true });
    const reply = await replacement.fetch(true);
    const current = await source.fetch(true);
    if (!enabled() || !channel || channel.id !== source.channelId || channel.guildId !== source.guildId ||
      reply.id !== replacement.id || reply.channelId !== source.channelId || reply.guildId !== source.guildId ||
      reply.author.id !== member.id || reply.reference?.messageId !== source.id ||
      current.id !== source.id || current.guildId !== source.guildId || current.channelId !== source.channelId ||
      current.author.id !== source.author.id || !canCopy(current) || !singleSourceLink(current.content) ||
      current.flags.has(MessageFlags.SuppressEmbeds) || sourceVersion(current) !== version ||
      !channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageMessages,
        channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages])) return;
    await suppress(current, replacement.id);
  } catch { /* Missing source/reply, changed access or failed edit: keep ordinary Reply delivery. No retry. */ }
}
