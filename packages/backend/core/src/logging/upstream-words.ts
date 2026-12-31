/** The most of a vendor's sentence one log line holds. */
const MAX_CODE_POINTS = 500;

/** What a system we do not run said, short enough for a log line. */
export function boundUpstreamWords(words: string): string {
  const points = Array.from(words);
  if (points.length <= MAX_CODE_POINTS) return words;
  return `${points.slice(0, MAX_CODE_POINTS - 1).join('')}…`;
}
