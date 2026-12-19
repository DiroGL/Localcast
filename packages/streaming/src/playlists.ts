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

/**
 * The list without as many of its last whole pieces as fit in `seconds`, always keeping one. A
 * shortened list has not ended: the rest appears as the broadcast reaches it.
 */
export function withoutTail(text: string, seconds: number) {
  const segments = playlistSegments(text);
  let drop = 0;
  let dropped = 0;
  while (drop < segments.length - 1) {
    const next = segments[segments.length - 1 - drop].duration;
    if (dropped + next > seconds) break;
    dropped += next;
    drop++;
  }
  if (!drop) return text;
  const last = segments[segments.length - 1 - drop].uri;
  const lines = text.split('\n');
  const kept = lines.slice(0, lines.findIndex((line) => line.trimEnd() === last) + 1);
  return `${kept.join('\n')}\n`;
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

/** Put text cues on the same normalized timeline as the local fMP4 renditions. */
export function retimeWebVtt(text: string, shift: number) {
  const stamp = '(?:\\d{2,}:)?\\d{2}:\\d{2}\\.\\d{3}';
  const timing = new RegExp(`^(${stamp}) --> (${stamp})([^\\r\\n]*)$`, 'm');
  const seconds = (value: string) =>
    value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  const format = (value: number) => {
    const milliseconds = Math.max(0, Math.round(value * 1000));
    return `${String(Math.floor(milliseconds / 3600000)).padStart(2, '0')}:${String(Math.floor(milliseconds / 60000) % 60).padStart(2, '0')}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
  };
  return text
    .split(/\r?\n\r?\n/)
    .flatMap((block) => {
      const match = timing.exec(block);
      if (!match) return [block];
      const end = seconds(match[2]) + shift;
      if (end <= 0) return [];
      return [
        block.replace(timing, `${format(seconds(match[1]) + shift)} --> ${format(end)}${match[3]}`),
      ];
    })
    .join('\n\n');
}

/** A subtitle list with the same pieces, numbering and durations as the video it goes with. */
export function subtitlePlaylist(video: string) {
  return video
    .replace(/^#EXT-X-MAP:.*\r?\n/m, '')
    .replace(/^(segment_\d+)\.(?:ts|m4s)$/gm, '$1.vtt');
}

/** The cues shown between two moments of a WebVTT file that FFmpeg may still be writing. */
export function sliceWebVtt(text: string, from: number, to: number, header = '') {
  const timing = /^([\d:.]+) --> ([\d:.]+)/m;
  const seconds = (value: string) =>
    value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  const cues = text
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .filter((block) => {
      const match = timing.exec(block);
      return match && seconds(match[1]) < to && seconds(match[2]) > from;
    })
    .map((block) => `${block.trimEnd()}\n`);
  return `WEBVTT\n${header}\n${cues.join('\n')}`;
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
