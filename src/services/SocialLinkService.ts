import { isPixivUrl } from './Pixiv';
import { findQbDimesShare, mentionsQbDimes, qbDimesBlock, type QbDimesDayLookup } from './QbDimes';
import type { BlueskyPost } from './BlueskyPost';
import { blockWithTopComment, cardWithTopComment, contentWithTopComment, findTopComment, formatTopComment,
  TOP_COMMENT_TRANSLATED_WAIT_MS, TOP_COMMENT_WAIT_MS, topCommentInTime, type TopCommentSources } from './TopComment';
import { mapLinks, visibleLink } from './LinkTokens';
import { randomBytes } from 'node:crypto';
import {
  Attachment,
  AttachmentBuilder,
  Message,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import type { Logger } from 'pino';
import type { APIEmbed } from 'discord.js';
import type { TweetLookup, TweetTranslation } from './TweetTranslation';
import { prepareTweetDelivery, withTweetSensitivity, type TweetSources } from './TweetSensitivity';
import type { InstagramPost } from './InstagramPost';
import type { BlueskyLookup } from './BlueskyPost';
import { blueskyPanelComponents, blueskyPostPanel } from './BlueskyPanel';
import { hasBlueskyPosts, prepareBlueskyDelivery } from './BlueskyRestriction';
import { addInstagramMedia, instagramPanelComponents, type InstagramPanel } from './InstagramPresentation';
import { cardBlocks, isRefusal, publishPostBlock } from './PostBlock';
import { redditBlock, type RedditTitleLookup } from './RedditPost';
import type { ServerPreferences } from './ServerSettings';
import type { StatsPublication } from './YouTubeStats';
import { findYouTubeLinks, formatYouTubeStatistics, type YouTubeStatistics, type YouTubeDisplay } from './YouTube';
import { COMMUNITY_MIXED_GUIDANCE, hasMixedYouTubeCommunityLinks, communityEmbedBudget, findYouTubeCommunityLinks, prepareYouTubeCommunityPosts,
  type YouTubeCommunityLookup } from './YouTubeCommunity';
import { rewriteSocialLinks } from './SocialProviders';
import { downloadAttachment, MAX_COPY_ATTACHMENT_BYTES } from './RepostAttachments';
import { evaluateScope } from './ServerScope';
import type { RepostRecord, RepostRefreshResult } from './RepostRegistry';
import { verifyPublishedPreviews, nextProviderContent, waitForPreviews, type PreviewResult, type ExpectedPreview } from './PreviewRecovery';
import { translateRepost, tweetPostPanel } from './TweetPresentation';
import { panelLead, tweetPanelComponents, tweetPanelFallback, tweetPanelPosterFallback, panelMediaReady, panelMediaFailed, panelMediaServed } from './TweetPanel';
import { watchMessageMedia } from './MediaWatch';
import { findReplyContext } from './ReplyContext';
import { parseEromeUrl } from './Erome';
import { eromeNotice, findEromeLinks, canPreviewErome, verifyEromeAttachment, type EromePreparer } from './EromeDelivery';
import { fitsAttachmentBudget, guildAttachmentBudget } from './AttachmentLimits';
import { messageHasUploadedMedia, uploadedMediaComponents } from './UploadedMedia';
import { eromeMediaComponents, onlyEromeLinks, watchEromeMedia, sendEromeMedia, messageHasEromeMedia,
  type EromeMedia, type EromeMediaPreparer, type EromeMediaBinding } from './EromeMedia';
import { createDeliveryProgress } from './DeliveryProgress';
import { createDeliveryAttempt, deliveryLabels } from './DeliveryAttempt';
import type { DeliveryDiagnostics } from './DeliveryDiagnostics';
import type { PreviewWatcher, PreviewWatch } from './PreviewWatcher';
import type { ProviderHealth, ProviderAttempt } from './ProviderHealth';
import type { EromeAlbumSessions } from './EromeAlbumSessions';
import { REWRITE_PLATFORMS, type RewritePlatform } from './LinkConfiguration';
import { formatLinkRepost, repostControls } from './RepostPresentation';
import { sourceMentionUsers } from './SourceMentions';
import { hasDirectMobileLinks, hasMobileShareLinks, type MobileShareLinkNormalizer } from './MobileShareLinks';
import { type ArticleLookup } from './ArticlePreview';
import { ARTICLE_MIXED_GUIDANCE, findAuthoredLinks, articleAttachments, articleEmbeds, fitArticleFiles, hasMixedArticleLinks,
  articleVideoComponents, blockAttachments, isArticleVideo, messageHasArticleVideo, prepareArticlePosts } from './ArticlePosts';
import { bypassLinky, canCopy, roleExclusion, sourceChanges, sourceVersion } from './RepostEligibility';
import { canonicalRepostLinks, instagramShortcodes, repostExpectations, requiredRepostPermissions } from './RepostDelivery';
import { hideReplySourceEmbeds, singleSourceLink } from './ReplyEmbeds';

export { REWRITE_PLATFORMS, parseRewritePlatforms, parseDiscordIds } from './LinkConfiguration';
export { rewriteSocialLinks } from './SocialProviders';
export { downloadAttachment } from './RepostAttachments';
export { formatLinkRepost } from './RepostPresentation';
export { bypassLinky } from './RepostEligibility';

const MAX_CONTENT_LENGTH = 2_000;
const RECENT_MESSAGE_LIMIT = 1_000;

export interface LinkRepostOptions extends TweetSources, TopCommentSources {
  platforms?: readonly RewritePlatform[];
  translateTweet?: (statusId: string) => Promise<TweetTranslation | null>;
  /** The lone X post a one-post block shows; needs only the X platform, not tweet translation. */
  lookupTweet?: TweetLookup;
  lookupInstagram?: (sourceUrl: string) => Promise<InstagramPost | null>;
  lookupBluesky?: BlueskyLookup;
  lookupRedditTitle?: RedditTitleLookup;
  /** Requests a block's Discord media-proxy addresses to confirm media Discord has not yet marked loaded. */
  probeMedia?: typeof fetch;
  serverIds?: readonly string[];
  serverEnabled?: (serverId: string) => boolean | undefined;
  serverPreferences?: (serverId: string) => ServerPreferences;
  lookupYouTube?: (ids: readonly string[], display?: YouTubeDisplay) => Promise<Map<string, YouTubeStatistics>>;
  lookupYouTubeCommunity?: YouTubeCommunityLookup;
  lookupArticle?: ArticleLookup;
  lookupQbDimesDay?: QbDimesDayLookup;
  publishYouTube?: (message: Message, embeds: APIEmbed[]) => Promise<StatsPublication | null>;
  prepareErome?: EromePreparer;
  eromeAvailable?: (guildId: string) => boolean;
  prepareEromeMedia?: EromeMediaPreparer;
  bindEromeMedia?: EromeMediaBinding;
  releaseEromeMedia?: (messageId: string) => Promise<void>;
  cancelMediaReservation?: (reservation: string) => Promise<void>;
  verifyErome?: typeof verifyEromeAttachment;
  verifyPreview?: (message: Message, expected: readonly ExpectedPreview[]) => Promise<PreviewResult>;
  observePreview?: (expected: readonly ExpectedPreview[], result: PreviewResult) => void;
  removeRepost?: (record: RepostRecord) => Promise<boolean>;
  rememberRepost?: (record: RepostRecord) => Promise<boolean>;
  findRepost?: (replacementId: string) => RepostRecord | undefined;
  suppressReplyEmbeds?: (source: Message, replacementId: string) => Promise<boolean>;
  diagnostics?: DeliveryDiagnostics;
  armPreview?: PreviewWatcher['arm'];
  providerHealth?: ProviderHealth;
  albums?: EromeAlbumSessions;
  normalizeMobileLinks?: MobileShareLinkNormalizer;
  isOptedOut?: (guildId: string, userId: string) => boolean;
  signal?: AbortSignal;
}

export function createLinkRepostHandler(
  channelIds: readonly string[] | string | undefined,
  log: Pick<Logger, 'info' | 'warn' | 'error'>,
  copyAttachment: (attachment: Attachment) => Promise<AttachmentBuilder> = downloadAttachment,
  { platforms = REWRITE_PLATFORMS, translateTweet, lookupTweet, lookupTweetStatus, lookupInstagram, lookupBluesky, lookupRedditTitle, probeMedia, serverIds = [], serverEnabled, serverPreferences,
    lookupYouTube, lookupYouTubeCommunity, lookupArticle, lookupQbDimesDay, publishYouTube, prepareErome, prepareEromeMedia, bindEromeMedia, releaseEromeMedia, cancelMediaReservation,
    eromeAvailable = () => true,
    verifyErome = verifyEromeAttachment,
    verifyPreview = waitForPreviews, observePreview, rememberRepost, removeRepost, findRepost, diagnostics, armPreview, providerHealth, albums,
    normalizeMobileLinks, isOptedOut, signal, suppressReplyEmbeds, lookupXReply, lookupBlueskyReply }: LinkRepostOptions = {}
): (message: Message, options?: { refresh?: boolean; forceReply?: boolean; manualRetry?: boolean; retryRequesterId?: string;
  gatewayMember?: boolean; allowSuppressedSource?: true }) => Promise<RepostRefreshResult> {
  const allowedChannelIds = typeof channelIds === 'string' ? [channelIds] : channelIds;
  const inFlight = new Set<string>();
  const reposted = new Set<string>();

  return async (message, { refresh = false, forceReply = false, manualRetry = false, retryRequesterId,
    gatewayMember = false, allowSuppressedSource = false } = {}) => {
    if (!message.inGuild()) return;
    // Fast-path plain messages without any URL scheme before cloning preferences or scanning links.
    if (!refresh && !message.content.includes('://') && !mentionsQbDimes(message.content)) return;
    const preferences = serverPreferences?.(message.guildId) ?? {};
    const preferenceVersion = JSON.stringify(preferences);
    const eromeSources = findEromeLinks(message.content);
    const operatorErome = () => platforms.includes('erome') && eromeAvailable(message.guildId);
    const eromePermitted = operatorErome();
    const blockedErome = eromeSources.length > 0 && !eromePermitted;
    let inputContent = blockedErome ? mapLinks(message.content, (url, position) =>
      visibleLink(message.content, position) && parseEromeUrl(url) ? `<${url}>` : url) : message.content;
    const enabled = (checkPreferences = true) => !signal?.aborted && (manualRetry || !isOptedOut?.(message.guildId, message.author.id)) &&
      (!eromeSources.length || operatorErome() === eromePermitted &&
      (!eromePermitted || canPreviewErome(message.channel, preferences.eromeChannels))) && evaluateScope({
      guildId: message.guildId, channelId: message.channelId,
      threadParentId: message.channel.isThread() ? message.channel.parentId : undefined,
      serverEnabled: serverEnabled?.(message.guildId), preferences,
      operatorChannelIds: allowedChannelIds, operatorServerIds: serverIds,
    }).enabled &&
      (!checkPreferences || JSON.stringify(serverPreferences?.(message.guildId) ?? {}) === preferenceVersion);
    const checkRoles = (useGateway = false) =>
      roleExclusion(message.guild, message.author.id, preferences.excludedRoleIds,
        useGateway ? message.member : undefined);
    const activePlatforms = platforms.filter(platform => preferences.platforms?.[platform] !== false &&
      (platform !== 'erome' || eromePermitted));
    const mixedCommunity = hasMixedYouTubeCommunityLinks(inputContent, activePlatforms);
    // Its card is built from the message itself, so the site's own link is never an article.
    const qbDimes = activePlatforms.includes('qbdimes') ? findQbDimesShare(inputContent) : undefined;
    const mixedArticles = Boolean(lookupArticle) && !qbDimes && hasMixedArticleLinks(inputContent, activePlatforms);
    const eromeSource = activePlatforms.includes('erome') && prepareErome ? eromeSources[0] : undefined;
    let pixivSource = false;
    mapLinks(inputContent, (url, position) => { if (visibleLink(inputContent, position) && isPixivUrl(url)) pixivSource = true; return url; });
    // A card cannot hold the sharer's own uploads, so that original stays.
    let reply = pixivSource || Boolean(qbDimes && message.attachments.size) || forceReply || blockedErome || mixedCommunity || mixedArticles || preferences.mode === 'reply';
    const ownedSuppressedRefresh = refresh && forceReply && allowSuppressedSource;
    const suppressPreviews = message.flags.has(MessageFlags.SuppressEmbeds) && !ownedSuppressedRefresh;
    if (!enabled(false) ||
        !canCopy(message) || bypassLinky(message.content) || suppressPreviews ||
        (!refresh && reposted.has(message.id))) return;
    if (inFlight.has(message.id)) {
      if (refresh) throw new Error('Source repost is still in flight.');
      return;
    }
    const channelId = message.channelId;
    const context = { messageId: message.id, channelId, guildId: message.guildId };
    inFlight.add(message.id);
    // Capture before share resolution: edits and preference changes can race its network request.
    const version = sourceVersion(message);
    const withdrawalReasons = (latest: Message) => [...(enabled() ? [] : ['disabled']), ...sourceChanges(latest, version)];
    let rollback: (() => Promise<void>) | undefined;
    let mediaWatcher: ReturnType<typeof watchEromeMedia> | undefined;
    let previewWatch: PreviewWatch | undefined;
    let progress: ReturnType<typeof createDeliveryProgress> | undefined;
    let progressMessage: Message | undefined;
    let originalMedia: EromeMedia | null = null;
    const providerAttempts: ProviderAttempt[] = [];
    let cleanupDelivery: ReturnType<typeof createDeliveryAttempt> | undefined;
    try {
      let rewritten = rewriteSocialLinks(inputContent, activePlatforms);
      const youtubeLinks = activePlatforms.includes('youtube') && lookupYouTube && publishYouTube &&
        !suppressPreviews ? findYouTubeLinks(inputContent).slice(0, 3) : [];
      const communityLinks = activePlatforms.includes('youtube') ? findYouTubeCommunityLinks(inputContent, 6) : [];
      const articleLinks = lookupArticle && !qbDimes ? findAuthoredLinks(inputContent, activePlatforms) : [];
      if (articleLinks.length > 3) return;
      const immediateWork = rewritten !== inputContent || Boolean(youtubeLinks.length || communityLinks.length || articleLinks.length || eromeSource || qbDimes) ||
        hasDirectMobileLinks(inputContent, activePlatforms);
      if (!immediateWork &&
          !hasMobileShareLinks(inputContent, activePlatforms)) return;
      if (!mixedCommunity && (communityLinks.length > 5 || communityLinks.length && !lookupYouTubeCommunity)) return;
      if (preferences.excludedRoleIds?.length) {
        const verdict = await checkRoles(gatewayMember && !refresh);
        if (verdict === 'excluded' || verdict === 'absent') return;
        if (verdict === 'unknown') return refresh && enabled() ? 'retry' : undefined;
        if (!enabled()) return;
      }
      const labels = deliveryLabels(inputContent);
      const beginDelivery = () => cleanupDelivery = createDeliveryAttempt({ requesterId: message.author.id, channelId, guildId: message.guildId, messageId: message.id,
        ...(manualRetry ? { manualActorId: retryRequesterId ?? '' } : {}),
        mode: 'automatic', ...labels }, diagnostics, event => progress?.update(event), signal);
      // A share token alone is not yet a delivery: resolution may leave it unsupported.
      const pendingDelivery = immediateWork ? beginDelivery() : undefined;
      const channel = message.channel;
      const member = message.guild.members.me;
      if (!member || !channel.isSendable()) return;
      const permissions = channel.permissionsFor(member);
      const required = requiredRepostPermissions({ reply, thread: channel.isThread(),
        attachments: message.attachments.size > 0, erome: Boolean(eromeSource) && !mixedCommunity });
      if ((!reply && !message.deletable) || !permissions?.has(required)) {
        if (pendingDelivery) {
          pendingDelivery.finish('permission');
          log.warn(context, 'Skipping link replacement: missing channel permissions');
        }
        return;
      }

      const eromeBudget = guildAttachmentBudget(message.guild.premiumTier);
      const tweetDelivery = !mixedCommunity && !mixedArticles && activePlatforms.includes('x') && (lookupTweetStatus || lookupTweet || translateTweet)
        ? await prepareTweetDelivery(inputContent, { lookupTweetStatus, lookupTweet, translateTweet },
          Boolean(translateTweet) && preferences.translateTweets !== false)
        : { blocked: false, sensitivity: new Map(), lookupTweet: undefined, translateTweet: undefined };
      // Keep the complete source, including attachments, before any media fetch, publication or fallback.
      if (tweetDelivery.blocked) { pendingDelivery?.discard(); return; }
      const hasBluesky = () => activePlatforms.includes('bluesky') && hasBlueskyPosts(inputContent);
      const blueskyDelivery = !mixedCommunity && !mixedArticles && hasBluesky()
        ? await prepareBlueskyDelivery(inputContent, lookupBluesky) : undefined;
      // A refresh has already removed the old reply, so stopping without 'retry' or a notice ends its tracking.
      const refreshAgain = async () => {
        if (!refresh) return false;
        // After a shutdown the saved refresh runs again; changed preferences are judged by the next run.
        if (signal?.aborted) return true;
        if (!enabled(false)) return false;
        if (!enabled()) return true;
        const current = await message.fetch(true);
        if (signal?.aborted) return true;
        return enabled(false) && (!enabled() || sourceVersion(current) !== version || sourceVersion(message) !== version);
      };
      if (blueskyDelivery?.blocked) {
        if (blueskyDelivery.blocked === 'restricted') pendingDelivery?.discard();
        else pendingDelivery?.finish('unavailable');
        if (await refreshAgain()) return 'retry';
        if (!refresh || blueskyDelivery.blocked === 'restricted') return;
      }
      // Only an unverified refresh gets past the check above, and only as far as its Retry notice.
      const blueskyUnverified = Boolean(blueskyDelivery?.blocked);
      if (normalizeMobileLinks && !mixedCommunity && !blueskyUnverified) {
        inputContent = (await normalizeMobileLinks(inputContent, activePlatforms, signal)).content;
        if (!enabled() || !canCopy(message) || bypassLinky(message.content) || sourceVersion(message) !== version) {
          return refresh && enabled() ? 'retry' : undefined;
        }
      }
      rewritten = rewriteSocialLinks(inputContent, activePlatforms);
      if (!immediateWork && rewritten === inputContent) return;
      const delivery = pendingDelivery ?? beginDelivery();

      const nonce = refresh ? randomBytes(12).toString('hex') : message.id;
      const silentFlag = message.flags.has(MessageFlags.SuppressNotifications) ? MessageFlags.SuppressNotifications : 0;
      // The sharer is named on a button, which notifies nobody; people they tagged themselves still are.
      const fresh = !refresh && !forceReply;
      const allowedMentions = { parse: [] as never[], users: fresh && !reply
        ? sourceMentionUsers(message).filter(id => id !== message.author.id).slice(0, 100) : [], roles: [], repliedUser: false };
      const progressNonce = fresh ? randomBytes(12).toString('hex') : nonce;
      let progressAttempted = false;
      progress = createDeliveryProgress(async text => {
        if (!eromeSource || !enabled() || sourceVersion(message) !== version || delivery.context.signal?.aborted) return;
        const content = `Preparing your Erome preview…\n-# ${text}`;
        if (progressMessage) { await progressMessage.edit({ content, allowedMentions: { parse: [] } }); return; }
        if (progressAttempted) return;
        progressAttempted = true;
        progressMessage = await sendEromeMedia(() => channel.send({ content, nonce: progressNonce, enforceNonce: true,
          allowedMentions: { parse: [], repliedUser: false },
          ...(silentFlag ? { flags: silentFlag } : {}),
          ...(reply ? { reply: { messageReference: message.id, failIfNotExists: true } } : {}) }), async () => {
          const recent = await channel.messages.fetch({ limit: 25 });
          const matches = recent.filter(candidate => candidate.author.id === message.client.user.id &&
            (!reply || candidate.reference?.messageId === message.id) && String(candidate.nonce) === progressNonce);
          return matches.size === 1 ? matches.first()! : null;
        });
      });
      const failureNotice = async (text: string, retry = true): Promise<'retry' | undefined> => {
        await progress!.stop();
        if (!rememberRepost || !enabled()) return undefined;
        if (preferences.excludedRoleIds?.length) {
          const verdict = await checkRoles();
          if (verdict === 'excluded' || verdict === 'absent') return undefined;
          if (verdict === 'unknown') return refresh && enabled() ? 'retry' : undefined;
          if (!enabled()) return undefined;
        }
        const current = await message.fetch(true);
        const superseded = (latest: Message) => refresh && enabled() && canCopy(latest) ? 'retry' : undefined;
        if (!enabled() || !canCopy(current) || sourceVersion(current) !== version) return superseded(current);
        const initial = { content: text, components: repostControls(inputContent, { remove: false }),
          allowedMentions: { parse: [] as never[], repliedUser: false } };
        const notice = progressMessage ? await progressMessage.edit(initial) : await channel.send({ ...initial,
          ...(silentFlag ? { flags: silentFlag } : {}),
          reply: { messageReference: message.id, failIfNotExists: true } });
        progressMessage = undefined;
        rollback = async () => { await notice.delete(); };
        if (!await rememberRepost({ guildId: message.guildId, channelId, sourceId: message.id,
          replacementId: notice.id, authorId: message.author.id, mode: 'reply',
          ...(ownedSuppressedRefresh && message.flags.has(MessageFlags.SuppressEmbeds) ? { sourceEmbedsSuppressed: true } : {}) })) {
          await notice.delete(); rollback = undefined;
          if (refresh) throw Error('Could not save regenerated retry notice ownership.');
          return undefined;
        }
        const latest = await message.fetch(true);
        if (!enabled() || !canCopy(latest) || sourceVersion(latest) !== version) { await notice.delete(); rollback = undefined; return superseded(latest); }
        const retainGuidance = async () => {
          const current = await message.fetch(true).catch(() => null);
          if (current && enabled() && !delivery.context.signal?.aborted && canCopy(current) && sourceVersion(current) === version) return true;
          await notice.delete(); rollback = undefined;
          return false;
        };
        if (!retry && !await retainGuidance()) return undefined;
        await notice.edit({ components: repostControls(inputContent, { retry }), allowedMentions: { parse: [] } });
        if (!retry) {
          if (!await retainGuidance()) return undefined;
          reposted.add(message.id);
          if (reposted.size > RECENT_MESSAGE_LIMIT) reposted.delete(reposted.values().next().value!);
        }
        rollback = undefined;
        return undefined;
      };
      // Never retried automatically: a deleted post or too many links would stay unverified forever.
      const unverifiedNotice = async () => {
        if (!channel.permissionsFor(member)?.has(requiredRepostPermissions({ reply: true, thread: channel.isThread(),
          attachments: false, erome: false }))) return undefined;
        const outcome = await failureNotice('Linky could not check a Bluesky post for content labels, so it made no preview. Your original is still here. Retry in a minute.');
        // A shutdown or a settings change ends the notice early; the saved refresh must survive both.
        return outcome ?? (signal?.aborted || enabled(false) && !enabled() ? 'retry' : undefined);
      };
      if (blueskyUnverified) return await unverifiedNotice();
      // Labels, or the means to read them, can change during any other work: checked again right before each publication.
      // The check can take a while, so the sharer's roles, the settings and the source are checked after it.
      const blueskyStop = async (cleanup?: () => Promise<void>): Promise<{ outcome: 'retry' | undefined } | undefined> => {
        if (!hasBluesky()) return undefined;
        const { blocked } = await prepareBlueskyDelivery(inputContent, lookupBluesky);
        if (blocked) {
          if (blocked === 'restricted') delivery.discard();
          else delivery.finish('unavailable');
          await cleanup?.();
          if (await refreshAgain()) return { outcome: 'retry' };
          return { outcome: refresh && blocked === 'unverified' ? await unverifiedNotice() : undefined };
        }
        const verdict = preferences.excludedRoleIds?.length ? await checkRoles() : 'allowed';
        if (verdict === 'allowed' && enabled() && sourceVersion(message) === version) return undefined;
        await cleanup?.();
        return { outcome: refresh && verdict !== 'excluded' && verdict !== 'absent' ? 'retry' : undefined };
      };
      const articleStage = articleLinks.length ? delivery.context.trace?.startStage('resolve') : undefined;
      const prepared = articleLinks.length ? await prepareArticlePosts(articleLinks, lookupArticle, delivery.context.signal, message.guildId) : [];
      // Truth Social and LinkedIn media is uploaded with its card; without Attach Files the card links the original addresses.
      const articles = prepared && fitArticleFiles(prepared, Boolean(permissions?.has(PermissionFlagsBits.AttachFiles)));
      articleStage?.finish(articles ? 'ok' : delivery.context.signal?.aborted ? 'cancelled' : 'unavailable');
      if (articles === null) { delivery.finish(delivery.context.signal?.aborted ? 'cancelled' : 'unavailable'); return; }
      if (articles.some(post => post.retainSource)) reply = true;
      if (articles.length) {
        delivery.context.trace?.setPath('explicit');
        const current = await message.fetch(true);
        if (!enabled() || !canCopy(current) || sourceVersion(current) !== version) return refresh && enabled() ? 'retry' : undefined;
      }
      if (mixedCommunity || articles.length && hasMixedArticleLinks(inputContent, activePlatforms)) {
        delivery.context.trace?.setPath('explicit');
        delivery.finish('unsupported');
        return await failureNotice(articles.length ? ARTICLE_MIXED_GUIDANCE : COMMUNITY_MIXED_GUIDANCE, false);
      }
      if (eromeSource) progress.update({ stage: 'resolve', state: 'running' });
      originalMedia = eromeSource && enabled() && prepareEromeMedia && bindEromeMedia && releaseEromeMedia &&
        (reply || !message.attachments.size) && onlyEromeLinks(message.content)
        ? await prepareEromeMedia(eromeSource, { context: delivery.context }).catch(() => null) : null;
      if (eromeSource) delivery.context.trace?.setPath(originalMedia ? 'hosted-original' : 'attachment');
      const erome = eromeSource && enabled() && !originalMedia && !delivery.context.signal?.aborted
        ? await prepareErome!(eromeSource, undefined, { maxBytes: eromeBudget, context: delivery.context }).catch(() => null) : null;
      if (delivery.context.signal?.aborted) {
        delivery.finish('timeout');
        return await failureNotice('This media preparation reached its time limit. Your original is still here; try again later.');
      }
      if (!enabled() || sourceVersion(message) !== version) return refresh ? 'retry' : undefined;
      if (eromeSource && !originalMedia && (!erome || !fitsAttachmentBudget(erome.file, eromeBudget))) {
        delivery.finish(delivery.context.signal?.aborted ? 'timeout' : 'unavailable');
        log.warn(context, 'Erome video unavailable or outside processing limits; kept original');
        return await failureNotice('The Erome preview could not be prepared within its limits. Your original is still here. Retry later if the source is busy or unavailable.');
      }
      const community = communityLinks.length
        ? await prepareYouTubeCommunityPosts(communityLinks, lookupYouTubeCommunity, delivery.context.signal) : [];
      if (community === null) { delivery.finish(delivery.context.signal?.aborted ? 'cancelled' : 'unavailable'); return; }
      if (community.length) {
        delivery.context.trace?.setPath('explicit');
        const current = await message.fetch(true);
        if (!enabled() || !canCopy(current) || sourceVersion(current) !== version) return refresh && enabled() ? 'retry' : undefined;
      }
      let youtube = new Map<string, YouTubeStatistics>();
      const youtubeDisplay = preferences.youtubeDisplay ?? 'counts-and-comment';
      const youtubeLookupAttempted = youtubeLinks.length > 0 && youtubeDisplay !== 'preview';
      if (youtubeLookupAttempted) {
        try { youtube = await lookupYouTube!(youtubeLinks.map(link => link.id), youtubeDisplay); }
        catch { log.warn(context, 'YouTube lookup unavailable; keeping native links'); }
      }
      // Preview-only keeps Discord's already-native YouTube message untouched.
      if (rewritten === inputContent && !youtube.size && !community.length && !articles.length && !erome && !originalMedia && !qbDimes) {
        if (!youtubeLookupAttempted) delivery.discard();
        return;
      }
      const replyContext = await findReplyContext(message, findRepost);
      if (!enabled() || sourceVersion(message) !== version) return refresh ? 'retry' : undefined;
      const body = formatLinkRepost(rewritten, replyContext);
      const tweetPresentation = tweetDelivery.translateTweet && preferences.translateTweets !== false && activePlatforms.includes('x') &&
        !suppressPreviews
        ? await translateRepost(inputContent, activePlatforms, tweetDelivery.translateTweet,
          MAX_CONTENT_LENGTH - (body.length - rewritten.length)) : { content: rewritten };
      if (!tweetPresentation) {
        log.warn(context, 'Keeping original: source context and every media link exceed the message limit');
        return;
      }
      // A lone X post is one block in any language; the translation setting decides only which words it shows.
      let loneTweet: TweetTranslation | undefined;
      let loneBluesky: BlueskyPost | undefined;
      const translateX = Boolean(translateTweet) && preferences.translateTweets !== false;
      const tweetPanel = tweetDelivery.lookupTweet && activePlatforms.includes('x') && !suppressPreviews
        ? await tweetPostPanel(inputContent, activePlatforms, async (id) => { const tweet = await tweetDelivery.lookupTweet!(id); loneTweet = tweet ?? undefined; return tweet; },
          translateX) : undefined;
      // A lone Bluesky post with images is one block too, read from the public AppView.
      const blueskyPanel = !tweetPanel && blueskyDelivery &&
        !suppressPreviews ? await blueskyPostPanel(inputContent, activePlatforms, async id => { const post = await blueskyDelivery.lookupBluesky(id); loneBluesky = post ?? undefined; return post; }) : undefined;
      // Fetched while the post is published and checked; the final controls edit adds it.
      const pendingComment = preferences.replies === true ? findTopComment({ tweet: loneTweet, bluesky: loneBluesky,
        linkedIn: articles.length === 1 ? articles[0].topComment : null },
        { lookupXReply, lookupBlueskyReply, translateTweets: translateX }) : undefined;
      const translated: NonNullable<typeof tweetPresentation> & {
        instagramSources?: string[]; instagramVideos?: string[]; instagramPanel?: InstagramPanel;
      } =
        activePlatforms.includes('instagram') &&
          !suppressPreviews
          ? await addInstagramMedia(inputContent, tweetPresentation, lookupInstagram,
            MAX_CONTENT_LENGTH - (body.length - rewritten.length)) : tweetPresentation;
      const canonical = canonicalRepostLinks(translated.content,
        { articles, community, eromeMedia: Boolean(erome || originalMedia), youtubeIds: youtube });
      const formatted = formatLinkRepost(canonical, replyContext);
      let content = (formatted.length <= MAX_CONTENT_LENGTH ? formatted : body) + (erome ? eromeNotice(erome.videoCount, erome.kind) : '');
      const usedFormatted = content === formatted + (erome ? eromeNotice(erome.videoCount, erome.kind) : '');
      const youtubeCards = youtubeLinks.filter(link => youtube.has(link.id))
        .map(link => formatYouTubeStatistics(youtube.get(link.id)!, link.url, youtubeDisplay))
        .filter((card): card is APIEmbed => card !== null);
      if (rewritten === inputContent && !youtubeCards.length && !community.length && !articles.length && !erome && !originalMedia && !qbDimes) return;
      const explicitCards = [...community.flatMap(post => post.embeds), ...articleEmbeds(articles)];
      const embeds = explicitCards.length ? [...translated.embeds ?? [], ...explicitCards] : translated.embeds;
      const translationFiles = [...translated.translationFiles ?? [], ...erome ? [erome.file] : []];
      // Discord lists uploads that a card displays as part of the card, not as message attachments.
      const articleUploads = articleAttachments(articles);
      const articleBytes = articleUploads.reduce((total, file) => total + (file.attachment as Buffer).byteLength, 0);
      if (translationFiles.length && !permissions.has(PermissionFlagsBits.AttachFiles)) {
        log.warn(context, 'Keeping original: a full translation attachment needs Attach Files permission');
        return;
      }
      // Reply mode leaves source attachments on the original instead of duplicating them.
      const attachments = reply ? [] : [...message.attachments.values()];
      // Erome media has its own upload budget; retain the separate source-copy limit.
      const translationBytes = (translated.translationFiles ?? []).reduce((total, file) =>
        total + (Buffer.isBuffer(file.attachment) ? file.attachment.byteLength : 0), 0);
      if (content.length > MAX_CONTENT_LENGTH || attachments.length + translationFiles.length + articleUploads.length > 10 ||
          attachments.reduce((total, attachment) => total + attachment.size, translationBytes + articleBytes) > MAX_COPY_ATTACHMENT_BYTES) {
        log.warn(context, 'Skipping link replacement: content or attachments exceed copy limits');
        return;
      }

      const files: AttachmentBuilder[] = [];
      for (const attachment of attachments) files.push(await copyAttachment(attachment));
      files.push(...translationFiles, ...articleUploads);
      if (!enabled() || erome && !fitsAttachmentBudget(erome.file, guildAttachmentBudget(message.guild.premiumTier))) return;
      // Caption-mode text is already delivered as translated message content (or
      // a verified attachment). Only media and untranslated posts need an embed.
      const textStatusIds = new Set(usedFormatted ? translated.textStatusIds : []);
      const videoStatusIds = new Set(translated.videoStatusIds);
      const instagramIds = instagramShortcodes(usedFormatted ? translated.instagramSources : []);
      const instagramVideos = instagramShortcodes(translated.instagramVideos);
      const expectations = () => withTweetSensitivity(repostExpectations(`${inputContent}\n${translated.mediaSources ?? ''}`, content, community, articles,
        { textStatusIds, videoStatusIds, captionFreeInstagram: instagramIds, videoInstagram: instagramVideos }), tweetDelivery.sensitivity);
      if (providerHealth) {
        const current = expectations();
        const preferred = mapLinks(content, (url, position) => {
          if (!visibleLink(content, position)) return url;
          const item = current.find(item => item.url === url);
          return item ? providerHealth.preferContent(url, item) : url;
        });
        if (preferred.length <= MAX_CONTENT_LENGTH) content = preferred;
      }
      let expected = expectations();
      if (explicitCards.length && (expected.length > 5 || !communityEmbedBudget(embeds ?? [], expected.filter(item => !item.explicitEmbeds).length))) {
        delivery.finish('unavailable');
        log.warn(context, 'Keeping original: complete community and native preview coverage exceeds the message limits');
        return;
      }
      // Every preview names the sharer in the same place: a quiet button right of Remove.
      const sharer = { id: message.author.id, name: message.member?.displayName ?? message.author.displayName ?? message.author.username };
      if (articles.length === 1 && expected.every(item => item.explicitEmbeds)) {
        let links = 0;
        mapLinks(inputContent, url => { links++; return url; });
        // The card's title and the Original post button carry a lone link, so only the sharer's own words stay above it.
        content = formatLinkRepost(links === 1 ? panelLead(inputContent) : canonical, replyContext);
      }
      // A single post with its uploaded video publishes as one block with the video inside it. Copied source
      // attachments, translation files and suppressed embeds keep the card with the video as an attachment.
      const inlineVideo = !originalMedia && !erome && !attachments.length && !translationFiles.length &&
        !(translated.embeds?.length) && !community.length && !youtubeCards.length && !suppressPreviews
        ? articleVideoComponents(articles, content) : null;
      const inlineErome = !originalMedia && erome && !attachments.length && !translated.translationFiles?.length &&
        !translated.embeds?.length && !community.length && !articles.length && !youtubeCards.length && onlyEromeLinks(inputContent) &&
        !suppressPreviews ? uploadedMediaComponents(erome.file.name, content) : null;
      // Only the result itself is shown; without its card the message stays as it was shared.
      const inlineScore = qbDimes ? await qbDimesBlock(qbDimes, formatLinkRepost(qbDimes.rest, replyContext),
        lookupQbDimesDay) : null;
      if (qbDimes && !inlineScore) { delivery.finish('unavailable'); return; }
      // The card has its own button to the site.
      const controlSource = inlineScore ? '' : inputContent;
      const inlineBlock = inlineVideo ?? inlineErome ?? inlineScore;
      // A lone post is one block: author, text and any media together, with no card beside it.
      const instagramPanel = translated.instagramPanel;
      const panelLeadLine = formatLinkRepost(panelLead(inputContent), replyContext);
      const hlsPosterFallback = !tweetPanel && loneTweet ? tweetPanelPosterFallback(loneTweet, panelLeadLine) : null;
      const panelMedia = tweetPanel?.media ?? hlsPosterFallback?.media ?? blueskyPanel?.media ?? instagramPanel?.media ?? [];
      let posterFallbackUsed = Boolean(hlsPosterFallback && !tweetPanel);
      // An X post's translated card or translation file is that post's fallback, not a second preview beside the block.
      const otherCards = !(tweetPanel || hlsPosterFallback) && (translationFiles.length > 0 || Boolean(translated.embeds?.length));
      let inlinePost = (tweetPanel || blueskyPanel || panelMedia.length) && !inlineBlock && !originalMedia && !erome && !attachments.length &&
        !otherCards && !community.length && !articles.length && !youtubeCards.length &&
        !suppressPreviews
        ? tweetPanel ? tweetPanelComponents(tweetPanel.tweet, panelLeadLine)
          : hlsPosterFallback ? hlsPosterFallback.components
            : blueskyPanel ? blueskyPanelComponents(blueskyPanel, panelLeadLine)
              : instagramPanelComponents(instagramPanel!, panelLeadLine)
        : null;
      // An unconfirmed X or Bluesky block is replaced by the card this message has without it; Instagram keeps its
      // Retry notice.
      const nativeFallback = Boolean(inlinePost && (tweetPanel || hlsPosterFallback || blueskyPanel));
      // The block carries its own media; no native card is requested.
      if (inlinePost) expected = [];
      await progress.stop();
      if (preferences.excludedRoleIds?.length) {
        const verdict = await checkRoles();
        if (verdict === 'excluded' || verdict === 'absent') return;
        if (verdict === 'unknown') return refresh && enabled() ? 'retry' : undefined;
      }
      const stopped = await blueskyStop();
      if (stopped) return stopped.outcome;
      if (!enabled() || sourceVersion(message) !== version) return refresh ? 'retry' : undefined;
      if (delivery.context.signal?.aborted) {
        delivery.finish('timeout');
        return await failureNotice('This media preparation reached its time limit. Your original is still here; try again later.');
      }
      const nativeExpected = expected.filter(item => !item.explicitEmbeds);
      previewWatch = nativeExpected.length ? armPreview?.(channelId, nativeExpected, delivery.context) : undefined;
      mediaWatcher = originalMedia ? watchEromeMedia(message.client, channelId, originalMedia)
        : inlinePost && panelMedia.length ? watchMessageMedia(message.client, channelId, value => panelMediaReady(value, panelMedia), { timeoutMs: 10_000,
          failed: value => panelMediaFailed(value, panelMedia),
          ...(probeMedia ? { served: value => panelMediaServed(value, panelMedia, probeMedia) } : {}) })
          : undefined;
      const preparedMedia = originalMedia;
      const publicationBody = {
        ...(originalMedia ? {
          flags: MessageFlags.IsComponentsV2 as const,
          components: eromeMediaComponents(preparedMedia!, content,
            repostControls(inputContent, { remove: false, sharer }).map(row => row.toJSON())),
        } : inlineBlock ? {
          flags: MessageFlags.IsComponentsV2 as const, files,
          components: [...inlineBlock, ...repostControls(controlSource, { remove: false, sharer }).map(row => row.toJSON())],
        } : inlinePost ? {
          flags: MessageFlags.IsComponentsV2 as const,
          components: [...inlinePost, ...repostControls(inputContent, { remove: false, sharer }).map(row => row.toJSON())],
        } : { content, ...(embeds ? { embeds } : {}), files,
          components: repostControls(inputContent, { remove: false, sharer }) }),
        allowedMentions,
        ...(silentFlag ? {
          flags: (originalMedia || inlineBlock || inlinePost ? MessageFlags.IsComponentsV2 : 0) | silentFlag,
        } : {}),
        ...(suppressPreviews ? { flags: MessageFlags.SuppressEmbeds as const } : {}),
      };
      // Edits do not provide a reliable way to deliver a new mention notification.
      // A tagged replacement uses a fresh send; its quiet progress message has a separate nonce.
      const reuseProgress = progressMessage && !fresh;
      const send = () => reuseProgress
        ? progressMessage!.edit({ ...publicationBody, ...(preparedMedia || inlineBlock || inlinePost ? { content: null, embeds: [], attachments: [] } : {}) })
        : channel.send({ ...publicationBody, nonce, enforceNonce: true,
          ...(reply ? { reply: { messageReference: message.id, failIfNotExists: true } } : {}) });
      const publishStage = delivery.context.trace?.startStage('publish');
      let replacement = originalMedia ? await sendEromeMedia(send, async () => {
        const recent = await channel.messages.fetch({ limit: 25 });
        const matches = recent.filter(candidate => candidate.author.id === message.client.user.id &&
          (reply ? candidate.reference?.messageId === message.id && (candidate.nonce == null || String(candidate.nonce) === nonce)
            : String(candidate.nonce) === nonce) &&
          messageHasEromeMedia(candidate, preparedMedia!.url));
        return matches.size === 1 ? matches.first()! : null;
      }) : await send();
      if (reuseProgress) progressMessage = undefined;
      publishStage?.finish();

      // Remember successes even when deletion fails. The nonce also guards REST retries.
      reposted.add(message.id);
      if (reposted.size > RECENT_MESSAGE_LIMIT) reposted.delete(reposted.values().next().value!);
      let resultContext = { ...context, replacementId: replacement.id };
      let publication: StatsPublication | null = null;
      const removeReplacement = async () => {
        await publication?.remove();
        const owned = findRepost?.(replacement.id);
        if (owned && removeRepost) {
          if (!await removeRepost(owned)) throw new Error('Repost cleanup is pending');
        } else await replacement.delete();
        if (originalMedia) await releaseEromeMedia?.(replacement.id);
      };
      // Until the source is deleted, an expired attempt can safely discard its copy.
      let expiredOutcome: 'retry' | undefined;
      const stopExpired = async () => {
        if (!delivery.context.signal?.aborted) return false;
        delivery.finish('timeout');
        await removeReplacement();
        rollback = undefined;
        expiredOutcome = await failureNotice('This preview reached its time limit. Your original is still here; try again later.');
        return true;
      };
      rollback = removeReplacement;
      const ownershipStage = delivery.context.trace?.startStage('ownership');
      const mediaBound = !originalMedia || await bindEromeMedia!(originalMedia.id, replacement.id, originalMedia.reservation);
      ownershipStage?.finish(mediaBound ? 'ok' : 'failed');
      if (!enabled() || !mediaBound || delivery.context.signal?.aborted) {
        if (delivery.context.signal?.aborted) delivery.finish('timeout');
        await removeReplacement();
        return;
      }
      // A card's uploaded video is listed as a message attachment; images the card displays are not.
      // A single-block video must appear inside its block.
      if (inlinePost ? replacement.attachments.size > 0 : inlineVideo ? !messageHasArticleVideo(replacement.components, articles)
        : inlineErome ? !messageHasUploadedMedia(replacement.components, erome!.file.name)
        : replacement.attachments.size !== files.length - articleUploads.filter(file => !isArticleVideo(file.name)).length) {
        log.warn(resultContext, 'Keeping original: repost did not contain every attachment');
        await removeReplacement();
        return;
      }
      const mediaPreviewStage = erome || originalMedia || inlinePost && panelMedia.length ? delivery.context.trace?.startStage('preview') : undefined;
      const eromeVerified = originalMedia ? await mediaWatcher!.verify(replacement)
        : erome ? await verifyErome(replacement, erome.file) : false;
      // A text-only block has nothing for Discord to load, so accepting the message delivers all of it.
      let postVerified = inlinePost ? !panelMedia.length || await mediaWatcher!.verify(replacement) : false;
      mediaPreviewStage?.finish(eromeVerified || postVerified ? 'ok' : 'unavailable');
      // When a long X video cannot play inline in Discord, switch the Components V2 block in place to its pbs.twimg.com
      // poster thumbnail with an explicit duration note before falling back to native cards. A GIF switches to X's MP4.
      if (inlinePost && !postVerified && tweetPanel && !posterFallbackUsed && enabled() && !delivery.context.signal?.aborted &&
          sourceVersion(message) === version) {
        const posterFallback = tweetPanelFallback(tweetPanel.tweet, panelLeadLine);
        if (posterFallback) {
          mediaWatcher?.close();
          mediaWatcher = watchMessageMedia(message.client, channelId, value => panelMediaReady(value, posterFallback.media), {
            timeoutMs: 10_000,
            failed: value => panelMediaFailed(value, posterFallback.media),
            ...(probeMedia ? { served: value => panelMediaServed(value, posterFallback.media, probeMedia) } : {}),
          });
          const fallbackPublishStage = delivery.context.trace?.startStage('publish');
          replacement = await replacement.edit({
            components: [...posterFallback.components, ...repostControls(inputContent, { remove: false, sharer }).map(row => row.toJSON())],
            allowedMentions,
          });
          fallbackPublishStage?.finish();
          const fallbackPreviewStage = delivery.context.trace?.startStage('preview');
          postVerified = await mediaWatcher.verify(replacement);
          fallbackPreviewStage?.finish(postVerified ? 'ok' : 'unavailable');
          if (postVerified) {
            inlinePost = posterFallback.components;
            posterFallbackUsed = true;
            log.info(resultContext, 'Post block media unconfirmed; published its fallback block instead');
          }
        }
      }
      // Discord cannot turn a Components V2 message back into a card, so an unconfirmed block is deleted and the
      // card this message has without one is published and checked in its place.
      if (inlinePost && !postVerified && nativeFallback && enabled() && !delivery.context.signal?.aborted &&
          sourceVersion(message) === version) {
        rollback = undefined;
        await removeReplacement();
        mediaWatcher?.close();
        mediaWatcher = undefined;
        inlinePost = null;
        const stopped = await blueskyStop();
        if (stopped) return stopped.outcome;
        if (!enabled() || sourceVersion(message) !== version) return refresh ? 'retry' : undefined;
        expected = expectations();
        const native = expected.filter(item => !item.explicitEmbeds);
        previewWatch?.close();
        previewWatch = native.length ? armPreview?.(channelId, native, delivery.context) : undefined;
        const fallbackStage = delivery.context.trace?.startStage('publish');
        replacement = await channel.send({ content, ...(embeds ? { embeds } : {}), files,
          components: repostControls(inputContent, { remove: false, sharer }), allowedMentions,
          ...(silentFlag ? { flags: silentFlag } : {}),
          nonce: randomBytes(12).toString('hex'), enforceNonce: true,
          ...(reply ? { reply: { messageReference: message.id, failIfNotExists: true } } : {}) });
        fallbackStage?.finish();
        resultContext = { ...context, replacementId: replacement.id };
        rollback = removeReplacement;
        log.info(resultContext, 'Post block media unconfirmed; published the native card instead');
        if (replacement.attachments.size !== files.length) {
          log.warn(resultContext, 'Keeping original: repost did not contain every attachment');
          await removeReplacement();
          return;
        }
      }
      const verify = async (expected: ExpectedPreview[]): Promise<PreviewResult> => {
        if (delivery.context.signal?.aborted) return { ok: false, missing: [...expected], videoMetadata: false };
        // The block was checked above; it carries no embed for the card matcher to read.
        if (inlineVideo) return { ok: true, missing: [], videoMetadata: true };
        if (inlineScore) return { ok: true, missing: [], videoMetadata: false };
        if (inlinePost) return { ok: postVerified, missing: [], videoMetadata: postVerified && panelMedia.length > 0 && !posterFallbackUsed };
        if (inlineErome) return { ok: eromeVerified, missing: [], videoMetadata: Boolean(eromeVerified && erome?.kind !== 'image') };
        const stage = expected.length ? delivery.context.trace?.startStage('preview') : undefined;
        const result = await verifyPublishedPreviews(replacement, expected, {
          verifyNative: native => previewWatch?.verify(replacement) ?? verifyPreview(replacement, native),
          contentVerified: textStatusIds.size > 0 || eromeVerified,
        });
        stage?.finish(delivery.context.signal?.aborted ? 'timeout' : result.ok ? 'ok' : 'unavailable');
        return { ...result, ok: !delivery.context.signal?.aborted && result.ok && (!(erome || originalMedia) || eromeVerified), videoMetadata: result.videoMetadata || eromeVerified && (originalMedia?.kind ?? erome?.kind) !== 'image' };
      };
      const attempted = new Set<string>();
      let preview = await verify(expected);
      providerAttempts.push({ expected, result: preview });
      observePreview?.(expected, preview);
      // Retry only catalogued alternatives, on the same output, with a bounded budget.
      for (let attempt = 0; !preview.ok && attempt < 2 && enabled() && !delivery.context.signal?.aborted; attempt++) {
        const recovered = nextProviderContent(content, preview.missing, attempted,
          providerHealth ? (candidates, item) => providerHealth.order(candidates, item) : undefined);
        // An alternate hostname can be longer, including once per repeated link.
        if (recovered === content || recovered.length > MAX_CONTENT_LENGTH) break;
        const stopped = await blueskyStop(async () => { await removeReplacement(); rollback = undefined; });
        if (stopped) return stopped.outcome;
        if (!enabled() || sourceVersion(message) !== version || delivery.context.signal?.aborted) break;
        content = recovered;
        expected = expectations();
        previewWatch?.close();
        const native = expected.filter(item => !item.explicitEmbeds);
        previewWatch = native.length ? armPreview?.(channelId, native, delivery.context) : undefined;
        await replacement.edit({ content, embeds: embeds ?? [], allowedMentions });
        preview = await verify(expected);
        providerAttempts.push({ expected, result: preview });
        observePreview?.(expected, preview);
      }
      if (await stopExpired()) return expiredOutcome;
      if (!preview.ok) {
        await removeReplacement();
        log.warn({ ...resultContext, providers: providerAttempts.flatMap(attempt => attempt.expected.map(item => item.providerId)) },
          'Keeping original: no useful preview appeared');
        delivery.finish('metadata-unconfirmed');
        return await failureNotice('Linky could not confirm a preview. Your original is still here. You can retry.');
      }
      log.info({ ...resultContext, providers: preview.matchedProviders ?? ['unattributed'], videoMetadata: preview.videoMetadata,
        playbackChecked: false, translatedTextPosts: textStatusIds.size },
      erome || originalMedia ? 'Erome media metadata confirmed; client playback not checked' :
          inlinePost ? panelMedia.length ? 'Post block media confirmed; client playback not checked' : 'Text post block delivered' :
          inlineScore ? 'QB Dimes card delivered' :
          expected.length ? 'Useful Discord preview observed' : 'Translated text delivered');
      // A lone Reddit text or link post is redrawn from its confirmed card in the final edit; any failure keeps that card.
      const pendingReddit = expected.length === 1 && expected[0].platform === 'reddit' && singleSourceLink(inputContent) &&
        !files.length && !embeds?.length && !suppressPreviews
        ? redditBlock(replacement, expected[0].source, panelLeadLine, lookupRedditTitle,
          activePlatforms.includes('articles') ? lookupArticle : undefined) : undefined;
      if (youtubeCards.length) {
        try { publication = await publishYouTube!(replacement, youtubeCards); }
        catch { log.warn(resultContext, 'Could not publish YouTube details'); }
        if (!publication && rewritten === inputContent && !community.length) {
          await removeReplacement();
          return;
        }
      }
      if (await stopExpired()) return expiredOutcome;
      let latest: Message;
      try {
        latest = await message.fetch(true);
      } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === 10008) {
          log.info(resultContext, 'Removing repost: original was deleted during copying');
          await removeReplacement();
          return;
        }
        throw err;
      }
      if (await stopExpired()) return expiredOutcome;
      if (!enabled() || !canCopy(latest) || sourceVersion(latest) !== version) {
        log.warn({ ...resultContext, reasons: withdrawalReasons(latest) },
          'Keeping original: message changed or link fixing was disabled while reposting');
        await removeReplacement();
        if (enabled() && canCopy(latest) && refresh) return 'retry';
        return;
      }
      if (rememberRepost && !await rememberRepost({ guildId: message.guildId, channelId, sourceId: message.id,
        replacementId: replacement.id, authorId: message.author.id, mode: reply ? 'reply' : 'replace',
        ...(ownedSuppressedRefresh && message.flags.has(MessageFlags.SuppressEmbeds) ? { sourceEmbedsSuppressed: true } : {}) })) {
        await removeReplacement();
        log.warn(resultContext, 'Keeping original: could not save repost ownership');
        if (refresh) throw new Error('Could not save regenerated repost ownership.');
        return;
      }
      // State may have changed while the durable ownership record was written.
      const confirmed = rememberRepost ? await message.fetch(true) : latest;
      if (await stopExpired()) return expiredOutcome;
      const roleVerdict = preferences.excludedRoleIds?.length ? await checkRoles() : 'allowed';
      if (await stopExpired()) return expiredOutcome;
      if (roleVerdict !== 'allowed' || !enabled() || !canCopy(confirmed) || sourceVersion(confirmed) !== version || sourceVersion(message) !== version) {
        log.warn({ ...resultContext, reasons: [...new Set([...withdrawalReasons(confirmed), ...sourceChanges(message, version),
          ...(roleVerdict === 'allowed' ? [] : [`role-${roleVerdict}`])])] },
        'Keeping original: message changed or link fixing was disabled while saving the repost');
        await removeReplacement();
        if (roleVerdict !== 'excluded' && roleVerdict !== 'absent' && enabled() && canCopy(confirmed) && refresh) return 'retry';
        return;
      }
      let restricted: number | undefined;
      if (reply) {
        if (!originalMedia && !explicitCards.length) rollback = undefined;
        log.info(resultContext, 'Replied with fixed social links; kept original message');
      } else {
        // Sending, checking and deleting are separate Discord requests, not a transaction.
        // An ambiguous deletion error must not remove the only remaining copy.
        rollback = undefined;
        try { await confirmed.delete(); }
        catch (err) {
          const code = typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number' ? err.code : undefined;
          if (code !== 60003 && code !== 50013) throw err;
          // Discord rejected the request, so the source still exists.
          if (rememberRepost) {
            let remembered = false;
            try {
              remembered = await rememberRepost({ guildId: message.guildId, channelId, sourceId: message.id,
                replacementId: replacement.id, authorId: message.author.id, mode: 'reply' });
            } catch { /* A failed downgrade cannot retain this copy. */ }
            if (!remembered) {
              await removeReplacement();
              log.warn({ ...resultContext, errorCode: code }, 'Keeping original: could not save reply ownership after deletion was refused');
              delivery.finish('permission');
              return;
            }
          }
          reply = true;
          restricted = code;
          log.warn({ ...resultContext, errorCode: code }, code === 60003
            ? 'Kept original: server requires two-factor authentication for moderation, so Discord refused deletion; the bot owner account needs 2FA or the server can use /settings mode:reply'
            : 'Kept original: Discord denied Manage Messages when deleting the original');
        }
        if (!restricted) log.info(resultContext, 'Replaced social links and deleted original message');
      }
      // Automatic album policy refuses a retained source with suppressed embeds, including owned refreshes.
      const albumControl = originalMedia && eromeSource && rememberRepost &&
        !(reply && confirmed.flags.has(MessageFlags.SuppressEmbeds)) ? albums?.register({ media: originalMedia,
        source: eromeSource, requesterId: message.author.id, guildId: message.guildId, channelId,
        messageId: replacement.id, ...(reply ? { sourceMessageId: message.id } : {}), mode: 'automatic' }) : undefined;
      // A YouTube comment is shown only while its cleanup record exists, and leaves with the other YouTube data.
      const video = publication && preferences.replies === true && youtubeLinks.length === 1
        ? youtube.get(youtubeLinks[0].id)?.topComment : undefined;
      const videoComment = video ? formatTopComment({ name: video.author, text: video.text }, 'YouTube comment') : null;
      const canAttachComment = Boolean(inlinePost || inlineBlock ||
        articles.length === 1 && embeds?.length === 1 && expected.every(item => item.explicitEmbeds));
      const topComment = !video && rememberRepost && canAttachComment
        ? await topCommentInTime(pendingComment, delivery.context.signal,
          inlinePost && loneTweet && translateX ? TOP_COMMENT_TRANSLATED_WAIT_MS : TOP_COMMENT_WAIT_MS) : null;
      const withComment = (block: NonNullable<typeof inlineBlock>) => topComment ? blockWithTopComment(block, topComment) : block;
      // Discord draws previews below the message text, so a card carries its comment inside, and a native X or Bluesky
      // preview goes without one. A YouTube player cannot be moved into a card.
      const commentCard = topComment && articles.length === 1 && embeds?.length === 1 && expected.every(item => item.explicitEmbeds)
        ? cardWithTopComment(embeds[0], topComment.text) : null;
      // Remove is offered only now, after any deletion of the original has finished.
      const finalControls = () => repostControls(controlSource, { sharer });
      // Linky's own cards become the block an X post gets, once they are confirmed and saved. It needs the message to
      // hold nothing else, and a card stays as it is whenever the block does not fit or Discord refuses it.
      const cardPost = rememberRepost && explicitCards.length && embeds?.length === explicitCards.length && !inlineBlock &&
        !youtubeCards.length && files.length === articleUploads.length && !suppressPreviews && expected.every(item => item.explicitEmbeds)
        ? cardBlocks(embeds, singleSourceLink(inputContent) || !panelLead(inputContent) ? panelLeadLine
          : formatLinkRepost(canonical, replyContext)) : null;
      const redrawnPost = (rememberRepost ? await pendingReddit : null) ?? (cardPost && withComment(cardPost));
      const redrawn = redrawnPost ? await publishPostBlock(redrawnPost, block => replacement.edit({
        flags: MessageFlags.IsComponentsV2, content: null, embeds: [],
        // Only the uploads the block shows are sent again; the card's own go with it.
        ...(articleUploads.length ? { attachments: [], files: blockAttachments(articles, block) } : {}),
        components: [...block, ...finalControls().map(row => row.toJSON())], allowedMentions }), { client: message.client, channelId, probeMedia })
        .then(() => true, (err: unknown) => {
          // Only a definite refusal leaves the native card in place; after any other failure its state is unknown.
          if (!isRefusal(err)) throw err;
          return false;
        }) : false;
      if (rememberRepost && !redrawn) await replacement.edit({
        ...(originalMedia || inlineBlock || inlinePost ? {} : videoComment ? { content: contentWithTopComment(content, videoComment) }
          : commentCard ? { embeds: [commentCard] } : {}),
        components: originalMedia ? eromeMediaComponents(originalMedia, content,
          finalControls().map(row => row.toJSON()).concat(albumControl ? [albumControl] : []))
          : inlineBlock ? [...withComment(inlineBlock), ...finalControls().map(row => row.toJSON())]
          : inlinePost ? [...withComment(inlinePost), ...finalControls().map(row => row.toJSON())]
          : [...finalControls(), ...publication?.controls ?? []], allowedMentions,
      });
      if ((originalMedia || inlineErome || explicitCards.length) && reply) {
        if (await stopExpired()) return expiredOutcome;
        const current = await message.fetch(true);
        if (await stopExpired()) return expiredOutcome;
        if (!enabled() || !canCopy(current) || sourceVersion(current) !== version) {
          log.warn({ ...resultContext, reasons: withdrawalReasons(current) },
            'Removing reply: message changed or link fixing was disabled after posting');
          await removeReplacement();
          rollback = undefined;
          if (enabled() && canCopy(current) && refresh) return 'retry';
          return;
        }
        rollback = undefined;
      }
      const canSuppressReply = !pixivSource && !delivery.context.signal?.aborted && reply && preferences.mode === 'reply' &&
        preferences.replySuppressEmbeds === true && !refresh && !forceReply && !manualRetry &&
        !originalMedia && singleSourceLink(message.content) && Boolean(suppressReplyEmbeds);
      // Controls and other Reply writes may await Discord after the ownership check above.
      // Recheck immediately before optional source suppression so a newly excluded author keeps the source untouched.
      if (canSuppressReply && preferences.excludedRoleIds?.length) {
        if (await checkRoles() !== 'allowed') {
          await removeReplacement();
          rollback = undefined;
          return;
        }
      }
      // Record the delivered outcome before optional cleanup can consume the remaining deadline.
      delivery.finish(delivery.context.signal?.aborted ? 'timeout' : restricted ? 'permission' : articles.some(post => post.partial) ? 'partial' : 'confirmed');
      // Last optional operation: no source-version comparisons or reply rollback may follow our flag edit.
      if (canSuppressReply && !delivery.context.signal?.aborted) {
        rollback = undefined;
        inFlight.delete(message.id);
        await hideReplySourceEmbeds(message, replacement, version,
          () => !delivery.context.signal?.aborted && enabled(), suppressReplyEmbeds!);
      }
    } catch (err) {
      cleanupDelivery?.finish(cleanupDelivery.context.signal?.aborted ? 'timeout' : 'discord-failure');
      if (rollback) await rollback().catch(() => log.warn(context, 'Could not remove incomplete preview'));
      const failure = err as { code?: unknown; status?: unknown; name?: unknown } | null;
      const errorName = failure?.name;
      log.error({ ...context, ...(typeof failure?.code === 'number' ? { errorCode: failure.code } : {}),
        ...(typeof errorName === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.exec(errorName)?.[0] === errorName
          ? { errorName } : {}),
        ...(typeof failure?.status === 'number' ? { status: failure.status } : {}) },
      'link replacement failed; no further deletion will be attempted');
      if (refresh) throw err;
    } finally {
      await progress?.stop();
      if (progressMessage) await progressMessage.delete().catch(() => log.warn(context, 'Could not remove expired progress reply'));
      if (originalMedia?.reservation) await cancelMediaReservation?.(originalMedia.reservation).catch(() => {});
      mediaWatcher?.close();
      previewWatch?.close();
      providerHealth?.recordRecovery(providerAttempts);
      cleanupDelivery?.close();
      inFlight.delete(message.id);
    }
    return undefined;
  };
}
