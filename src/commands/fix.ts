import { findPixivLinks, parsePixivUrl } from '../services/Pixiv';
import type { BlueskyPost } from '../services/BlueskyPost';
import type { ReplyCleanupTarget } from '../services/ReplyThreads';
import { blockWithTopComment, cardWithTopComment, findTopComment, TOP_COMMENT_TRANSLATED_WAIT_MS, topCommentInTime, type TopCommentSources } from '../services/TopComment';
import { ApplicationCommandType, ApplicationIntegrationType, ComponentType, ContextMenuCommandBuilder, InteractionContextType, MessageFlags,
  PermissionFlagsBits, SlashCommandBuilder,
  type ButtonInteraction, type ChatInputCommandInteraction, type InteractionEditReplyOptions, type Message,
  type MessageContextMenuCommandInteraction } from 'discord.js';
import type { Config } from '../config';
import { mapLinks, visibleLink } from '../services/LinkTokens';
import { getProviderCandidates, parseSocialUrl } from '../services/SocialProviders';
import { parseYouTubeUrl } from '../services/YouTube';
import type { LinkRepostOptions } from '../services/SocialLinkService';
import { directVideoButton, enrichManualYouTube } from './fixYouTube';
import { findQbDimesShare, qbDimesBlock, type QbDimesDayLookup } from '../services/QbDimes';
import { parseArticleUrl, type ArticleLookup } from '../services/ArticlePreview';
import { parseLeetifyUrl } from '../services/Leetify';
import { ARTICLE_MIXED_GUIDANCE, findAuthoredLinks, articleAttachments, articleEmbeds, fitArticleFiles, hasMixedArticleLinks,
  articleVideoComponents, blockAttachments, isArticleVideo, messageHasArticleVideo, prepareArticlePosts } from '../services/ArticlePosts';
import { COMMUNITY_MIXED_GUIDANCE, hasMixedYouTubeCommunityLinks, communityEmbedBudget, findYouTubeCommunityLinks, parseYouTubeCommunityUrl, prepareYouTubeCommunityPosts,
  type YouTubeCommunityLookup } from '../services/YouTubeCommunity';
import { originalPostUrl } from '../services/RepostPresentation';
import { verifyPublishedPreviews, nextProviderContent, waitForPreviews, type ExpectedPreview, type PreviewResult } from '../services/PreviewRecovery';
import { parseEromeUrl } from '../services/Erome';
import { eromeNotice, findEromeLinks, canPreviewErome, verifyEromeAttachment, type EromePreparer, type EromeProgress } from '../services/EromeDelivery';
import type { ServerPreferences } from '../services/ServerSettings';
import { attachmentBudget, fitsAttachmentBudget } from '../services/AttachmentLimits';
import { onlyEromeLinks, type EromeMedia, type EromeMediaBinding, type EromeMediaPreparer } from '../services/EromeMedia';
import { createDeliveryProgress } from '../services/DeliveryProgress';
import { createDeliveryAttempt, deliveryLabels } from '../services/DeliveryAttempt';
import type { DeliveryDiagnostics } from '../services/DeliveryDiagnostics';
import type { PreviewWatcher, PreviewWatch } from '../services/PreviewWatcher';
import type { ProviderHealth, ProviderAttempt } from '../services/ProviderHealth';
import type { EromeAlbumSessions } from '../services/EromeAlbumSessions';
import { EROME_UNAVAILABLE, isEromeAvailable } from '../services/EromeAvailability';
import { hasMobileShareLinks, type MobileShareLinkNormalizer } from '../services/MobileShareLinks';
import { addInstagramMedia, instagramPanelComponents } from '../services/InstagramPresentation';
import type { InstagramPost } from '../services/InstagramPost';
import { cardBlocks, publishPostBlock } from '../services/PostBlock';
import { redditBlock, type RedditTitleLookup } from '../services/RedditPost';
import type { BlueskyLookup } from '../services/BlueskyPost';
import { blueskyPanelComponents, blueskyPostPanel } from '../services/BlueskyPanel';
import { prepareBlueskyDelivery, withheldBlueskyNotice, type BlueskyDeliverySnapshot } from '../services/BlueskyRestriction';
import { translateRepost, tweetPostPanel } from '../services/TweetPresentation';
import { tweetPanelComponents, tweetPanelFallback, tweetPanelPosterFallback, panelMediaReady, panelMediaFailed, panelMediaServed } from '../services/TweetPanel';
import { watchMessageMedia } from '../services/MediaWatch';
import type { TweetLookup, TweetTranslation } from '../services/TweetTranslation';
import { prepareTweetDelivery, sensitiveTweetNotice, withTweetSensitivity, type TweetSources } from '../services/TweetSensitivity';
import { instagramShortcodes, repostExpectations } from '../services/RepostDelivery';
import { messageHasUploadedMedia, uploadedMediaComponents } from '../services/UploadedMedia';
import type { PrivateMediaPreparer } from '../services/PrivateMedia';
import { privateMediaReply, manualButtons, publishHostedErome, publishManualMediaBlock } from './fixMedia';

const installs = [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall];
const contexts = [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel];
export const data = new SlashCommandBuilder().setName('fix')
  .setDescription('Preview a link. Starts Wrapped counts for commands and previews where enabled. Use skip_wrapped.')
  .setIntegrationTypes(...installs).setContexts(...contexts)
  .addStringOption(option => option.setName('link').setDescription('A public article, supported social post, video or clip URL.').setRequired(true).setMaxLength(1500))
  .addBooleanOption(option => option.setName('media_only')
    .setDescription('Return only static images as private files (public Bluesky image posts)'))
  .addBooleanOption(option => option.setName('replies')
    .setDescription('Show a top comment for this preview. Defaults on in DMs. Server settings still apply.'))
  .addBooleanOption(option => option.setName('skip_wrapped')
    .setDescription('Leave this fix out of your personal counts. Use /wrapped off:true to stay off.'));
export const contextData = new ContextMenuCommandBuilder().setName('Fix with Linky').setType(ApplicationCommandType.Message)
  .setIntegrationTypes(...installs).setContexts(...contexts);

