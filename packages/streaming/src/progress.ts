/**
 * Sparse text subtitles in the source defeat FFmpeg's -re: the encoder races ahead and the
 * six-segment window leaves viewers far past the broadcast position. Holds it a few seconds ahead.
 */
export const holdAhead = (ahead: number, held: boolean) => (held ? ahead > 7 : ahead >= 8);

/** A paced VOD source may legitimately wait while already prepared media is played. */
export function playbackStalled(input: {
  now: number;
  progressAt: number;
  held: boolean;
  encodingEnded: boolean;
  seekable: boolean;
  position: number;
  encodedUntil: number;
}) {
  return (
    !input.held &&
    !input.encodingEnded &&
    input.now - input.progressAt > 25000 &&
    !(input.seekable && input.encodedUntil - input.position > 4)
  );
}
