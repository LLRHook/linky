/** Escape arbitrary text only outside masked labels: Discord does not interpret escapes inside them. */
export const escapeLinkText = (text: string): string => text.replace(/[\\`*_{}\[\]()<>~|#+\-]/g, '\\$&');

/** Preserve readable inline labels only when every character is conservatively Markdown-inert. */
export function inlineLink(text: string, target: string): string {
  return /^[\p{L}\p{N} .,:/?=&%+@#'!\-]+$/u.test(text)
    ? `[${text}](<${target}>)`
    : `${escapeLinkText(text)} [Link](<${target}>)`;
}
