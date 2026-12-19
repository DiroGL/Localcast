/**
 * How much margin a player keeps against a bad connection.
 *
 * Fixed profiles and an automatic mode. In automatic every device starts with the short profile
 * (the behaviour before this existed) and moves to the next one only when it has stalled itself,
 * so a good connection pays nothing and a bad one does not make the others download more. The
 * longest profile, a minute of a film, is only ever chosen by hand, and so is the opposite one,
 * "none", for a device that stutters while it keeps a margin. The server sends the profiles
 * inside the stream state, so no player keeps its own table.
 */
export type BufferMode = 'auto' | 'none' | 'short' | 'balanced' | 'long' | 'max';
export const BUFFER_MODES: readonly BufferMode[] = [
  'auto',
  'none',
  'short',
  'balanced',
  'long',
  'max',
];

export interface BufferPlan {
  /** Seconds a player holds ahead of its position. */
  ahead: number;
  /** The same for a film of a shared broadcast, which can be loaded further than a channel. */
  filmAhead: number;
  /**
   * Live: segments (2 s each) the player sits behind the edge, and segments to wait for. Never
   * under the three HLS asks for: a source that delivers in batches (an HLS source with 6 s
   * pieces) publishes three of ours at once and then nothing for 6 s, and one or two pieces
   * from the edge a player ran dry before each batch (measured: two stalls a minute).
   */
  edgePieces: number;
  startPieces: number;
  /** Emitir with a film: seconds the encoder may read ahead when it starts or jumps. */
  burst: number;
  /** Ver yo: the longest reserve in seconds, and the memory it may take in MiB. */
  localMax: number;
  localMiB: number;
  /** Ver yo: how fast the source is read to refill a reserve that was lost (1 = never faster). */
  refill: number;
  /** A player's attempts to load a piece and the longest wait between them, in ms. */
  retries: number;
  retryDelay: number;
  /** The source: reconnections, seconds to keep trying, and silence before it is given up. */
  reconnects: number;
  reconnectTotal: number;
  stallSeconds: number;
  /** Pieces of the list a television with a basic player is given (2 s each). */
  legacyPieces: number;
}

const long: BufferPlan = {
  ahead: 20,
  filmAhead: 20,
  edgePieces: 8,
  startPieces: 5,
  burst: 15,
  localMax: 45,
  localMiB: 192,
  refill: 1.25,
  retries: 12,
  retryDelay: 15000,
  reconnects: 8,
  reconnectTotal: 30,
  stallSeconds: 60,
  legacyPieces: 14,
};

export const BUFFER_PLANS: Record<Exclude<BufferMode, 'auto'>, BufferPlan> = {
  // The least HLS allows: a player holds one piece (2 s), the server never reads ahead of playback
  // and Ver yo never refills faster than real time. The 3 s of Ver yo are the floor of
  // localVodBufferSeconds (less than a piece could not be played). A cut is felt at once, so only
  // the patience with a failing source is Short's.
  none: {
    ahead: 2,
    filmAhead: 2,
    edgePieces: 3,
    startPieces: 1,
    burst: 0,
    localMax: 3,
    localMiB: 16,
    refill: 1,
    retries: 6,
    retryDelay: 8000,
    reconnects: 3,
    reconnectTotal: 8,
    stallSeconds: 25,
    legacyPieces: 6,
  },
  // What Localcast did before there was a choice, but three pieces from the edge instead of two.
  short: {
    ahead: 4,
    filmAhead: 4,
    edgePieces: 3,
    startPieces: 1,
    burst: 3,
    localMax: 12,
    localMiB: 64,
    refill: 1.25,
    retries: 6,
    retryDelay: 8000,
    reconnects: 3,
    reconnectTotal: 8,
    stallSeconds: 25,
    legacyPieces: 6,
  },
  balanced: {
    ahead: 10,
    filmAhead: 10,
    edgePieces: 5,
    startPieces: 3,
    burst: 8,
    localMax: 25,
    localMiB: 128,
    refill: 1.25,
    retries: 8,
    retryDelay: 10000,
    reconnects: 5,
    reconnectTotal: 15,
    stallSeconds: 40,
    legacyPieces: 9,
  },
  long,
  // A minute of a film, in a broadcast or in Ver yo, for no more memory than Long where a file
  // is heavy. A live channel has nothing further to load, so it behaves as with Long.
  max: { ...long, filmAhead: 60, burst: 60, localMax: 60 },
};

/**
 * Seconds of a shared film a player may see ahead when it starts at the end of a list by itself
 * (Chromecast, VLC, a television with a basic player). More and it would play ahead of the rest.
 */
export const OWN_PLAYER_REACH = long.burst;

/**
 * Seconds of a shared film that are already published past the shared position, at least: the
 * three pieces HLS asks a player to keep between itself and the end of a list. The position every
 * device is sent to waits for them, so a device that follows it never reaches the end of the list.
 */
export const SHARED_LEAD = 6;

/** What the server sends to the players: the plans in order, from the one to start with. */
export interface BufferSetting {
  mode: BufferMode;
  levels: BufferPlan[];
}

export function bufferMode(value: unknown): BufferMode {
  return BUFFER_MODES.includes(value as BufferMode) ? (value as BufferMode) : 'auto';
}

