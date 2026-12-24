/** Split newline- or comma-separated tokens (handles or muted topics). */
export function linesFromText(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function linesToText(lines: string[]): string {
  return lines.join("\n");
}