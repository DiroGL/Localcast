import type { Encoder, PrivateChannel, Settings, Variant } from '../../shared/src/index.js';
import { inputArgs, type Probe } from './media.js';
import { archiveDate } from '../../shared/src/catchup.js';
import { localVodBufferSeconds, serverPlan } from '../../shared/src/playback-buffer.js';

export function sourceVariant(probe: Probe): Variant {
  if (![probe.width, probe.height].every((n) => Number.isFinite(n) && n >= 2))
    throw new Error('La resolución de la fuente no es válida.');
  return {
    name: `${probe.height}p`,
    width: probe.width,
    height: probe.height,
    bitrate: probe.bitrate ?? 0,
  };
}

/** The heights Ver yo steps down to when converting the video cannot keep up. */
export const LOCAL_HEIGHTS = [1080, 720, 480];

export function limitedVariant(probe: Probe, height: number): Variant {
  return {
    ...sourceVariant(probe),
    name: `${height}p`,
    height,
    width: Math.max(2, Math.floor(((probe.width / probe.height) * height) / 2) * 2),
  };
}

/** Generous rates for a graphics card converting for this computer only: nothing crosses a network. */
const localBitrate = (height: number) =>
  height > 1440
    ? 30_000_000
    : height > 1080
      ? 18_000_000
      : height > 720
        ? 12_000_000
        : height > 480
          ? 7_000_000
          : 3_500_000;

export function makeVariants(probe: Probe, maxHeight: number): Variant[] {
  if (![probe.width, probe.height, maxHeight].every((n) => Number.isFinite(n) && n >= 2))
    throw new Error('La resolución de la fuente no es válida.');
  const cap = Math.floor(Math.min(probe.height, maxHeight) / 2) * 2;
  return [cap, ...[1080, 720, 480, 360].filter((height) => height < cap)]
    .slice(0, 3)
    .map((height) => ({
      name: `${height}p`,
      height,
      width: Math.max(2, Math.floor(((probe.width / probe.height) * height) / 2) * 2),
      // Fire TV decodes H.264 above 1080p at up to 30 fps and 20 Mbps (the peak is 1.15×).
      bitrate:
        height >= 2160
          ? 14000000
          : height >= 1440
            ? 8000000
            : height >= 1080
              ? 5500000
              : height >= 720
                ? 3000000
                : height >= 576
                  ? 2000000
                  : height >= 480
                    ? 1400000
                    : height >= 360
                      ? 800000
                      : 400000,
    }));
}

/** H.264 levels as [level, macroblocks a frame, macroblocks a second], lowest first. */
const H264_LEVELS = [
  [30, 1620, 40500],
  [31, 3600, 108000],
  [32, 5120, 216000],
  [40, 8192, 245760],
  [42, 8704, 522240],
  [50, 22080, 589824],
  [51, 36864, 983040],
  [52, 36864, 2073600],
];
function h264Level(width: number, height: number, fps: number) {
  const frame = Math.ceil(width / 16) * Math.ceil(height / 16);
  const fits = H264_LEVELS.find(([, size, rate]) => frame <= size && frame * fps <= rate);
  return (fits ?? H264_LEVELS[H264_LEVELS.length - 1])[0];
}

