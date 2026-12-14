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

/**
 * Seconds of media the encoder produces per second, measured only while it is allowed to run: a
 * pause, a hold or a new start begins the measurement again. A live source that arrives in
 * bursts (an HLS source with long pieces) only averages out over a long span, hence the minimum.
 */
export class EncodingPace {
  private from: { at: number; media: number } | null = null;
  private last: { at: number; media: number } | null = null;
  constructor(private readonly minimumSeconds = 45) {}
  reset() {
    this.from = this.last = null;
  }
  /** `at` in ms, `media` in seconds of the broadcast. */
  sample(at: number, media: number) {
    if (!Number.isFinite(at) || !Number.isFinite(media)) return;
    this.from ??= { at, media };
    this.last = { at, media };
  }
  rate(): number | null {
    if (!this.from || !this.last) return null;
    const seconds = (this.last.at - this.from.at) / 1000;
    return seconds >= this.minimumSeconds ? (this.last.media - this.from.media) / seconds : null;
  }
}

/**
 * Whether the encoder cannot keep real time: every device then waits for pieces that come late.
 * It takes 10% to say so and stays said until it is clearly back, so it does not flicker.
 */
export const encoderBehind = (rate: number | null, behind: boolean) =>
  rate === null ? behind : behind ? rate < 0.97 : rate < 0.9;
