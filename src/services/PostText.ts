import { boundedPlainText } from './BoundedText';
import { escapePlainText } from './MaskedLink';
import { formatProse } from './TweetTranslation';

const CONTROLS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
/** An address people write without its scheme. */
const BARE_ADDRESS = /(?<![\w/.:@-])(?:www\.|discord\.gg\/|discord(?:app)?\.com\/invite\/)(?=[^\s<>`])/gi;
/** The units of formatted text that must not be cut: an escape, a whole masked link, a code span or a mention guard. */
const TOKENS = /\\.|\[[^[\]\n]*\]\(<[^<>\n]*>\)|`[^`\n]*`|@\u200b|[^]/gu;

function bounded(tokens: readonly string[], limit: number): string {
  if (tokens.reduce((total, token) => total + token.length, 0) <= limit) return tokens.join('');
  let result = '';
  for (const token of tokens) {
    if (result.length + token.length >= limit) break;
    result += token;
  }
  return `${result.trimEnd()}…`;
}

/**
 * The words of a linked post: no mentions or Markdown of their own, line breaks kept, and each address as a short
 * working link, as in an X post. Text over the limit ends in an ellipsis and never in half a link.
 */
export function postText(value: string, limit: number): string {
  const clean = value.replace(/\r\n?/g, '\n').replace(CONTROLS, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  const tokens = (formatProse(clean.replace(BARE_ADDRESS, 'https://$&')).match(TOKENS) ?? []).map(token => token === '@' ? '@\u200b' : token);
  return bounded(tokens, limit);
}

/** A name or title on one line, unescaped: an address reads as its site and path, which Discord does not link. */
export function plainLine(value: string, limit: number): string {
  return boundedPlainText(value.replace(/\n/g, ' ').replace(CONTROLS, ' ').replace(/https?:\/\/(?:www\.)?/gi, '').replace(/\s+/g, ' ').trim(), limit);
}

/** `plainLine` for places that render Markdown and mentions. */
export function lineText(value: string, limit: number): string {
  return bounded([...plainLine(value, Number.MAX_SAFE_INTEGER)].map(point => point === '@' ? '@\u200b' : escapePlainText(point)), limit);
}