/** From this many devices on one broadcast, automatic mode stops at the middle profile. */
export const MANY_DEVICES = 4;

/**
 * Every device downloads the same pieces on its own, so a larger margin costs the home network
 * once per device and all of them fill it together when a broadcast starts. With many devices an
 * automatic profile therefore stops at the middle level; a profile chosen by hand is respected.
 */
export function bufferSetting(mode: unknown, devices = 1): BufferSetting {
  const chosen = bufferMode(mode);
  if (chosen !== 'auto') return { mode: chosen, levels: [BUFFER_PLANS[chosen]] };
  const levels = [BUFFER_PLANS.short, BUFFER_PLANS.balanced, BUFFER_PLANS.long];
  return { mode: chosen, levels: devices >= MANY_DEVICES ? levels.slice(0, 2) : levels };
}

/**
 * The plan the server itself uses. What the server does cannot depend on one device, so automatic
 * keeps what costs the provider or the network exactly as before (the short read-ahead of a
 * broadcast and the short list of a basic television) and takes the middle profile where it costs
 * nothing until needed: the local reserve is bounded disk, and a source that is failing is retried
 * and given time before the broadcast is ended. The silence allowed must always exceed the time
 * spent reconnecting, or a broadcast still reconnecting would be ended.
 */
export function serverPlan(mode: unknown): BufferPlan {
  const chosen = bufferMode(mode);
  if (chosen !== 'auto') return BUFFER_PLANS[chosen];
  const { short, balanced } = BUFFER_PLANS;
  return {
    ...short,
    localMax: balanced.localMax,
    localMiB: balanced.localMiB,
    retries: balanced.retries,
    retryDelay: balanced.retryDelay,
    reconnects: balanced.reconnects,
    reconnectTotal: balanced.reconnectTotal,
    stallSeconds: balanced.stallSeconds,
  };
}

/** A small VOD reserve; reduce it for high-bitrate sources to limit temporary storage. */
export function localVodBufferSeconds(
  bitrate?: number,
  plan: Pick<BufferPlan, 'localMax' | 'localMiB'> = BUFFER_PLANS.short,
): number {
  const bitsPerSecond =
    typeof bitrate === 'number' && Number.isFinite(bitrate) && bitrate > 0 ? bitrate : 8_000_000;
  return Math.max(
    3,
    Math.min(plan.localMax, Math.floor((plan.localMiB * 1024 * 1024 * 8) / bitsPerSecond)),
  );
}

export interface Stall {
  /** performance.now() when it started, in ms. */
  at: number;
  /** How long playback was stopped, in seconds. */
  seconds: number;
}
/**
 * Whether a device should move to the next profile: two stalls within a minute, or a single one of
 * three seconds. The first stall of a good connection (a source change, a seek) is forgiven.
 */
export function shouldEscalate(stalls: Stall[], now: number): boolean {
  const recent = stalls.filter((stall) => now - stall.at <= 60000);
  return recent.length >= 2 || recent.some((stall) => stall.seconds >= 3);
}

/** Seconds of video already loaded after the position being played. */
export function bufferedAhead(
  ranges: { length: number; start(index: number): number; end(index: number): number },
  time: number,
): number {
  for (let i = 0; i < ranges.length; i++)
    // A little tolerance: the position can sit a hair before the first frame loaded.
    if (ranges.start(i) <= time + 0.5 && ranges.end(i) > time) return ranges.end(i) - time;
  return 0;
}

/** What hls.js is given for one broadcast; the short plan equals its own defaults. */
export function hlsBuffering(
  plan: BufferPlan,
  context: { local: boolean; seekable: boolean; bitrate?: number },
) {
  const ahead = !context.seekable
    ? plan.ahead
    : context.local
      ? localVodBufferSeconds(context.bitrate, plan)
      : plan.filmAhead;
  return {
    maxBufferLength: ahead,
    maxMaxBufferLength: ahead,
    liveSyncDurationCount: plan.edgePieces,
    initialLiveManifestSize: plan.startPieces,
    fragLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: 10000,
        maxLoadTimeMs: 120000,
        timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 },
        errorRetry: {
          maxNumRetry: plan.retries,
          retryDelayMs: 1000,
          maxRetryDelayMs: plan.retryDelay,
        },
      },
    },
  };
}

/** A device that has gone this long without a stall goes back one profile. */
export const RELAX_AFTER_MS = 10 * 60 * 1000;

/**
 * The profile a device should use next. It rises one level when it stalls (see shouldEscalate),
 * falls one level after ten quiet minutes, and never leaves the levels the server allows, which
 * is how many devices on one network are kept from all asking for the most.
 */
export function nextBufferLevel(input: {
  level: number;
  levels: number;
  stalls: Stall[];
  now: number;
  changedAt: number;
}): number {
  const top = Math.max(0, input.levels - 1);
  const level = Math.min(Math.max(0, Math.floor(input.level) || 0), top);
  if (shouldEscalate(input.stalls, input.now)) return Math.min(top, level + 1);
  const lastStall = input.stalls.reduce((latest, stall) => Math.max(latest, stall.at), 0);
  const quiet = input.now - Math.max(lastStall, input.changedAt);
  return level > 0 && quiet >= RELAX_AFTER_MS ? level - 1 : level;
}
