import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { cpus } from 'node:os';
import { capture } from './process.js';
import type { Encoder, MediaInfo, PrivateChannel, MediaTrack } from '../../shared/src/index.js';
import { mediaEnv } from './dns-proxy.js';
import { fetchBypassingDns } from '../../shared/src/dns-bypass.js';

export interface Probe {
  width: number;
  height: number;
  fps: number;
  audio: boolean;
  duration: number | null;
  interlaced: boolean;
  bitrate?: number;
  audioTracks?: MediaTrack[];
  subtitleTracks?: MediaTrack[];
}
const textSubtitles = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
  'ttml',
]);
const bitmapSubtitles = new Set(['dvd_subtitle', 'hdmv_pgs_subtitle', 'dvb_subtitle', 'xsub']);
export function mediaTracks(streams: any[], type: 'audio' | 'subtitle'): MediaTrack[] {
  return streams
    .filter((stream) => stream.codec_type === type)
    .map((stream, ordinal) => {
      const language = String(stream.tags?.language ?? 'und').slice(0, 40);
      const codec = String(stream.codec_name ?? 'unknown');
      const title = String(stream.tags?.title ?? '').slice(0, 160);
      return {
        index: Number(stream.index),
        language,
        codec,
        label: `${title || (language !== 'und' ? language : `${type === 'audio' ? 'Audio' : 'Subtítulos'} ${ordinal + 1}`)} · ${codec}`,
        default: Boolean(stream.disposition?.default),
        supported: type === 'audio' || textSubtitles.has(codec) || bitmapSubtitles.has(codec),
        bitmap: type === 'subtitle' && bitmapSubtitles.has(codec),
      };
    });
}
export function mediaPaths(root: string) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const find = (name: string) => {
    const local = resolve(root, `tools/ffmpeg/bin/${name}${ext}`);
    return existsSync(local) ? local : `${name}${ext}`;
  };
  return {
    ffmpeg: find('ffmpeg'),
    ffprobe: find('ffprobe'),
    host: resolve(root, 'tools/media-host/Localcast.MediaHost.exe'),
  };
}
export async function inspectMedia(root: string): Promise<MediaInfo> {
  const paths = mediaPaths(root);
  const results = await Promise.allSettled([
    capture(paths.ffmpeg, ['-hide_banner', '-encoders']),
    capture(paths.ffprobe, ['-version']),
  ]);
  const encoders: Encoder[] = [];
  if (results[0].status === 'fulfilled') {
    for (const encoder of ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf'] as Encoder[])
      if (new RegExp(`\\b${encoder}\\b`).test(results[0].value)) encoders.push(encoder);
  }
  return {
    available:
      results.every((r) => r.status === 'fulfilled') &&
      encoders.includes('libx264') &&
      (process.platform !== 'win32' || existsSync(paths.host)),
    ffmpeg: results[0].status === 'fulfilled',
    ffprobe: results[1].status === 'fulfilled',
    encoders,
    cpu: cpus()[0]?.model ?? 'CPU',
    cores: cpus().length,
    ...(!results.every((r) => r.status === 'fulfilled')
      ? { error: 'Faltan FFmpeg o FFprobe. Ejecuta Preparar.cmd.' }
      : {}),
  };
}
export function inputArgs(channel: PrivateChannel): string[] {
  const args = [
    '-protocol_whitelist',
    'http,https,tcp,tls,crypto,httpproxy',
    '-rw_timeout',
    '12000000',
  ];
  // Timeshift is a generated TS response, not necessarily a byte-seekable file.
  // Its duration and requested minute already come from the archive metadata.
  // Seeking to the tail for duration, or binary-searching byte offsets, can hang
  // on providers that advertise Range but cannot serve it for archives.
  if (channel.catchup) args.push('-seekable', '0', '-skip_estimate_duration_from_pts', '1');
  if (channel.catchup && new URL(channel.url).pathname.endsWith('.m3u8'))
    args.push('-http_multiple', '0', '-http_persistent', '0');
  if (channel.userAgent) args.push('-user_agent', channel.userAgent);
  if (channel.referer) args.push('-referer', channel.referer);
  return args;
}
const archiveTransports = new Map<string, { hls: boolean; expires: number }>();
/** Probe only the manifest, closing it before any video reception opens. */
export async function archiveInput(
  channel: PrivateChannel,
  signal: AbortSignal,
): Promise<PrivateChannel> {
  if (!channel.catchup) return channel;
  const url = new URL(channel.url);
  if (!url.pathname.endsWith('.ts')) return channel;
  const key = JSON.stringify([
    url.origin,
    url.pathname.split('/').slice(0, 4),
    channel.catchup.channelId,
    channel.userAgent,
    channel.referer,
  ]);
  let cached = archiveTransports.get(key);
  url.pathname = url.pathname.replace(/\.ts$/, '.m3u8');
  if (!cached || cached.expires <= Date.now()) {
    const controller = new AbortController();
    const headers: Record<string, string> = { 'User-Agent': channel.userAgent || 'Lavf/62.3.100' };
    if (channel.referer) headers.Referer = channel.referer;
    let hls = false;
    try {
      const response = await fetchBypassingDns(url, {
        headers,
        signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(3000)]),
      });
      if (response.ok && response.body) {
        const reader = response.body.getReader();
        try {
          let prefix = '';
          while (prefix.length < 16) {
            const chunk = await reader.read();
            if (chunk.done) break;
            prefix += new TextDecoder().decode(chunk.value.subarray(0, 32));
          }
          hls = prefix
            .replace(/^\uFEFF/, '')
            .trimStart()
            .startsWith('#EXTM3U');
        } finally {
          await reader.cancel();
        }
      } else await response.body?.cancel();
    } catch {
      if (signal.aborted) throw new Error('Operación cancelada.');
    } finally {
      controller.abort();
    }
    cached = { hls, expires: Date.now() + (hls ? 300000 : 60000) };
    if (archiveTransports.size >= 64)
      archiveTransports.delete(archiveTransports.keys().next().value!);
    archiveTransports.set(key, cached);
  }
  return cached.hls ? { ...channel, url: url.href } : channel;
}
export async function probe(
  root: string,
  channel: PrivateChannel,
  signal: AbortSignal,
): Promise<Probe> {
  const url = new URL(channel.url);
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error('Solo se permiten fuentes HTTP o HTTPS.');
  const result = JSON.parse(
    await capture(
      mediaPaths(root).ffprobe,
      [
        '-v',
        'error',
        ...inputArgs(channel),
        '-analyzeduration',
        '3000000',
        '-probesize',
        '5000000',
        '-show_streams',
        '-show_format',
        '-of',
        'json',
        channel.url,
      ],
      { signal, timeout: 18000, env: await mediaEnv(channel.url) },
    ),
  );
  const video = result.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
  if (!video || !video.width || !video.height)
    throw new Error('La fuente no ofrece una pista de vídeo compatible.');
  const [numerator, denominator] = String(video.avg_frame_rate || video.r_frame_rate || '25/1')
    .split('/')
    .map(Number);
  const fps =
    Number.isFinite(numerator / denominator) && numerator / denominator > 0
      ? numerator / denominator
      : 25;
  return {
    width: video.width,
    height: video.height,
    fps,
    audio: result.streams.some((s: { codec_type: string }) => s.codec_type === 'audio'),
    duration: Number(result.format?.duration) > 0 ? Number(result.format.duration) : null,
    interlaced: ['tt', 'bb', 'tb', 'bt'].includes(video.field_order),
    bitrate: Number(video.bit_rate) || Number(result.format?.bit_rate) || 0,
    audioTracks: mediaTracks(result.streams ?? [], 'audio'),
    subtitleTracks: mediaTracks(result.streams ?? [], 'subtitle'),
  };
}
