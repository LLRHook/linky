import { Events, type Client, type Message } from 'discord.js';

/** The raw message fields a media check reads, from a Gateway packet or a fetched message. */
export type MediaMessage = { id?: unknown; channel_id?: unknown; author?: { id?: unknown }; components?: unknown };

/**
 * Discord fills an external gallery item's proxy address, type and size only after fetching it.
 * Subscribe before publishing, using the bot's existing connection; only the returned message ID can pass.
 * `refetch` reads the published message again when no matching update arrived in time.
 * `served`, when given, is asked first with the published message (and once more with a fresh read): an active check
 * that confirms media Discord has not yet marked loaded. The Gateway wait covers whatever time remains.
 */
export function watchMessageMedia(client: Client, channelId: string, matches: (value: MediaMessage) => boolean,
  { timeoutMs = 6000, served, failed }: {
    timeoutMs?: number;
    served?: (value: MediaMessage) => Promise<boolean>;
    failed?: (value: MediaMessage) => boolean;
  } = {}) {
  const ready = new Set<string>();
  const failedIds = new Set<string>();
  let closed = false;
  let target: string | undefined, resolve: ((value: boolean) => void) | undefined;
  const remember = (set: Set<string>, id: string) => {
    set.add(id);
    if (set.size > 16) set.delete(set.values().next().value!);
  };
  const listener = (packet: { t?: string; d?: MediaMessage }) => {
    const value = packet.d;
    if (!['MESSAGE_CREATE', 'MESSAGE_UPDATE'].includes(packet.t ?? '') || !value ||
      value.channel_id !== channelId || typeof value.id !== 'string' ||
      value.author?.id && value.author.id !== client.user?.id) return;
    if (matches(value)) {
      failedIds.delete(value.id);
      remember(ready, value.id);
      if (target === value.id) resolve?.(true);
    } else if (failed?.(value)) {
      remember(failedIds, value.id);
      if (target === value.id) resolve?.(false);
    }
  };
  client.on(Events.Raw, listener);
  const identity = (message: Message) => message.channelId === channelId && message.author.id === client.user?.id;
  const raw = (message: Message): MediaMessage => ({ components: message.components.map(component => component.toJSON()) });
  const inspect = (message: Message) => !closed && message.id === target && identity(message) && matches(raw(message));
  const isFailed = (message: Message) => Boolean(failed) && !closed && message.id === target && identity(message) && failed!(raw(message));
  const isServed = async (message: Message) => Boolean(served) && !closed && message.id === target && identity(message) &&
    await served!(raw(message)).catch(() => false) && !closed;
  return {
    async verify(message: Message, refetch: () => Promise<Message> = () => message.fetch(true)): Promise<boolean> {
      if (closed || !identity(message)) return false;
      target = message.id;
      const deadline = Date.now() + timeoutMs;
      if (ready.has(target) || inspect(message)) return true;
      if (failedIds.has(target) || isFailed(message)) return false;
      if (served) {
        // The publish response can precede Discord's proxy addresses; one fresh read is checked too. Served media
        // counts as ready for this message, as a matching Gateway update would, so a later check of it passes at once.
        let confirmed = await isServed(message);
        if (!confirmed && !failedIds.has(target)) {
          try {
            const fresh = await refetch();
            if (inspect(fresh)) { remember(ready, target); return true; }
            if (isFailed(fresh)) { remember(failedIds, target); return false; }
            confirmed = await isServed(fresh);
          } catch { /* the Gateway wait below still applies */ }
        }
        if (closed) return false;
        if (confirmed) remember(ready, target);
        if (ready.has(target)) return true;
        if (failedIds.has(target)) return false;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const observed = await new Promise<boolean>(done => {
          resolve = done;
          if (ready.has(message.id)) { done(true); return; }
          if (failedIds.has(message.id)) { done(false); return; }
          timer = setTimeout(() => done(false), Math.max(0, deadline - Date.now()));
        });
        if (closed) return false;
        if (observed) return true;
        if (failedIds.has(target)) return false;
        try { return inspect(await refetch()); } catch { return false; }
      } finally { clearTimeout(timer); resolve = undefined; }
    },
    close() { closed = true; client.off(Events.Raw, listener); resolve?.(false); resolve = undefined; ready.clear(); failedIds.clear(); },
  };
}

/** Gallery items anywhere in a message's top-level components or one container deep. */
export function galleryItems(components: unknown): { media?: Record<string, unknown> }[] {
  if (!Array.isArray(components)) return [];
  return components.flatMap((component: { type?: unknown; items?: unknown; components?: unknown } | null) => {
    if (!component || typeof component !== 'object') return [];
    if (component.type === 12) return Array.isArray(component.items) ? component.items : [];
    return component.type === 17 && Array.isArray(component.components)
      ? (component.components as { type?: unknown; items?: unknown }[])
        .flatMap(child => child?.type === 12 && Array.isArray(child.items) ? child.items : [])
      : [];
  });
}
