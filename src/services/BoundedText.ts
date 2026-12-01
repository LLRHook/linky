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