export function buildHlsArgs(options: {
  channel?: PrivateChannel;
  demo?: boolean;
  probe: Probe;
  settings: Settings;
  variants: Variant[];
  encoder: Encoder;
  output: string;
  offset?: number;
  audio?: number | null;
  subtitle?: number | null;
  sourceQuality?: boolean;
  compatible?: boolean;
  /** The engine holds the encoder back itself, so FFmpeg must read without pacing. */
  enginePaced?: boolean;
}): string[] {
  const { channel, demo, probe, settings, variants, encoder, output, sourceQuality } = options;
  const plan = serverPlan(settings.bufferMode);
  let archiveSeek: number | undefined;
  let archiveDuration: number | undefined;
  const args = [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-y',
    '-stats_period',
    // A fast source covers seconds of film between slower reports, too late to hold it.
    options.enginePaced ? '0.1' : '1',
    '-progress',
    'pipe:1',
  ];
  let film = false;
  if (demo)
    args.push(
      '-re',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=25',
      '-re',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
    );
  else {
    if (sourceQuality) args.push('-copyts', '-start_at_zero');
    const mode = channel!.catchup
      ? 'vod'
      : settings.sourceMode === 'auto'
        ? channel!.kind
        : settings.sourceMode;
    let input = channel!.url;
    let seek = options.offset ?? 0;
    if (channel!.catchup) {
      const archive = channel!.catchup;
      const start = archive.start + seek;
      const minute = Math.floor(start / 60) * 60;
      const url = new URL(input);
      const parts = url.pathname.split('/');
      parts[parts.length - 3] = String(Math.ceil((archive.end - minute) / 60));
      parts[parts.length - 2] = archiveDate(minute, archive.timezone);
      url.pathname = parts.join('/');
      input = url.href;
      // Seek at the provider first, so a long jump never downloads all earlier video.
      seek = start - minute;
      if (!url.pathname.endsWith('.m3u8')) archiveSeek = seek;
      archiveDuration = archive.end - archive.start - (options.offset ?? 0);
    }
    film = mode === 'vod' || (mode !== 'live' && Boolean(probe.duration));
    // Local VOD may replenish a lost reserve slightly faster than playback.
    // The engine bounds it against the played position, including after a pause.
    // Archive output trimming must read (and discard) the residual seconds in its
    // requested minute, so the initial burst covers them and they are not paced.
    if (sourceQuality || film) {
      // -re also paces subtitle lines: reading one that lies ahead stops the video until its
      // moment, and the pieces then come out in bursts that a television cannot follow.
      if (!options.enginePaced)
        args.push(
          '-re',
          '-readrate_initial_burst',
          film
            ? String(
                (sourceQuality ? localVodBufferSeconds(probe.bitrate, plan) : plan.burst) +
                  (archiveSeek ?? 0),
              )
            : '0',
          '-readrate_catchup',
          sourceQuality && film ? String(plan.refill) : '1',
        );
      // The engine already has the track inventory from FFprobe: bound this second analysis,
      // including sparse subtitles.
      args.push('-analyzeduration', '3000000', '-probesize', '5000000');
    }
    // A live source arrives in real time, so FFmpeg's default 5 s analysis delays the first
    // segment by that long. Keep ffprobe's size limit so both see the same tracks.
    else args.push('-analyzeduration', '2000000', '-probesize', '5000000');
    if (seek && archiveSeek === undefined) args.push('-ss', String(seek));
    if (channel!.catchup && archiveSeek === undefined) args.push('-t', String(archiveDuration));
    args.push(
      ...inputArgs(channel!),
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_on_network_error',
      '1',
      '-reconnect_on_http_error',
      '5xx,408',
      '-reconnect_max_retries',
      String(plan.reconnects),
      '-reconnect_delay_total_max',
      String(plan.reconnectTotal),
      '-reconnect_delay_max',
      '2',
      '-i',
      input,
    );
  }
  const fps = Math.min(60, probe.fps);
  // Above 1080p televisions decode H.264 at 30 fps at most (Fire TV: 4K at 30).
  const rate = (variant: Variant) => (variant.height > 1080 ? Math.min(30, fps) : fps);
  const bitmap = probe.subtitleTracks?.find(
    (track) => track.index === options.subtitle && track.bitmap,
  );
  if (sourceQuality && !demo && !bitmap && !options.compatible) {
    // Repackage the original compressed video: no scaler, frame-rate conversion or encoder.
    args.push('-map', '0:v:0', '-c:v:0', 'copy');
    // With stream copy this only supplies BANDWIDTH metadata for FFmpeg's master
    // playlist (some sources omit bit_rate). It does not constrain video packets.
    args.push('-b:v:0', String(probe.bitrate || variants[0].bitrate || 8_000_000));
  } else {
    const source = bitmap ? '[subbed]' : '[0:v:0]';
    const deinterlace = probe.interlaced ? 'bwdif=mode=send_frame,' : '';
    // Graphics cards do not take 10-bit pictures for H.264.
    const eightBit = options.compatible || encoder !== 'libx264';
    const local = (variant: Variant) =>
      [
        variant.height < probe.height
          ? `scale=${variant.width}:${variant.height}:flags=bicubic`
          : '',
        eightBit ? 'format=yuv420p' : '',
      ]
        .filter(Boolean)
        .join(',') || 'null';
    const filters = variants.map((variant, i) =>
      sourceQuality
        ? `[v${i}]${local(variant)}[out${i}]`
        : `[v${i}]scale=${variant.width}:${variant.height}:flags=lanczos,setsar=1,format=yuv420p,fps=${rate(variant)}[out${i}]`,
    );
    if (variants.length > 1)
      filters.unshift(
        `${source}${deinterlace}split=${variants.length}${variants.map((_, i) => `[v${i}]`).join('')}`,
      );
    else filters[0] = filters[0].replace('[v0]', `${source}${deinterlace}`);
    if (bitmap) filters.unshift(`[0:v:0][0:${bitmap.index}]overlay=eof_action=pass[subbed]`);
    args.push('-filter_complex_threads', '2', '-filter_complex', filters.join(';'));
    variants.forEach((variant, i) => {
      if (sourceQuality) {
        // Compatibility and bitmap subtitles keep the source cadence.
        args.push('-map', `[out${i}]`, `-c:v:${i}`, encoder);
        if (encoder === 'libx264') args.push(`-crf:v:${i}`, '18', `-preset:v:${i}`, 'veryfast');
        else {
          const rate = localBitrate(variant.height);
          args.push(
            `-b:v:${i}`,
            String(rate),
            `-maxrate:v:${i}`,
            String(rate * 1.5),
            `-bufsize:v:${i}`,
            String(rate * 2),
            `-g:v:${i}`,
            String(Math.round(fps * 2)),
          );
        }
        if (encoder === 'h264_nvenc') args.push(`-preset:v:${i}`, 'p4', `-forced-idr:v:${i}`, '1');
        if (encoder === 'h264_qsv') args.push(`-preset:v:${i}`, 'veryfast');
        if (encoder === 'h264_amf')
          args.push(`-level:v:${i}`, String(h264Level(variant.width, variant.height, fps)));
        if (options.compatible) args.push(`-force_key_frames:v:${i}`, 'expr:gte(t,n_forced*2)');
        return;
      }
      args.push(
        '-map',
        `[out${i}]`,
        `-c:v:${i}`,
        encoder,
        `-b:v:${i}`,
        String(variant.bitrate),
        `-maxrate:v:${i}`,
        String(Math.round(variant.bitrate * 1.15)),
        `-bufsize:v:${i}`,
        String(variant.bitrate * 2),
        `-g:v:${i}`,
        String(Math.round(rate(variant) * 2)),
        `-keyint_min:v:${i}`,
        String(Math.round(rate(variant) * 2)),
        `-force_key_frames:v:${i}`,
        'expr:gte(t,n_forced*2)',
      );
      if (encoder === 'libx264')
        args.push(
          `-preset:v:${i}`,
          settings.preset === 'quality' ? 'fast' : 'veryfast',
          `-sc_threshold:v:${i}`,
          '0',
          `-threads:v:${i}`,
          '2',
        );
      if (encoder === 'h264_nvenc') args.push(`-preset:v:${i}`, 'p4', `-forced-idr:v:${i}`, '1');
      if (encoder === 'h264_qsv') args.push(`-preset:v:${i}`, 'veryfast');
      // AMF otherwise labels every size level 4.2, which older receivers cannot play.
      if (encoder === 'h264_amf')
        args.push(`-level:v:${i}`, String(h264Level(variant.width, variant.height, rate(variant))));
    });
  }
  const audios = probe.audioTracks?.length
    ? probe.audioTracks
    : probe.audio || demo
      ? [{ index: 0, language: 'und', default: true }]
      : [];
  audios.forEach((track, i) => {
    args.push('-map', demo ? '1:a:0' : probe.audioTracks?.length ? `0:${track.index}` : '0:a:0');
    if (sourceQuality && 'codec' in track && track.codec === 'aac') {
      // MPEG-TS/ADTS AAC must lose its transport headers before entering fMP4.
      // HLS's inner MP4 muxer does not reliably auto-insert this filter.
      // It also accepts AAC that already uses AudioSpecificConfig (MP4/Matroska).
      args.push(`-c:a:${i}`, 'copy', `-bsf:a:${i}`, 'aac_adtstoasc');
      return;
    }
    args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, '128k', `-ac:a:${i}`, '2', `-ar:a:${i}`, '48000');
  });
  const map = [
    ...variants.map(
      (variant, i) => `v:${i}${audios.length ? ',agroup:audio' : ''},name:${variant.name}`,
    ),
    ...audios.map(
      (track, i) =>
        `a:${i},agroup:audio,name:audio${track.index},language:${/^[a-zA-Z0-9-]+$/.test(track.language) ? track.language : 'und'}${i === 0 ? ',default:yes' : ''}`,
    ),
  ];
  if (archiveSeek !== undefined)
    args.push('-ss', String(archiveSeek), '-t', String(archiveDuration));
  if (sourceQuality)
    args.push(
      '-avoid_negative_ts',
      'disabled',
      '-hls_playlist_type',
      'event',
      '-hls_fmp4_init_filename',
      'init_%v.mp4.tmp',
    );
  args.push(
    '-max_muxing_queue_size',
    '2048',
    // Do not retain up to ten seconds of usable packets while an alternative
    // audio rendition is late. Timestamps stay intact; only mux delivery changes.
    '-max_interleave_delta',
    sourceQuality ? '1000000' : '10000000',
    '-f',
    'hls',
    '-hls_time',
    '2',
    '-hls_list_size',
    // Pieces do not come out evenly (the engine holds the encoder back on subtitled titles). 60 s
    // gives a television that hesitates something to fall back on instead of losing its place. A
    // film also keeps what is prepared ahead plus 30 s behind the shared position.
    sourceQuality ? '0' : String(film ? Math.max(30, Math.ceil(plan.burst / 2) + 15) : 30),
    '-hls_delete_threshold',
    '4',
    '-hls_flags',
    `${sourceQuality ? '' : 'delete_segments+'}independent_segments+temp_file`,
    '-hls_segment_type',
    sourceQuality ? 'fmp4' : 'mpegts',
    '-master_pl_name',
    'master.m3u8.tmp',
    '-var_stream_map',
    map.join(' '),
    '-hls_segment_filename',
    `${output}/%v/segment_%06d.${sourceQuality ? 'm4s' : 'ts'}.tmp`,
    `${output}/%v/index.m3u8.tmp`,
  );
  // One growing file per track. FFmpeg's segment muxer only publishes a cue once a later one
  // arrives, so the engine cuts the pieces itself to match the video segments.
  for (const track of probe.subtitleTracks?.filter((track) => track.supported && !track.bitmap) ??
    []) {
    args.push(
      ...(archiveSeek !== undefined ? ['-ss', String(archiveSeek)] : []),
      ...(archiveSeek !== undefined ? ['-t', String(archiveDuration)] : []),
      '-avoid_negative_ts',
      'disabled',
      '-map',
      `0:${track.index}`,
      '-c:s',
      'webvtt',
      '-flush_packets',
      '1',
      '-f',
      'webvtt',
      `${output}/sub${track.index}/cues.vtt.tmp`,
    );
  }
  return args;
}