/** Only URL tokens supplied by this explicit interaction are used; nothing is fetched from chat history. */
export function manualLinks(content: string, config: Pick<Config, 'rewritePlatforms' | 'eromeGuildIds'>,
  guildId?: string | null, limit = 3): { source: string; fixed: string }[] {
  const links = new Map<string, { source: string; fixed: string }>();
  let eromeAdded = false;
  const articleSources = new Set(findAuthoredLinks(content, config.rewritePlatforms));
  mapLinks(content, (url, position) => {
    if (!visibleLink(content, position)) return url;
    const social = parseSocialUrl(url);
    const youtube = parseYouTubeUrl(url);
    const community = parseYouTubeCommunityUrl(url);
    const erome = parseEromeUrl(url);
    const pixiv = parsePixivUrl(url);
    if (pixiv && config.rewritePlatforms.includes('pixiv')) {
      links.set(pixiv.url, { source: pixiv.url, fixed: `<${pixiv.url}>` });
    } else if (social && config.rewritePlatforms.includes(social.platform)) {
      const fixed = getProviderCandidates(social)[0]?.url;
      if (fixed) links.set(social.sourceUrl, { source: originalPostUrl(social.sourceUrl), fixed: originalPostUrl(fixed) });
    } else if (erome && isEromeAvailable(config, guildId) && !eromeAdded) {
      links.set(erome.url, { source: erome.url, fixed: `<${erome.url}>` });
      eromeAdded = true;
    } else if (youtube) {
      // Native video links do not need an API key, statistics, or a cleanup journal.
      links.set(youtube.url, { source: youtube.url, fixed: youtube.url });
    } else if (community && config.rewritePlatforms.includes('youtube')) {
      links.set(community.url, { source: community.url, fixed: `<${community.url}>` });
    } else if (config.rewritePlatforms.includes('articles')) {
      const article = parseArticleUrl(url);
      if (article && articleSources.has(article)) links.set(article, { source: article, fixed: `<${article}>` });
    }
    return url;
  });
  return [...links.values()].slice(0, Math.max(1, Math.min(6, limit)));
}

