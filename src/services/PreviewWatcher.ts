import type { APIEmbed, Client, Message } from 'discord.js';
import { inspectPreviews, type ExpectedPreview, type PreviewResult, type PublishedPreview } from './PreviewRecovery';

type PreviewMessage = Pick<Message, 'id' | 'channelId' | 'author'> & PublishedPreview;
export interface PreviewWatch {
  verify(message: PreviewMessage): Promise<PreviewResult>;
  close(): void;
}
export interface PreviewWatcherOptions {
  gatewayWaitMs?: number;
  reconcileTimeoutMs?: number;
  maxActive?: number;
}

/** Facebook's fixer often needs nine to ten seconds, so its successful previews were being cut off at ten. */
const MAX_GATEWAY_WAIT_MS = 15_000;
// Preserve the former send/reconcile boundary: 30 s lifetime + (maximum wait - former 4 s wait).
const WATCH_LIFETIME_MS = 30_000 + MAX_GATEWAY_WAIT_MS - 4_000;

function gatewayWaitMs(expected: readonly ExpectedPreview[]): number {
  const platforms = new Set(expected.map(item => item.platform));
  if (platforms.has('facebook')) return MAX_GATEWAY_WAIT_MS;
  if (platforms.has('x') || platforms.has('reddit') || platforms.has('twitch') || platforms.has('tiktok')) return 10_000;
  return platforms.has('instagram') ? 8_000 : 4_000;
}

/** One client listener, bounded subscriptions. Each attempt must be armed before publishing or editing. */
export class PreviewWatcher {
  private watches = new Set<(data: Record<string, unknown>) => void>();
  private disposers = new Set<() => void>();
  private closed = false;
  private readonly onRaw = (packet: { t?: string; d?: unknown }) => {
    if ((packet.t !== 'MESSAGE_CREATE' && packet.t !== 'MESSAGE_UPDATE') || !packet.d || typeof packet.d !== 'object') return;
    for (const watch of this.watches) watch(packet.d as Record<string, unknown>);
  };

  constructor(private client: Client, private options: PreviewWatcherOptions = {}) {
    client.on('raw', this.onRaw);
  }

