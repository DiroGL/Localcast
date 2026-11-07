/** A small VOD reserve; reduce it for high-bitrate sources to limit temporary storage. */
export function localVodBufferSeconds(bitrate?: number): number {
  const bitsPerSecond =
    typeof bitrate === 'number' && Number.isFinite(bitrate) && bitrate > 0 ? bitrate : 8_000_000;
  return Math.max(3, Math.min(12, Math.floor((64 * 1024 * 1024 * 8) / bitsPerSecond)));
}