export async function execute(interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction,
  config: Config, { verifyPreview = waitForPreviews, observePreview, prepareErome, verifyErome = verifyEromeAttachment,
    prepareEromeMedia, bindEromeMedia, releaseEromeMedia, cancelMediaReservation, serverPreferences, directPreferences, lookupQbDimesDay,
    diagnostics, armPreview, providerHealth, albums, normalizeMobileLinks, translateTweet, lookupTweet, lookupTweetStatus, lookupBluesky, lookupRedditTitle, lookupInstagram, lookupYouTubeCommunity,
    lookupArticle, probeMedia, preparePrivateMedia, signal, lookupXReply, lookupBlueskyReply,
    lookupYouTube, publishYouTube, youtubeInScope }: TweetSources & TopCommentSources & Pick<LinkRepostOptions, 'lookupYouTube' | 'publishYouTube'> & {
    youtubeInScope?: (guildId: string, channelId: string, parentId?: string) => boolean;
    verifyPreview?: typeof waitForPreviews;
    observePreview?: (expected: readonly ExpectedPreview[], result: PreviewResult) => void;
    prepareErome?: EromePreparer;
    prepareEromeMedia?: EromeMediaPreparer;
    bindEromeMedia?: EromeMediaBinding;
    releaseEromeMedia?: (messageId: string) => Promise<void>;
    cancelMediaReservation?: (reservation: string) => Promise<void>;
    verifyErome?: typeof verifyEromeAttachment;
    serverPreferences?: (guildId: string) => ServerPreferences;
    directPreferences?: (userId: string) => ServerPreferences;
    lookupQbDimesDay?: QbDimesDayLookup;
    diagnostics?: DeliveryDiagnostics;
    armPreview?: PreviewWatcher['arm'];
    providerHealth?: ProviderHealth;
    albums?: EromeAlbumSessions;
    normalizeMobileLinks?: MobileShareLinkNormalizer;
    translateTweet?: (statusId: string) => Promise<TweetTranslation | null>;
    lookupTweet?: TweetLookup;
    lookupBluesky?: BlueskyLookup;
    lookupRedditTitle?: RedditTitleLookup;
    lookupInstagram?: (sourceUrl: string) => Promise<InstagramPost | null>;
    lookupYouTubeCommunity?: YouTubeCommunityLookup;
    lookupArticle?: ArticleLookup;
    preparePrivateMedia?: PrivateMediaPreparer;
    /** Requests a block's Discord media-proxy addresses to confirm media Discord has not yet marked loaded. */
    probeMedia?: typeof fetch;
    signal?: AbortSignal;
  } = {}): Promise<void> {
  let content = interaction.isChatInputCommand() ? interaction.options.getString('link', true) : interaction.targetMessage.content;
  const sourceContent = content;
  const sourceEditedAt = interaction.isChatInputCommand() ? undefined : interaction.targetMessage.editedTimestamp;
  const readPreferences = () => interaction.guildId ? serverPreferences?.(interaction.guildId) ?? {}
    : directPreferences?.(interaction.user.id) ?? {};
  const preferences = readPreferences();
  const preferenceVersion = JSON.stringify(preferences);
  const preferencesCurrent = () => JSON.stringify(readPreferences()) === preferenceVersion;
  const activeConfig = { ...config,
    rewritePlatforms: config.rewritePlatforms.filter(platform => preferences.platforms?.[platform] !== false) };
  if (interaction.isChatInputCommand() && interaction.options.getBoolean?.('media_only') === true) {
    await privateMediaReply(interaction, content, { platforms: activeConfig.rewritePlatforms, prepare: preparePrivateMedia,
      preferencesCurrent, signal });
    return;
  }
  const skipPersonal = interaction.isChatInputCommand() && interaction.options.getBoolean?.('skip_wrapped') === true;
  const requestedReplies = interaction.isChatInputCommand() ? interaction.options.getBoolean?.('replies') : undefined;
  const replies = interaction.guildId ? preferences.replies === true && requestedReplies !== false
    : requestedReplies ?? preferences.replies ?? true;
  // Account installs can have no cached channel. Don't guess that a thread is a regular channel.
  const sendPermission = !interaction.channel ? PermissionFlagsBits.SendMessages | PermissionFlagsBits.SendMessagesInThreads
    : interaction.channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  const privateResponse = interaction.inGuild() && !interaction.memberPermissions?.has(sendPermission);
  let deferred = false;
  const defer = async () => {
    if (!deferred) {
      await interaction.deferReply(privateResponse ? { flags: MessageFlags.Ephemeral } : {});
      deferred = true;
    }
  };
  const reject = async (content: string) => {
    if (deferred) await interaction.editReply({ content, allowedMentions: { parse: [] } });
    else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  };
  // A user install can resolve a selected message without granting channel access.
  // Decide once. A failed recheck after reading an accessible source must still stop publication.
  const historyAccess = interaction.appPermissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
  const recheckSource = !interaction.isChatInputCommand() && interaction.guildId && historyAccess && interaction.targetMessage.channel;
  const originalCurrent = async () => {
    if (signal?.aborted || !preferencesCurrent()) return false;
    if (interaction.isChatInputCommand()) return true;
    try {
      const source = interaction.targetMessage;
      const current = recheckSource ? await source.fetch(true) : source;
      return !signal?.aborted && preferencesCurrent() && current.content === sourceContent && current.editedTimestamp === sourceEditedAt;
    } catch { return false; }
  };
  const score = activeConfig.rewritePlatforms.includes('qbdimes') ? findQbDimesShare(content) : undefined;
  if (score) {
    await defer();
    // Only render the score, never copy the surrounding words of a selected message.
    const block = await qbDimesBlock(score, '', lookupQbDimesDay);
    if (!block || !await originalCurrent()) {
      await reject('The score or preview settings changed. Try the current score again.');
      return;
    }
    const controls = manualButtons([]).rows().map(row => row.toJSON());
    await interaction.editReply({ flags: MessageFlags.IsComponentsV2, components: [...block, ...controls], allowedMentions: { parse: [] } });
    if (!await originalCurrent()) await interaction.editReply({ components: [
      { type: ComponentType.TextDisplay, content: 'The score or preview settings changed. Try the current score again.' }, ...controls],
      allowedMentions: { parse: [] } });
    return;
  }
  const mixedArticles = hasMixedArticleLinks(content, activeConfig.rewritePlatforms);
  if (mixedArticles || hasMixedYouTubeCommunityLinks(content, activeConfig.rewritePlatforms.filter(platform =>
    platform !== 'erome' || isEromeAvailable(config, interaction.guildId)))) {
    const attempt = createDeliveryAttempt({ requesterId: interaction.user.id, channelId: interaction.channelId, interactionId: interaction.id,
      guildId: interaction.guildId ?? undefined, mode: 'manual', skipPersonal, ...deliveryLabels(content) }, diagnostics, undefined, signal);
    try {
      attempt.context.trace?.setPath('explicit');
      attempt.finish('unsupported');
      await reject(mixedArticles ? ARTICLE_MIXED_GUIDANCE : COMMUNITY_MIXED_GUIDANCE);
    } finally { attempt.close(); }
    return;
  }
  // Labels are checked even when translation is disabled, before resolving or fetching any other supplied URL.
  const requestedLinks = manualLinks(content, activeConfig, interaction.guildId);
  if (requestedLinks.some(link => parseSocialUrl(link.source)?.platform === 'x')) await defer();
  const tweetSources = activeConfig.rewritePlatforms.includes('x') ? { lookupTweetStatus, lookupTweet, translateTweet } : {};
  const translate = config.translateTweets && preferences.translateTweets !== false;
  let tweetDelivery = await prepareTweetDelivery(requestedLinks.map(link => link.source).join('\n'), tweetSources, translate);
  const withholdSensitive = () => interaction.editReply({ content: sensitiveTweetNotice(tweetDelivery.sourceUrls),
    embeds: [], components: [], attachments: [], flags: MessageFlags.SuppressEmbeds,
    allowedMentions: { parse: [], repliedUser: false } });
  if (signal?.aborted || !preferencesCurrent() || !interaction.isChatInputCommand() &&
      (interaction.targetMessage.content !== sourceContent || interaction.targetMessage.editedTimestamp !== sourceEditedAt)) {
    await reject('The source or link settings changed, or preparation was cancelled. The original is unchanged; try again.');
    return;
  }
  if (tweetDelivery.blocked) {
    await withholdSensitive();
    return;
  }
  if (normalizeMobileLinks && hasMobileShareLinks(content, activeConfig.rewritePlatforms)) {
    // Share redirects can exceed Discord's acknowledgement window.
    await defer();
    try { content = (await normalizeMobileLinks(content, activeConfig.rewritePlatforms, signal)).content; }
    catch { /* Keep the caller's original links if resolution is unavailable. */ }
    if (signal?.aborted || !preferencesCurrent()) {
      await reject('Link settings changed or preparation was cancelled. The original post is unchanged; try again.');
      return;
    }
  }
  const eromeAllowed = () => interaction.inGuild() && isEromeAvailable(config, interaction.guildId) && canPreviewErome(interaction.channel,
    interaction.guildId ? serverPreferences?.(interaction.guildId)?.eromeChannels : undefined);
  const communityLinks = activeConfig.rewritePlatforms.includes('youtube') ? findYouTubeCommunityLinks(content, 6) : [];
  const articleLinks = findAuthoredLinks(content, activeConfig.rewritePlatforms);
  if (articleLinks.length > 3) {
    await reject('Choose at most three articles for one preview. The original message is unchanged.');
    return;
  }
  const links = manualLinks(content, activeConfig, interaction.guildId, communityLinks.length ? 6 : 3)
    .filter(link => !parseYouTubeUrl(link.source) || preferences.platforms?.youtube !== false);
  // Resolved share links can deduplicate and admit a previously out-of-window X post.
  // Complete the snapshot against exactly the final links before any publication.
  tweetDelivery = await prepareTweetDelivery(links.map(link => link.source).join('\n'), tweetSources, translate, tweetDelivery);
  if (signal?.aborted || !preferencesCurrent() || !interaction.isChatInputCommand() &&
      (interaction.targetMessage.content !== sourceContent || interaction.targetMessage.editedTimestamp !== sourceEditedAt)) {
    await reject('The source or link settings changed, or preparation was cancelled. The original is unchanged; try again.');
    return;
  }
  if (tweetDelivery.blocked) { await withholdSensitive(); return; }
  if (communityLinks.length && (communityLinks.length > 5 || links.length > 5)) {
    await reject('Choose at most five posts for one community preview. The original message is unchanged.');
    return;
  }
  if (findEromeLinks(content).length && !isEromeAvailable(config, interaction.guildId) && !links.length) {
    await reject(EROME_UNAVAILABLE);
    return;
  }
  if (links.some(link => parseEromeUrl(link.source)) && !eromeAllowed()) {
    await reject('Erome requires an age-restricted server channel or a thread in one.');
    return;
  }
  if (!links.length) {
    await reject('No supported post link found. Choose a public article, an Instagram, TikTok, X/Twitter, YouTube, Bluesky or Reddit post, a Facebook Reel or video, or a Twitch clip.' +
      (isEromeAvailable(config, interaction.guildId) ? ' Erome albums also work in allowed server channels.' : '') +
      ' Links inside <angle brackets>, spoilers or code are skipped.');
    return;
  }
  const tweetTranslator = config.translateTweets && preferences.translateTweets !== false &&
    links.some(link => parseSocialUrl(link.source)?.platform === 'x') ? tweetDelivery.translateTweet : undefined;
  const eromeSource = links.find(link => parseEromeUrl(link.source))?.source;
  if (eromeSource && !interaction.appPermissions?.has(PermissionFlagsBits.AttachFiles)) {
    await reject('Linky needs Attach Files permission to post an Erome video preview.');
    return;
  }
  const eromeBudget = attachmentBudget(interaction.attachmentSizeLimit);
  if (eromeSource && !eromeBudget) {
    await reject('Discord has not provided a usable file upload limit for this preview. The album is unchanged.');
    return;
  }
  await defer();
  // Every final Bluesky link, alone or beside others, is checked before any media preparation or fixer card.
  const checkBluesky = () => prepareBlueskyDelivery(links.map(link => link.source).join('\n'), lookupBluesky);
  const withheldBluesky = (check: BlueskyDeliverySnapshot): InteractionEditReplyOptions => ({ content: withheldBlueskyNotice(check),
    embeds: [], components: [], attachments: [], flags: MessageFlags.SuppressEmbeds, allowedMentions: { parse: [], repliedUser: false } });
  const blueskyDelivery = await checkBluesky();
  if (blueskyDelivery.blocked) {
    await interaction.editReply(withheldBluesky(blueskyDelivery));
    return;
  }
  const progress = createDeliveryProgress(text => interaction.editReply({ content: text, allowedMentions: { parse: [] } }), { delayMs: 500 });
  const attempt = createDeliveryAttempt({ requesterId: interaction.user.id, channelId: interaction.channelId, interactionId: interaction.id,
    guildId: interaction.guildId ?? undefined, mode: 'manual', skipPersonal, ...deliveryLabels(links.map(link => link.source).join('\n')) },
    diagnostics, progress.update, signal);
  const context = attempt.context;
  const providerAttempts: ProviderAttempt[] = [];
  let previewWatch: PreviewWatch | undefined;
  let media: EromeMedia | null = null;
  try {
    const { buttons, rows: buttonRows } = manualButtons(links);
    // After an unconfirmed post block the card is a follow-up message; later edits go to it.
    let cardReply: string | undefined;
    // Once the cards are a Components V2 block, Discord accepts later text only as a component.
    let drawn = false;
    const respond = (payload: InteractionEditReplyOptions) => {
      const current: InteractionEditReplyOptions = drawn && payload.content ? { flags: MessageFlags.IsComponentsV2, content: null, embeds: [], attachments: [],
        components: [{ type: ComponentType.TextDisplay, content: payload.content }, ...buttonRows().map(row => row.toJSON())],
        allowedMentions: { parse: [] } } : payload;
      return interaction.editReply(cardReply ? { ...current, message: cardReply } : current);
    };
    const stopChangedPreferences = async () => {
      if (preferencesCurrent()) return false;
      attempt.finish('disabled');
      const eromeRevoked = eromeSource && (!eromeAllowed() ||
        interaction.guildId && serverPreferences?.(interaction.guildId)?.platforms?.erome === false);
      await respond({ content: eromeRevoked
        ? 'Erome previews are no longer allowed here. The album is unchanged and available below.'
        : 'Link settings changed while the preview was being prepared. The original post is unchanged and available below.',
        embeds: [], attachments: [], flags: MessageFlags.SuppressEmbeds, components: buttonRows(), allowedMentions: { parse: [] } });
      return true;
    };
    // Labels, or the means to read them, can change during any other work: checked again right before each publication.
    const stopWithheldBluesky = async (block = false) => {
      const check = await checkBluesky();
      if (!check.blocked) return false;
      if (check.blocked === 'restricted') attempt.discard();
      else attempt.finish('unavailable');
      // A published block accepts later text only as a component.
      await respond(block ? { flags: MessageFlags.IsComponentsV2, content: null, embeds: [], attachments: [],
        components: [{ type: ComponentType.TextDisplay, content: withheldBlueskyNotice(check) }],
        allowedMentions: { parse: [], repliedUser: false } } : withheldBluesky(check));
      return true;
    };
    const sourceCurrent = async () => !context.signal?.aborted && await originalCurrent() && !context.signal?.aborted;
    const community = communityLinks.length
      ? await prepareYouTubeCommunityPosts(communityLinks, lookupYouTubeCommunity, context.signal) : [];
    if (await stopChangedPreferences()) return;
    if (community === null || community.length && !await sourceCurrent()) {
      await progress.stop();
      attempt.finish(context.signal?.aborted ? 'cancelled' : 'unavailable');
      await interaction.editReply({ content: 'The community preview could not be verified, or its source changed. The original is unchanged.',
        components: buttonRows(), allowedMentions: { parse: [] } });
      return;
    }
    if (articleLinks.length) context.trace?.setPath('explicit');
    const articleStage = articleLinks.length ? context.trace?.startStage('resolve') : undefined;
    const prepared = articleLinks.length ? await prepareArticlePosts(articleLinks, lookupArticle, context.signal, interaction.guildId) : [];
    // Truth Social and LinkedIn media is uploaded with its card; without Attach Files the card links the original addresses.
    const articles = prepared && fitArticleFiles(prepared,
      !interaction.inGuild() || Boolean(interaction.appPermissions?.has(PermissionFlagsBits.AttachFiles)), eromeBudget);
    articleStage?.finish(articles ? 'ok' : 'unavailable');
    if (await stopChangedPreferences()) return;
    if (articles === null || articles.length && !await sourceCurrent()) {
      await progress.stop();
      attempt.finish(context.signal?.aborted ? 'cancelled' : 'unavailable');
      await interaction.editReply({ content: findPixivLinks(content).length ? 'Pixiv preview unavailable: restricted or unverified rating/visibility, deleted, unsupported ugoira, invalid gallery or failed request. Use /diagnose for recent observations. The original is unchanged.' : articleLinks.some(link => parseLeetifyUrl(link)) ? 'The Leetify match could not be shown. A server manager can check access with /leetify. Never send a key in Discord. A match Leetify has not finished processing also stays unavailable. The original is unchanged.' : 'The page preview could not be verified, or its source changed. The original is unchanged. Usable public metadata, a public PDF or a supported publisher link card is required.',
        embeds: [], components: buttonRows(), allowedMentions: { parse: [] } });
      return;
    }
    const explicitPosts = [...community, ...articles];
    const video = links.length === 1 && activeConfig.rewritePlatforms.includes('youtube') ? parseYouTubeUrl(links[0].source) : null;
    if (video && !interaction.guildId && lookupYouTube && preferences.youtubeDisplay !== 'preview') {
      buttons.splice(1, 0, directVideoButton(replies && preferences.youtubeDisplay !== 'counts'));
    }
    const previewName = articles.length ? 'article' : community.length ? 'community' : video ? 'video' : 'translated';
    const checkSource = explicitPosts.length > 0 || Boolean(tweetTranslator) || Boolean(video);
    if (explicitPosts.length) context.trace?.setPath('explicit');
    const stopChangedSource = async () => {
      if (!checkSource || await sourceCurrent()) return false;
      if (await stopChangedPreferences()) return true;
      attempt.finish(context.signal?.aborted ? 'cancelled' : 'unavailable');
      await respond({ content: `The source changed or became unavailable. The ${previewName} preview was removed; the original is unchanged.`,
        embeds: [], attachments: [], components: buttonRows(), allowedMentions: { parse: [] } });
      return true;
    };
    if (eromeSource) progress.update({ stage: 'resolve', state: 'running' });
    media = eromeSource && eromeAllowed() && links.length === 1 && findEromeLinks(content).length === 1 && onlyEromeLinks(content) &&
      prepareEromeMedia && bindEromeMedia && releaseEromeMedia
      ? await prepareEromeMedia(eromeSource, { context }).catch(() => null) : null;
    if (signal?.aborted) return;
    if (media) {
      await publishHostedErome({ interaction, attempt, progress, media, source: eromeSource!, fixed: links[0].fixed,
        buttons, buttonRows, eromeAllowed, preferencesCurrent, privateResponse, bindEromeMedia: bindEromeMedia!,
        releaseEromeMedia: releaseEromeMedia!, albums, observePreview });
      return;
    }
    const onStage: EromeProgress = stage => {
      progress.update({ stage: stage === 'queued' ? 'queue' : stage === 'downloading' ? 'download' : 'convert',
        state: 'running', ...(stage === 'cached' ? { cache: 'hit' as const } : {}) });
    };
    if (eromeSource) context.trace?.setPath('attachment');
    const erome = eromeSource && eromeAllowed() && prepareErome && !context.signal?.aborted
      ? await prepareErome(eromeSource, onStage, { maxBytes: eromeBudget, context }).catch(() => null) : null;
    await progress.stop();
    if (signal?.aborted) return;
    if (await stopChangedPreferences()) return;
    if (context.signal?.aborted || eromeSource && (!erome || !eromeAllowed() || !fitsAttachmentBudget(erome.file, eromeBudget))) {
      attempt.finish(context.signal?.aborted ? 'timeout' : eromeSource && !eromeAllowed() ? 'disabled' : 'unavailable');
      await interaction.editReply({ content: context.signal?.aborted
        ? 'This preview reached its time limit. The original post is unchanged; try again later.'
        : !eromeAllowed() ? 'Erome previews are no longer allowed here. The album is unchanged.'
          : 'The Erome preview could not be prepared within its limits. The album is unchanged. Retry later if the source is busy or unavailable.',
        components: buttonRows(), allowedMentions: { parse: [] } });
      return;
    }
    let rendered = links.map(link => link.fixed).join('\n');
    const original = links.map(link => link.source).join('\n');
    // Translate only the selected X sources; retain the prepared rendering of every other link.
    const tweetInput = links.map(link => parseSocialUrl(link.source)?.platform === 'x' ? link.source : link.fixed).join('\n');
    let tweetPresentation = tweetTranslator
      ? await translateRepost(tweetInput, activeConfig.rewritePlatforms, tweetTranslator, 1800) : null;
    const tweetFiles = tweetPresentation?.translationFiles ?? [];
    const tweetBytes = tweetFiles.reduce((total, file) => total + (Buffer.isBuffer(file.attachment) ? file.attachment.length : Infinity), 0);
    if (tweetFiles.length && (interaction.inGuild() && !interaction.appPermissions?.has(PermissionFlagsBits.AttachFiles) ||
        !tweetFiles.every(file => fitsAttachmentBudget(file, eromeBudget)) ||
        tweetBytes + (erome && Buffer.isBuffer(erome.file.attachment) ? erome.file.attachment.length : 0) > eromeBudget)) {
      tweetPresentation = null;
    }
    // A lone X post is one block in any language; the translation setting decides only which words it shows.
    let loneTweet: TweetTranslation | undefined;
    let loneBluesky: BlueskyPost | undefined;
    const tweetPanel = tweetDelivery.lookupTweet && links.length === 1 && parseSocialUrl(links[0].source)?.platform === 'x'
      ? await tweetPostPanel(links[0].source, activeConfig.rewritePlatforms, async (id) => { const tweet = await tweetDelivery.lookupTweet!(id); loneTweet = tweet ?? undefined; return tweet; }, Boolean(tweetTranslator)) : undefined;
    const blueskyPanel = !tweetPanel && links.length === 1 && parseSocialUrl(links[0].source)?.platform === 'bluesky'
      ? await blueskyPostPanel(links[0].source, activeConfig.rewritePlatforms, async id => { const post = await blueskyDelivery.lookupBluesky(id); loneBluesky = post ?? undefined; return post; }) : undefined;
    const presentation = await addInstagramMedia(original, tweetPresentation ?? { content: rendered }, lookupInstagram, 1800);
    if (context.signal?.aborted || !preferencesCurrent()) {
      attempt.finish(context.signal?.aborted ? 'timeout' : 'disabled');
      await reject('Link settings changed or preparation was cancelled. The original post is unchanged; try again.');
      return;
    }
    if (await stopChangedSource()) return;
    rendered = providerHealth?.preferContent(presentation.content) ?? presentation.content;
    if (erome) rendered += eromeNotice(erome.videoCount, erome.kind);
    const captionFreeInstagram = instagramShortcodes(presentation.instagramSources);
    const videoInstagram = instagramShortcodes(presentation.instagramVideos);
    const textStatusIds = new Set(presentation.textStatusIds), videoStatusIds = new Set(presentation.videoStatusIds);
    const expectations = () => withTweetSensitivity(repostExpectations(`${original}\n${presentation.mediaSources ?? ''}`, rendered, community, articles,
      { textStatusIds, videoStatusIds, captionFreeInstagram, videoInstagram }), tweetDelivery.sensitivity);
    let expected = expectations();
    const embeds = [...presentation.embeds ?? [], ...community.flatMap(post => post.embeds), ...articleEmbeds(articles)];
    const articleUploads = articleAttachments(articles);
    const files = [...presentation.translationFiles ?? [], ...erome ? [erome.file] : [], ...articleUploads];
    if (explicitPosts.length && (!communityEmbedBudget(embeds, expected.filter(item => !item.explicitEmbeds).length) || !await sourceCurrent())) {
      attempt.finish(context.signal?.aborted ? 'cancelled' : 'unavailable');
      await interaction.editReply({ content: `The complete ${previewName} preview exceeds the message limits, or its source changed. Share fewer posts; the original is unchanged.`,
        components: buttonRows(), allowedMentions: { parse: [] } });
      return;
    }
    const nativeExpected = expected.filter(item => !item.explicitEmbeds);
    // A lone post is one block: author, text and any media together, with no card beside it.
    const instagramPanel = presentation.instagramPanel;
    const hlsPosterFallback = !tweetPanel && loneTweet ? tweetPanelPosterFallback(loneTweet, '') : null;
    const panelMedia = tweetPanel?.media ?? hlsPosterFallback?.media ?? blueskyPanel?.media ?? instagramPanel?.media ?? [];
    // An X post's translated card or translation file is that post's fallback, not a second preview beside the block.
    const otherCards = !(tweetPanel || hlsPosterFallback) && Boolean(presentation.embeds?.length || presentation.translationFiles?.length);
    const postBlock = (tweetPanel || blueskyPanel || panelMedia.length) && links.length === 1 && !erome && !otherCards && !community.length && !articles.length
      ? tweetPanel ? tweetPanelComponents(tweetPanel.tweet, '')
        : hlsPosterFallback ? hlsPosterFallback.components
          : blueskyPanel ? blueskyPanelComponents(blueskyPanel, '') : instagramPanelComponents(instagramPanel!, '') : null;
    // Fetched while the preview is published and checked; the final edit adds it.
    const pendingComment = replies ? findTopComment({ tweet: loneTweet, bluesky: loneBluesky,
      linkedIn: links.length === 1 && articles.length === 1 ? articles[0].topComment : null },
      { lookupXReply, lookupBlueskyReply, translateTweets: translate }) : undefined;
    const commentWaitMs = loneTweet && translate ? TOP_COMMENT_TRANSLATED_WAIT_MS : undefined;
    let blockUnconfirmed = false;
    if (await stopWithheldBluesky()) return;
    if (postBlock) {
      context.trace?.setPath('explicit');
      const watcher = watchMessageMedia(interaction.client, interaction.channelId,
        value => panelMediaReady(value, panelMedia), { timeoutMs: 10_000,
          failed: value => panelMediaFailed(value, panelMedia),
          ...(probeMedia ? { served: value => panelMediaServed(value, panelMedia, probeMedia) } : {}) });
      try {
        // An unconfirmed X or Bluesky block is replaced by the card below; Instagram keeps the block's notice.
        blockUnconfirmed = await publishManualMediaBlock({ interaction, attempt, block: postBlock, files: [], buttonRows,
          // A text-only block has nothing for Discord to load.
          verifyMedia: async message => !panelMedia.length || watcher.verify(message, () => interaction.fetchReply()),
          preferencesCurrent, sourceCurrent, pendingComment, commentWaitMs, expected: [], observePreview,
          fallback: Boolean(tweetPanel || hlsPosterFallback || blueskyPanel),
          videoMetadata: panelMedia.length > 0 && !(hlsPosterFallback && !tweetPanel) }) === 'unconfirmed';
      } finally { watcher.close(); }
      if (blockUnconfirmed && tweetPanel) {
        const posterFallback = tweetPanelFallback(tweetPanel.tweet, '');
        if (posterFallback) {
          const posterWatcher = watchMessageMedia(interaction.client, interaction.channelId,
            value => panelMediaReady(value, posterFallback.media), { timeoutMs: 10_000,
              failed: value => panelMediaFailed(value, posterFallback.media),
              ...(probeMedia ? { served: value => panelMediaServed(value, posterFallback.media, probeMedia) } : {}) });
          try {
            blockUnconfirmed = await publishManualMediaBlock({ interaction, attempt, block: posterFallback.components, files: [], buttonRows,
              verifyMedia: message => posterWatcher.verify(message, () => interaction.fetchReply()),
              preferencesCurrent, sourceCurrent, pendingComment, commentWaitMs, expected: [], observePreview,
              fallback: true, videoMetadata: false }) === 'unconfirmed';
          } finally { posterWatcher.close(); }
        }
      }
      if (!blockUnconfirmed) return;
      if (await stopWithheldBluesky(true)) return;
      context.trace?.setPath('native');
    }
    const inlineVideo = !erome && !presentation.embeds?.length && !community.length && !presentation.translationFiles?.length
      ? articleVideoComponents(articles, rendered) : null;
    const inlineErome = erome && !presentation.embeds?.length && !community.length && !articles.length &&
      !presentation.translationFiles?.length && onlyEromeLinks(original) ? uploadedMediaComponents(erome.file.name, rendered) : null;
    const inlineBlock = inlineVideo ?? inlineErome;
    if (inlineBlock) {
      await publishManualMediaBlock({ interaction, attempt, block: inlineBlock, files, buttonRows,
        verifyMedia: async message => inlineVideo ? messageHasArticleVideo(message.components, articles)
          : messageHasUploadedMedia(message.components, erome!.file.name) && await verifyErome(message, erome!.file),
        failureText: eromeSource ? () => eromeAllowed()
          ? 'The media preview could not be confirmed. The album is unchanged and available below.'
          : 'Erome previews are no longer allowed here. The album is unchanged and available below.' : undefined,
        preferencesCurrent: () => preferencesCurrent() && (!eromeSource || eromeAllowed()), sourceCurrent, pendingComment, expected, observePreview });
      return;
    }
    previewWatch = nativeExpected.length ? armPreview?.(interaction.channelId, nativeExpected, context) : undefined;
    const publishStage = context.trace?.startStage('publish');
    const card = { content: rendered, ...(embeds.length ? { embeds } : {}), ...(files.length ? { files } : {}),
      components: buttonRows(), allowedMentions: { parse: [] as never[] } };
    if (!blockUnconfirmed && await stopChangedPreferences()) return;
    // A Components V2 reply cannot become a card. The card is sent first, then the block is deleted, so the
    // requester is never left without a response.
    let message = blockUnconfirmed
      ? await interaction.followUp({ ...card, ...(privateResponse ? { flags: MessageFlags.Ephemeral as const } : {}) })
      : await interaction.editReply(card);
    if (blockUnconfirmed) {
      cardReply = message.id;
      await interaction.deleteReply();
      if (await stopChangedPreferences()) return;
    }
    publishStage?.finish();
    const attempted = new Set<string>();
    const eromeVerified = erome && !context.signal?.aborted ? await verifyErome(message, erome.file) : false;
    // A user-installed command can answer in a DM or a server without Linky: no Gateway update arrives there and the
    // bot cannot read the channel. The interaction's own webhook can always read its reply.
    const reply = (published: Message) => ({ id: published.id, channelId: published.channelId, author: published.author,
      embeds: published.embeds, fetch: () => cardReply ? interaction.fetchReply(cardReply) : interaction.fetchReply() });
    const verify = async (): Promise<PreviewResult> => {
      if (context.signal?.aborted || eromeSource && !eromeAllowed()) return { ok: false, missing: [...expected], videoMetadata: false };
      const stage = context.trace?.startStage('preview');
      const published = reply(message);
      const result = await verifyPublishedPreviews(published, expected, {
        verifyNative: native => previewWatch?.verify(published) ?? verifyPreview(published, native),
        contentVerified: textStatusIds.size > 0 || eromeVerified,
      });
      stage?.finish(context.signal?.aborted ? 'timeout' : result.ok ? 'ok' : 'unavailable');
      return { ...result, ok: !context.signal?.aborted && result.ok && (!erome || eromeVerified), videoMetadata: result.videoMetadata || eromeVerified && erome?.kind !== 'image' };
    };
    let preview = await verify();
    if (await stopChangedPreferences()) return;
    providerAttempts.push({ expected, result: preview });
    observePreview?.(expected, preview);
    for (let attempt = 0; !preview.ok && attempt < 2 && !context.signal?.aborted && (!eromeSource || eromeAllowed()); attempt++) {
      if (await stopChangedPreferences()) return;
      const recovered = nextProviderContent(rendered, preview.missing, attempted,
        providerHealth ? (candidates, item) => providerHealth.order(candidates, item) : undefined);
      if (recovered === rendered) break;
      if (await stopWithheldBluesky() || await stopChangedPreferences()) return;
      rendered = recovered;
      expected = expectations();
      previewWatch?.close();
      const native = expected.filter(item => !item.explicitEmbeds);
      previewWatch = native.length ? armPreview?.(interaction.channelId, native, context) : undefined;
      message = await respond({ content: rendered, embeds, allowedMentions: { parse: [] } });
      preview = await verify();
      if (await stopChangedPreferences()) return;
      providerAttempts.push({ expected, result: preview });
      observePreview?.(expected, preview);
    }
    if (checkSource && !await sourceCurrent()) {
      if (await stopChangedPreferences()) return;
      attempt.finish(context.signal?.aborted ? 'cancelled' : 'unavailable');
      await respond({ content: `The source changed or became unavailable. The ${previewName} preview was removed; the original is unchanged.`,
        embeds: [], attachments: [], components: buttonRows(), allowedMentions: { parse: [] } });
      return;
    }
    if (eromeSource && !eromeAllowed()) {
      attempt.finish('disabled');
      await respond({ content: 'Erome previews are no longer allowed here. The album is unchanged.',
        attachments: [], embeds: [], allowedMentions: { parse: [] } });
      return;
    }
    if (await stopChangedPreferences()) return;
    if (!preview.ok || context.signal?.aborted) await respond({ content: rendered + (context.signal?.aborted
      ? '\n-# This preview reached its time limit. The original post link is available below; try again later.'
      : '\n-# A useful preview could not be confirmed. The original post link is available below.'),
      // Removing a card would show its uploads as loose attachments; keep only the message's own files, not a card's video.
      ...(articles.length ? { embeds: [], ...(articleUploads.length
        ? { attachments: [...message.attachments.values()].filter(file => !isArticleVideo(file.name)) } : {}) } : {}),
      ...(erome && !eromeVerified ? { attachments: [] } : {}), allowedMentions: { parse: [] } });
    // Discord draws previews below the message text, so only a card, which holds the comment inside, gets one here.
    const topComment = preview.ok && articles.length === 1 && embeds.length === 1 ? await topCommentInTime(pendingComment, context.signal) : null;
    // Linky's own cards become the block an X post gets, when the reply holds nothing else.
    const cardPost = preview.ok && embeds.length && !presentation.embeds?.length && files.length === articleUploads.length &&
      expected.every(item => item.explicitEmbeds) ? cardBlocks(embeds, '') : null;
    const commentCard = topComment ? cardWithTopComment(embeds[0], topComment.text) : null;
    const redditPost = preview.ok && links.length === 1 && expected.length === 1 && expected[0].platform === 'reddit' && !files.length && !embeds.length
      ? await redditBlock(reply(message), expected[0].source, '', lookupRedditTitle,
        activeConfig.rewritePlatforms.includes('articles') ? lookupArticle : undefined) : null;
    if (await stopChangedPreferences()) return;
    if (await stopChangedSource()) return;
    // The confirmed card stays as it is when Discord refuses this optional edit.
    const redrawn = redditPost ?? (cardPost && topComment ? blockWithTopComment(cardPost, topComment) : cardPost);
    if (redrawn) await publishPostBlock(redrawn, block => respond({ flags: MessageFlags.IsComponentsV2, content: null, embeds: [],
      ...(articleUploads.length ? { attachments: [], files: blockAttachments(articles, block) } : {}),
      components: [...block, ...buttonRows().map(row => row.toJSON())], allowedMentions: { parse: [] } }),
    { client: interaction.client, channelId: interaction.channelId, probeMedia, refetch: reply(message).fetch }).then(() => { drawn = true; }, () => {});
    // The cards may have gone up again after their source or settings changed.
    if (cardPost && drawn) {
      if (await stopChangedPreferences()) return;
      if (await stopChangedSource()) return;
    }
    if (commentCard && !drawn) {
      await respond({ components: buttonRows(), embeds: [commentCard], allowedMentions: { parse: [] } });
      if (await stopChangedPreferences()) return;
      if (await stopChangedSource()) return;
    }
    if (video && preview.ok && lookupYouTube && !privateResponse) {
      const direct = !interaction.guildId;
      // A user install can reply where the bot cannot fetch and clean up the original a day later.
      const canEnrich = () => !interaction.guildId || Boolean(
        historyAccess &&
        youtubeInScope?.(interaction.guildId, interaction.channelId,
          interaction.channel?.isThread() ? interaction.channel.parentId ?? undefined : undefined));
      if (canEnrich()) {
        await enrichManualYouTube({ interaction, message, video, content: rendered, direct, replies, lookupYouTube, publishYouTube,
          display: preferences.youtubeDisplay, signal: context.signal, current: async () => await sourceCurrent() && canEnrich() });
        if (await stopChangedPreferences() || await stopChangedSource()) return;
      }
    }
    attempt.finish(context.signal?.aborted ? 'timeout' : preview.ok ? articles.some(post => post.partial) ? 'partial' : 'confirmed' : 'metadata-unconfirmed');
  } catch (error) {
    attempt.finish(context.signal?.aborted ? 'timeout' : 'discord-failure');
    throw error;
  } finally {
    await progress.stop();
    previewWatch?.close();
    providerHealth?.recordRecovery(providerAttempts);
    if (media?.reservation) await cancelMediaReservation?.(media.reservation).catch(() => {});
    attempt.close();
  }
}

