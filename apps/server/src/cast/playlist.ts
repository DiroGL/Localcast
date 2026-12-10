/**
 * A video or audio list for a television. With a date on every piece a Chromecast played a few
 * seconds and stopped, over and over; without them it played through. The dates only line up
 * subtitles, which a television is not sent.
 */
export const castMediaPlaylist = (playlist: string) =>
  playlist.replace(/^#EXT-X-PROGRAM-DATE-TIME:.*\r?\n/gm, '');

/**
 * Master playlist for a Chromecast. An old receiver stayed buffering with the full adaptive list
 * from a 1080p broadcast and played it once reduced to 720p, so it gets one video variant and one
 * audio track. The exact limit is not established: the 720p variant can declare level 4.2 too.
 * Subtitle renditions are not sent: they have not been verified on a receiver.
 */
export function castMasterPlaylist(
  master: string,
  { maxHeight, audio }: { maxHeight: number; audio: number | null },
) {
  const lines = master.split(/\r?\n/);
  const variants: { height: number; info: number; uri: string }[] = [];
  lines.forEach((line, index) => {
    const uri = lines[index + 1];
    if (line.startsWith('#EXT-X-STREAM-INF:') && uri && !uri.startsWith('#'))
      variants.push({
        height: Number(/RESOLUTION=\d+x(\d+)/.exec(line)?.[1] ?? /^(\d+)p\//.exec(uri)?.[1] ?? 0),
        info: index,
        uri,
      });
  });
  if (!variants.length) throw new Error('La pista no está preparada.');
  const ordered = [...variants].sort((a, b) => b.height - a.height);
  const chosen = ordered.find((variant) => variant.height <= maxHeight) ?? ordered.at(-1)!;

  const isAudio = (line: string) => line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO');
  const tracks = lines.filter(isAudio);
  const track =
    tracks.find((line) => line.includes(`URI="audio${audio}/`)) ??
    tracks.find((line) => line.includes('DEFAULT=YES')) ??
    tracks[0];

  const dropped = new Set(
    variants.filter((item) => item !== chosen).flatMap((item) => [item.info, item.info + 1]),
  );
  return lines
    .flatMap((line, index) => {
      // A starting point counted from a whole list would be wrong in the shortened one it gets.
      if (line.startsWith('#EXT-X-START:')) return [];
      if (dropped.has(index) || line.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES')) return [];
      if (isAudio(line)) return line === track ? [line.replace('DEFAULT=NO', 'DEFAULT=YES')] : [];
      return [line.replace(/,SUBTITLES="[^"]*"/, '')];
    })
    .join('\n')
    .replace(/\n{2,}/g, '\n');
}
