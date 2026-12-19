/** Text lines left free under a subtitle, so the player's controls rarely cover it. */
const CLEAR_LINES = 2;

/**
 * Where a cue starts, counted in text lines from the bottom of the picture, so that one line and
 * two lines end at the same height.
 */
export const cueLine = (text: string) => -(text.trim().split('\n').length + CLEAR_LINES);

/**
 * Gives every loaded cue its place, including the ones not shown yet: a cue moved while it is on
 * screen is seen appearing at the very bottom and then jumping up. A cue the file put somewhere
 * else (a translated sign at the top) stays where it was.
 */
export function placeCues(tracks: ArrayLike<TextTrack>) {
  for (const track of Array.from(tracks))
    for (const cue of Array.from(track.cues ?? []) as VTTCue[]) {
      if (typeof cue.text !== 'string' || (cue.line !== 'auto' && !(Number(cue.line) < 0)))
        continue;
      const line = cueLine(cue.text);
      if (cue.line !== line) cue.line = line;
    }
}
