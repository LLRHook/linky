import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { parsePixivUrl } from './Pixiv';
import { mapLinks, visibleLink } from './LinkTokens';
import { parseSocialUrl } from './SocialProviders';
import { parseYouTubeUrl } from './YouTube';
import { parseYouTubeCommunityUrl } from './YouTubeCommunity';
import { parseEromeUrl } from './Erome';
import { parseArticleUrl } from './ArticlePreview';
import { copyLinkButton, originalPostButton } from './CopyLink';
import { formatReplyExcerpt, SHARER_CUSTOM_ID, type ReplyContext } from './ReplyContext';

export function originalPostUrl(source: string): string {
  const url = new URL(source);
  url.hash = '';
  return url.href;
}

/** The credit as a greyed-out button. Its id names the person, so a reply to the block can still name them. */
function sharerButton({ id, name }: Sharer): ButtonBuilder {
  const shown = Array.from((name ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim()).slice(0, 32).join('');
  return new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(shown ? `Shared by ${shown}` : 'Shared')
    .setCustomId(`${SHARER_CUSTOM_ID}${id}`).setDisabled(true);
}

export interface Sharer { id: string; name?: string }

export function repostControls(original: string, { retry = false, remove = true, sharer }: { retry?: boolean; remove?: boolean; sharer?: Sharer } = {}) {
  const urls = new Set<string>();
  mapLinks(original, (url, position) => {
    if (visibleLink(original, position)) {
      const source = parseSocialUrl(url)?.sourceUrl ?? parseYouTubeUrl(url)?.url ?? parseYouTubeCommunityUrl(url)?.url ?? parseEromeUrl(url)?.url ?? parsePixivUrl(url)?.url ?? parseArticleUrl(url);
      if (source) urls.add(originalPostUrl(source));
    }
    return url;
  });
  const buttons = [...urls].slice(0, retry ? 3 : 4).map(originalPostButton);
  // Room for Remove is kept even before it shows, so the row never loses a button when delivery completes.
  if (buttons.length && buttons.length < (retry ? 3 : 4)) buttons.push(copyLinkButton());
  if (retry) buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('Retry preview').setCustomId('linky:retry'));
  if (remove) buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('Remove').setCustomId('linky:remove'));
  if (sharer) buttons.push(sharerButton(sharer));
  // Discord allows five buttons in a row; only several links at once need a second one.
  return [0, 5].filter(start => buttons.length > start)
    .map(start => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(start, start + 5)));
}

/** The sharer's own words, under the message they answered when there is one; the sharer is named on the button. */
export function formatLinkRepost(content: string, reply?: ReplyContext): string {
  if (!reply) return content;
  const answered = `> **Reply${reply.authorId ? ` to <@${reply.authorId}>` : ''}**\n${formatReplyExcerpt(reply.excerpt)}`;
  return content ? `${answered}\n${content}` : answered;
}
