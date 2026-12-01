/** Bound already-cleaned plain text by UTF-16 budget without cutting a code point. */
export function boundedPlainText(value: string, limit: number): string {
  if (value.length <= limit) return value;
  let result = '';
  for (const point of value) {
    if (result.length + point.length > limit - 1) break;
    result += point;
  }
  return result.trimEnd() + '…';
}

/** Keep escape pairs, mention guards and Unicode code points atomic within an escaped text budget. */
export function boundedEscapedText(value: string, limit: number, trim = false, reserve = 1): string {
  if (value.length <= limit) return value;
  const tokens = value.match(/\\.|@\u200b|[^\\]/gsu) ?? [];
  let result = '';
  for (const token of tokens) {
    if (result.length + token.length > limit - reserve) break;
    result += token;
  }
  return (trim ? result.trimEnd() : result) + '…';
}