  arm(channelId: string, expected: readonly ExpectedPreview[], { signal, observeAnyPreview = false }:
    { signal?: AbortSignal; observeAnyPreview?: boolean } = {}): PreviewWatch {
    const inspect = (embeds: readonly APIEmbed[], rawEmbedCount = embeds.length): PreviewResult => {
      const base = inspectPreviews(embeds, expected);
      const previewObserved = rawEmbedCount > 0;
      const nonErrorPreviewObserved = Boolean(base.nonErrorPreviewObserved || rawEmbedCount > embeds.length);
      return { ...base, previewObserved, ...(nonErrorPreviewObserved ? { nonErrorPreviewObserved: true } : {}) };
    };
    let latest = inspect([]);
    let targetId: string | undefined;
    let stopped = this.closed || Boolean(signal?.aborted);
    let verified = false;
    let wake: (() => void) | undefined;
    let lifetime: NodeJS.Timeout | undefined;
    const pending = new Map<string, PreviewResult>();
    const accept = (result: PreviewResult) => {
      const previewObserved = Boolean(latest.previewObserved || result.previewObserved);
      const nonErrorPreviewObserved = Boolean(latest.nonErrorPreviewObserved || result.nonErrorPreviewObserved);
      if (!latest.ok || result.ok) {
        latest = { ...result, previewObserved, ...(nonErrorPreviewObserved ? { nonErrorPreviewObserved: true } : {}) };
      }
      if (latest.ok || latest.providerError) wake?.();
    };
    const receive = (data: Record<string, unknown>) => {
      if (stopped || data.channel_id !== channelId || typeof data.id !== 'string' ||
        (targetId !== undefined && data.id !== targetId) || !Array.isArray(data.embeds)) return;
      if (data.author && typeof data.author === 'object' && 'id' in data.author && data.author.id !== this.client.user?.id) return;
      const embeds = data.embeds.slice(0, 10).filter((embed): embed is APIEmbed => Boolean(embed && typeof embed === 'object' &&
        typeof embed.url === 'string' && (embed.title === undefined || typeof embed.title === 'string') &&
        (embed.description === undefined || typeof embed.description === 'string')));
      let result: PreviewResult;
      try { result = inspect(embeds, data.embeds.length); } catch { return; }
      if (targetId) accept(result);
      else if (result.ok || result.providerError || observeAnyPreview && result.previewObserved) {
        // Discord can emit MESSAGE_CREATE before the REST send resolves. Never accumulate channel history.
        const prev = pending.get(data.id);
        if (!prev?.ok || result.ok) {
          const previewObserved = Boolean(prev?.previewObserved || result.previewObserved);
          const nonErrorPreviewObserved = Boolean(prev?.nonErrorPreviewObserved || result.nonErrorPreviewObserved);
          pending.set(data.id, { ...result, previewObserved, ...(nonErrorPreviewObserved ? { nonErrorPreviewObserved: true } : {}) });
        }
        if (pending.size > 16) pending.delete(pending.keys().next().value!);
      }
    };
    const close = () => {
      stopped = true;
      clearTimeout(lifetime);
      this.watches.delete(receive); this.disposers.delete(close); pending.clear();
      signal?.removeEventListener('abort', close);
      wake?.();
    };
    const subscribed = !stopped && this.watches.size < Math.max(1, Math.min(128, this.options.maxActive ?? 128));
    if (subscribed) { this.watches.add(receive); this.disposers.add(close); }
    signal?.addEventListener('abort', close, { once: true });
    // A failed send whose caller forgets cleanup still cannot retain a subscription forever.
    if (!stopped) { lifetime = setTimeout(close, WATCH_LIFETIME_MS); lifetime.unref(); }
    return { close, verify: async message => {
      if (verified) return latest;
      verified = true;
      if (stopped || message.channelId !== channelId || !this.client.user || message.author.id !== this.client.user.id) {
        close(); return latest;
      }
      targetId = message.id;
      const cached = pending.get(targetId);
      pending.clear();
      const snapshot = inspect(message.embeds.map(embed => embed.toJSON()));
      if (snapshot.ok) accept(snapshot);
      else {
        if (cached) accept(cached);
        if (snapshot.previewObserved || !cached) accept(snapshot);
      }
      try {
        if (!latest.ok && !latest.providerError && subscribed) {
          await new Promise<void>(resolve => {
            // Slow fixer media can arrive late; useful updates still wake immediately.
            const timer = setTimeout(resolve,
              Math.max(0, Math.min(MAX_GATEWAY_WAIT_MS, this.options.gatewayWaitMs ?? gatewayWaitMs(expected))));
            wake = () => { clearTimeout(timer); resolve(); };
            if (latest.ok || latest.providerError || stopped) wake();
          });
          wake = undefined;
        }
        if (!latest.ok && !latest.providerError && !stopped) {
          // A reconnect can miss the update. Reconcile once, never start a polling loop.
          let timer: NodeJS.Timeout | undefined;
          const timeout = new Promise<undefined>(resolve => {
            timer = setTimeout(() => resolve(undefined), Math.max(1, Math.min(5_000, this.options.reconcileTimeoutMs ?? 2_000)));
            wake = () => { clearTimeout(timer); resolve(undefined); };
          });
          try {
            const reconciled = await Promise.race([message.fetch(true), timeout]);
            if (reconciled && !stopped) accept(inspect(reconciled.embeds.map(embed => embed.toJSON())));
          } catch {
            // An unreadable snapshot cannot confirm metadata. Keep any concurrent Gateway success.
          } finally { clearTimeout(timer); wake = undefined; }
        }
        return latest;
      } finally { close(); }
    } };
  }

  close(): void {
    this.closed = true;
    this.client.off('raw', this.onRaw);
    for (const close of this.disposers) close();
  }
}
