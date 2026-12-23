import { MessageFlags, MessageFlagsBitField, MessageType, type Guild, type GuildMember, type Message } from 'discord.js';
import { isSpoiler } from './RepostAttachments';

export function bypassLinky(content: string): boolean {
  return /(?:^|\s)!nolinky(?=\s|$)/i.test(content);
}

export function canCopy(message: Message): boolean {
  return !message.partial &&
    !message.author.bot && !message.webhookId &&
    (message.type === MessageType.Default || message.type === MessageType.Reply) &&
    !message.poll && !message.pinned && !message.hasThread &&
    message.stickers.size === 0 && message.components.length === 0 &&
    message.messageSnapshots.size === 0 &&
    !message.flags.has(MessageFlags.IsVoiceMessage) &&
    !message.flags.has(MessageFlags.Crossposted) &&
    !message.flags.has(MessageFlags.IsCrosspost) &&
    !message.attachments.some((attachment) => attachment.ephemeral);
}

export function sourceVersion(message: Message): string {
  // Exclude the SDK's link-warning metadata only from this comparison. Neither
  // message's actual flags are changed, and all other flags remain guarded.
  const flags = message.flags.bitfield;
  const comparisonFlags = flags - (flags & MessageFlags.ShouldShowLinkNotDiscordWarning);
  return JSON.stringify({
    content: message.content,
    editedTimestamp: message.editedTimestamp,
    flags: comparisonFlags,
    reference: message.reference,
    attachments: message.attachments.map((attachment) => [
      attachment.id, attachment.name, attachment.size, attachment.description, isSpoiler(attachment),
    ]),
  });
}

/**
 * Names of the source fields, flags and copy guards that differ from the captured version, for logs.
 * Never values: message text, attachment names and references stay out of the log.
 */
export function sourceChanges(message: Message, version: string): string[] {
  const before = JSON.parse(version) as Record<string, unknown>, after = JSON.parse(sourceVersion(message)) as Record<string, unknown>;
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(field => field !== 'flags' && JSON.stringify(before[field]) !== JSON.stringify(after[field]));
  const previous = new MessageFlagsBitField(Number(before.flags)), current = new MessageFlagsBitField(Number(after.flags));
  const flags = [...current.toArray().filter(flag => !previous.has(flag)).map(flag => `flag-added:${flag}`),
    ...previous.toArray().filter(flag => !current.has(flag)).map(flag => `flag-removed:${flag}`)];
  // Bits this discord.js version cannot name still count as a change.
  if (before.flags !== after.flags && !flags.length) flags.push('flags');
  const guard = canCopy(message) ? [] : [message.hasThread ? 'has-thread' : message.pinned ? 'pinned' : 'not-copyable'];
  return [...changed, ...flags, ...guard];
}

export type RoleExclusion = 'allowed' | 'excluded' | 'absent' | 'unknown';

/** Only a member from the current Gateway event is fresh enough to skip the initial REST check.
 * Cached members from old messages, edits and catch-up are not membership evidence. A destructive
 * replacement always calls this again without gatewayMember, after its last ownership write.
 */
export async function roleExclusion(guild: Guild | null | undefined, userId: string,
  excludedRoleIds: readonly string[] | undefined, gatewayMember?: GuildMember | null): Promise<RoleExclusion> {
  if (!excludedRoleIds?.length) return 'allowed';
  if (!guild) return 'unknown';
  const verified = (member: GuildMember | null | undefined): member is GuildMember =>
    Boolean(member && member.id === userId && member.guild?.id === guild.id && member.partial === false && typeof member.roles?.cache?.has === 'function');
  let member = gatewayMember;
  if (!verified(member)) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      member = await Promise.race([
        guild.members.fetch({ user: userId, force: true, cache: false }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5_000); timer.unref(); }),
      ]);
    } catch (err) {
      return typeof err === 'object' && err !== null && 'code' in err && err.code === 10007 ? 'absent' : 'unknown';
    }
    finally { clearTimeout(timer); }
  }
  if (!verified(member)) return 'unknown';
  // GuildMemberRoleManager.cache contains only existing roles from this guild. Deleted IDs never
  // match another member, and this does not use role names or cross-guild membership.
  return excludedRoleIds.some(id => member.roles.cache.has(id)) ? 'excluded' : 'allowed';
}