export async function removeManual(interaction: ButtonInteraction, releaseEromeMedia?: (messageId: string) => Promise<void>, cleanupReplies?: (target: ReplyCleanupTarget) => Promise<void>, reserveReplies?: (target: ReplyCleanupTarget) => Promise<void>, releaseReplies?: (threadId: string) => Promise<void>): Promise<boolean> {
  if (interaction.customId !== 'linky:remove-manual') return false;
  const message = interaction.message;
  // Discord supplies this metadata; a custom ID or display name is never authority.
  const owner = message.interactionMetadata?.user.id;
  if (message.author.id !== interaction.client.user.id || message.webhookId !== interaction.applicationId ||
      !owner || interaction.user.id !== owner) {
    await interaction.reply({ content: 'Only the person who requested this preview can remove it.',
      flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return true;
  }
  await interaction.deferUpdate();
  try {
    if (interaction.guildId) await reserveReplies?.({ guildId: interaction.guildId, channelId: interaction.channelId, threadId: message.id });
    try { await interaction.deleteReply(); }
    finally { if (interaction.guildId) await releaseReplies?.(message.id); }
    if (interaction.guildId) await cleanupReplies?.({ guildId: interaction.guildId, channelId: interaction.channelId, threadId: message.id });
    await releaseEromeMedia?.(message.id);
  } catch {
    await interaction.followUp({ content: 'Could not remove this preview. Try again.',
      flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
  return true;
}
