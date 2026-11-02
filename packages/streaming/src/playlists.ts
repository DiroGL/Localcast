import type { MediaTrack } from '../../shared/src/index.js';
export const mediaStorageName = (name: string) => `${name}.tmp`;
export const publicPlaylist = (text: string) =>
  text.replace(/\.(m3u8|ts|vtt|m4s|mp4)\.tmp(?=["\r\n]|$)/g, '.$1');

export interface PlaylistSegment {
  uri: string;
  start: number;
  duration: number;
  sequence: number;
}
export function playlistSegments(text: string): PlaylistSegment[] {
  let start = 0,
    duration = 0,
    sequence = Number(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text)?.[1] ?? 0);
  const segments: PlaylistSegment[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) duration = Number(line.slice(8).split(',')[0]);
    else if (/^[a-zA-Z0-9_-]+\.(?:ts|vtt|m4s)$/.test(line) && duration > 0) {
      segments.push({ uri: line, start, duration, sequence: sequence++ });
      start += duration;
      duration = 0;
    }
  }
  return segments;
}

export function addProgramDateTime(text: string, start: number) {
  let position = start;
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) return [];
      if (!line.startsWith('#EXTINF:')) return [line];
      const stamp = new Date(946684800000 + position * 1000).toISOString();
      position += Number(line.slice(8).split(',')[0]);
      return [`#EXT-X-PROGRAM-DATE-TIME:${stamp}`, line];
    })
    .join('\n');
}
export function addSubtitleGroups(master: string, tracks: MediaTrack[]) {
  const text = tracks.filter((track) => track.supported && !track.bitmap);
  if (!text.length) return master;
  const attribute = (value: string) => value.replace(/["\r\n\\]/g, '').slice(0, 180);
  const groups = text
    .map(
      (track) =>
        `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${attribute(track.label)}",DEFAULT=NO,AUTOSELECT=NO,LANGUAGE="${attribute(track.language)}",URI="sub${track.index}/index.m3u8"`,
    )
    .join('\n');
  return master
    .replace('#EXTM3U', `#EXTM3U\n${groups}`)
    .replace(/(#EXT-X-STREAM-INF:[^\n\r]+)/g, '$1,SUBTITLES="subs"');
}
