import type { DeliveryContext, DeliveryOutcome } from './DeliveryContext';
import type { DeliveryDiagnostics, DeliveryRequest, DeliveryStart } from './DeliveryDiagnostics';
import { mapLinks, visibleLink } from './LinkTokens';
import { parsePixivUrl } from './Pixiv';
import { findQbDimesShare } from './QbDimes';
import { parseSocialUrl } from './SocialProviders';
import { parseYouTubeUrl } from './YouTube';
import { parseYouTubeCommunityUrl } from './YouTubeCommunity';
import { parseEromeUrl } from './EromeAlbum';
import { parseArticleUrl } from './ArticlePreview';
import { hasMobileShareLinks } from './MobileShareLinks';

export function deliveryPlatform(content: string): DeliveryRequest['platform'] {
  if (findQbDimesShare(content)) return 'qbdimes';
  const platforms = new Set<DeliveryRequest['platform']>();
  mapLinks(content, (url, position) => {
    if (visibleLink(content, position)) {
      const platform = parseSocialUrl(url)?.platform ??
        (parseYouTubeUrl(url) || parseYouTubeCommunityUrl(url) ? 'youtube' : parseEromeUrl(url) ? 'erome' : parsePixivUrl(url) ? 'pixiv' : undefined) ??
        (['instagram', 'reddit', 'facebook'] as const).find(platform => hasMobileShareLinks(url, [platform])) ??
        (parseArticleUrl(url) ? 'articles' : undefined);
      if (platform) platforms.add(platform);
    }
    return url;
  });
  return platforms.size === 1 ? platforms.values().next().value! : 'mixed';
}

/** Shared deadline and private diagnostics for automatic and explicit deliveries. */
export function createDeliveryAttempt(request: DeliveryStart, diagnostics?: DeliveryDiagnostics,
  progress?: DeliveryContext['progress'], parentSignal?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  timer.unref?.();
  const trace = diagnostics?.begin(request);
  const context: DeliveryContext = { signal: parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal,
    deadlineAt: performance.now() + 120_000,
    fairnessKey: request.guildId ?? request.requesterId, trace, progress };
  trace?.setPath('native');
  let finished = false;
  return {
    context,
    finish(outcome: DeliveryOutcome): void {
      if (!finished) { finished = true; trace?.finish(outcome); }
    },
    discard(): void {
      if (!finished) { finished = true; if (trace) diagnostics?.discard(trace.id); }
    },
    close(): void {
      clearTimeout(timer);
      if (!finished) trace?.finish(controller.signal.aborted ? 'timeout' : 'cancelled');
      controller.abort();
    },
  };
}
