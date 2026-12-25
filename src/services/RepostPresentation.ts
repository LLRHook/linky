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
  const shown = Array.from(name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim()).slice(0, 32).join('');
  return new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(shown ? `Shared by ${shown}` : 'Shared')
    .setCustomId(`${SHARER_CUSTOM_ID}${id}`).setDisabled(true);
}

export interface Sharer { id: string; name: string }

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
  if (sharer && buttons.length < 5) buttons.push(sharerButton(sharer));
  return buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

/** Quote plain leading context without pulling apart existing Markdown or URLs. */
export function formatLinkRepost(content: string, authorId: string, reply?: ReplyContext): string {
  const attribution = reply ? reply.authorId ? ` (reply to <@${reply.authorId}>)` : ' (reply)' : '';
  const credit = `> **Shared by <@${authorId}>**${attribution}${reply ? '\n' + formatReplyExcerpt(reply.excerpt) : ''}`;
  const fallback = `${credit}\n${content}`;
  // Start at the first URL, even if it is unrelated to X. Never extract a nested URL.
  const firstUrl = /[a-z][a-z\d+.-]*:\/\//i.exec(content);
  if (!firstUrl || firstUrl.index === 0) return fallback;
  const prefix = content.slice(0, firstUrl.index);
  // Replace one ordinary separator with the layout's line break. Preserve more
  // complex whitespace by leaving the entire body unchanged beneath the credit.
  if (!/[ \n]$/.test(prefix)) return fallback;
  const context = prefix.slice(0, -1);
  const lines = context.split('\n');
  if (/[\\`*_~|<>\[\](){}#]/.test(context) || lines.some((line) =>
    !line || /^\s|\s$/.test(line) || /^(?:[-+]|\d+[.)])\s/.test(line)
  )) return fallback;
  return `${credit}\n${lines.map((line) => `> ${line}`).join('\n')}\n${content.slice(firstUrl.index)}`;
}

