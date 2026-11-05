export async function requestPlayback(
  video: Pick<HTMLMediaElement, 'play'>,
  signal: AbortSignal,
  blocked: () => void,
) {
  try {
    await video.play();
  } catch (error) {
    // Loading another source or seeking cancels pending play requests. Only
    // NotAllowedError means the user must grant playback with a gesture.
    if (!signal.aborted && error instanceof Error && error.name === 'NotAllowedError') blocked();
  }
}

export function bufferedStart(buffered: TimeRanges, requested: number): number | null {
  for (let i = 0; i < buffered.length; i++) {
    const start = Math.max(requested, buffered.start(i));
    // Ignore tiny, isolated leading ranges left by broadcast frame reordering.
    if (buffered.end(i) - start >= 0.15) return start;
  }
  return null;
}
