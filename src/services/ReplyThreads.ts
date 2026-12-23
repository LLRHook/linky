import { ComponentType, MessageFlags, MessageType, PermissionFlagsBits,
  type ButtonInteraction, type ThreadChannel } from 'discord.js';

export interface ReplyCleanupTarget { guildId: string; channelId: string; threadId: string }
// Marks the reply pages earlier versions copied into a thread; ordinary reposts and manual outputs never use it.
export const REPLY_PAGE_MARKER = 1795541460;
const CLEANUP_DONE_CODES = [10003, 10008, 50001, 50013, 50021, 50083, 160005];
const RETIRED = 'Linky no longer opens reply threads. When this server has them on, new posts show the top comment instead.';
const code = (error: unknown) => (error as { code?: number } | null)?.code;

/** Earlier versions copied replies into public threads. Nothing creates one now; this removes those that remain. */
export class ReplyThreads {
  constructor(private readonly options: {
    botUserId: () => string;
    fetchThread: (id: string) => Promise<ThreadChannel | null>;
    /** Parents that had a thread, including those whose thread flag Discord cleared. */
    history: ReadonlySet<string>;
  }) {}

  /** An earlier version opened a replies thread under this message. */
  hasThread(id: string): boolean { return this.options.history.has(id); }
  needsCleanup(id: string, parent: { hasThread?: boolean } | null): boolean {
    return !parent || Boolean(parent.hasThread) || this.hasThread(id);
  }

  /** Buttons on posts from earlier versions explain themselves privately. */
  async handle(interaction: ButtonInteraction): Promise<boolean> {
    if (!/^linky:(?:yt:)?replies:/.test(interaction.customId)) return false;
    await interaction.reply({ content: RETIRED, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return true;
  }

  /** Delete only marked reply pages. Terminal Discord errors never block parent removal. */
  async cleanup(target: ReplyCleanupTarget): Promise<void> {
    const id = target.threadId;
    const step = async <T>(run: () => Promise<T>): Promise<T | undefined> => {
      try { return await run(); }
      catch (error) { if (!CLEANUP_DONE_CODES.includes(code(error) ?? 0)) throw error; return undefined; }
    };
    const thread = await step(() => this.options.fetchThread(id));
    if (!thread || thread.guildId !== target.guildId || thread.parentId !== target.channelId || thread.ownerId !== this.options.botUserId()) return;
    if (thread.name === 'Replies removed' && thread.archived) return;
    if (thread.archived && !thread.locked) await step(() => thread.setArchived(false));
    let after = id;
    for (;;) {
      const messages = await step(() => thread.messages.fetch({ limit: 100, after }));
      if (!messages?.size) break;
      const own = [...messages.values()].filter(message => message.author.id === this.options.botUserId() &&
        [MessageType.Default, MessageType.Reply].includes(message.type) && message.components?.some(component => {
          const value = 'toJSON' in component ? component.toJSON() : component;
          return value.type === ComponentType.Container && value.id === REPLY_PAGE_MARKER;
        }));
      const recent = own.filter(message => message.createdTimestamp > Date.now() - 14 * 86400_000);
      if (recent.length >= 2 && thread.permissionsFor(this.options.botUserId())?.has(PermissionFlagsBits.ManageMessages)) {
        // A missing/forbidden/system message in the batch must not strand the other pages.
        try { await thread.bulkDelete(recent); }
        catch (error) {
          if (!CLEANUP_DONE_CODES.includes(code(error) ?? 0)) throw error;
          for (const message of recent) await step(() => message.delete());
        }
      } else for (const message of recent) await step(() => message.delete());
      for (const message of own.filter(message => !recent.includes(message))) await step(() => message.delete());
      if (messages.size < 100) break;
      // Discord returns newest first even with after; advance from the greatest snowflake.
      const next = [...messages.keys()].reduce((a, b) => BigInt(a) > BigInt(b) ? a : b);
      if (next === after) break;
      after = next;
    }
    await step(() => thread.setName('Replies removed'));
    await step(() => thread.setArchived(true));
  }
}
