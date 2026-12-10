/**
 * Sparse text subtitles in the source defeat FFmpeg's -re: the encoder races ahead and the list
 * leaves viewers far past the broadcast position. Holds it at the reserve asked for, in seconds.
 */
export const holdAhead = (ahead: number, held: boolean, target = 8) =>
  held ? ahead > target - 1 : ahead >= target;

/** A paced VOD source may legitimately wait while already prepared media is played. */
export function playbackStalled(input: {
  now: number;
  progressAt: number;
  held: boolean;
  encodingEnded: boolean;
  seekable: boolean;
  position: number;
  encodedUntil: number;
  /** Silence in ms before it counts as stalled; a longer one gives a weak provider more time. */
  after?: number;
}) {
  return (
    !input.held &&
    !input.encodingEnded &&
    input.now - input.progressAt > (input.after ?? 25000) &&
    !(input.seekable && input.encodedUntil - input.position > 4)
  );
}
