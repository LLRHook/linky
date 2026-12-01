/** Escape arbitrary text only outside masked labels: Discord does not interpret escapes inside them. */
export const escapePlainText = (text: string): string => text.replace(/[\\`*_{}\[\]()<>~|#+\-]/g, '\\$&');

/** URL-looking words need code spans: backslash escapes outside code still permit Discord autolinks.
 * Backticks terminate a word and are escaped outside the spans, so source backticks cannot close a span. */
export function literalLinkText(text: string): string {
  // `*`, not `+`: a backtick right after the scheme must still close a span, or Discord autolinks the rest.
  const urls = /(?:(?:https?|ftp):\/\/|www\.|discord\.gg\/|discord(?:app)?\.com\/invite\/)[^\s`]*/gi;
  let result = '', cursor = 0;
  for (const match of text.matchAll(urls)) {
    result += escapePlainText(text.slice(cursor, match.index)) + '`' + match[0] + '`';
    cursor = match.index + match[0].length;
  }
  return result + escapePlainText(text.slice(cursor));
}

/** Render author metadata as literal text, including Discord mentions. */
export const escapeAuthorText = (text: string): string => literalLinkText(text).replace(/@/g, '@\u200b');

/**
 * Keep conservative labels masked; other text is escaped beside a fixed Link label.
 * Discord shows a masked link whose label carries a URL scheme as raw Markdown, so those labels are literal too.
 * The caller supplies a checked HTTPS target without literal angle brackets.
 */
export function inlineLink(text: string, target: string): string {
  return /^[\p{L}\p{N} .,:/?=&%+@#'!…\-]+$/u.test(text) && !/(?:https?|ftp):\/\//i.test(text)
    ? `[${text}](<${target}>)`
    : `${literalLinkText(text)} [Link](<${target}>)`;
}
