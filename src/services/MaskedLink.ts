/** Escape arbitrary text only outside masked labels: Discord does not interpret escapes inside them. */
export const escapePlainText = (text: string): string => text.replace(/[\\`*_{}\[\]()<>~|#+\-]/g, '\\$&');

/** Render author metadata as literal text, including Discord mentions. */
export const escapeAuthorText = (text: string): string => escapePlainText(text).replace(/@/g, '@\u200b');

/**
 * Keep conservative labels masked; other text is escaped beside a fixed Link label.
 * The caller supplies a checked HTTPS target without literal angle brackets.
 */
export function inlineLink(text: string, target: string): string {
  return /^[\p{L}\p{N} .,:/?=&%+@#'!…\-]+$/u.test(text)
    ? `[${text}](<${target}>)`
    : `${escapePlainText(text)} [Link](<${target}>)`;
}
