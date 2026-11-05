import {
  EncodedPacketSink,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
  AudioSampleSource,
  type InputVideoTrack,
  type InputAudioTrack,
  type Output,
  type EncodedPacket,
} from 'mediabunny';
import { createSequentialAc3Decoder } from './ac3-decoder.js';

export async function writeSequentialTracks(
  output: Output,
  video: InputVideoTrack,
  audio: InputAudioTrack | null,
  convertAudio: boolean,
  signal: AbortSignal,
  stage: (value: string) => void = () => {},
) {
  const videoCodec = await video.getCodec(),
    videoConfig = await video.getDecoderConfig();
  if (!videoCodec || !videoConfig) throw new Error('No se pudo preparar el vídeo del canal.');
  const packetType = async (packet: EncodedPacket) =>
    packet.type === 'key' || (await video.determinePacketType(packet)) === 'key'
      ? ('key' as const)
      : ('delta' as const);
  stage('first-keyframe');
  const videoSink = new EncodedPacketSink(video),
    packets = videoSink.packets();
  let first: EncodedPacket | undefined;
  // DVB may mark a recovery-point access unit rather than an IDR. Preserve
  // that marker; verify unmarked packets sequentially without searching to EOF.
  while (true) {
    signal.throwIfAborted();
    const next = await packets.next();
    if (next.done) break;
    const packet = next.value,
      type = await packetType(packet);
    if (type === 'key') {
      first = packet.clone({ type });
      break;
    }
  }
  if (!first) throw new Error('La fuente no ha entregado un fotograma inicial válido.');
  stage('video-source');
  const origin = first.timestamp,
    videoSource = new EncodedVideoPacketSource(videoCodec);
  output.addVideoTrack(videoSource, { decoderConfig: videoConfig, primingPacket: first });
  const audioCodec = await audio?.getCodec(),
    audioConfig = await audio?.getDecoderConfig();
  const audioSource =
    audio && audioCodec
      ? convertAudio
        ? new AudioSampleSource({
            codec: 'opus',
            bitrate: 192000,
            transform: { numberOfChannels: 2, sampleRate: 48000 },
          })
        : new EncodedAudioPacketSource(audioCodec)
      : null;
  if (audioSource) output.addAudioTrack(audioSource);
  let decoder: Awaited<ReturnType<typeof createSequentialAc3Decoder>> | undefined;
  if (convertAudio) {
    if (!audioCodec || !audioConfig || !['ac3', 'eac3'].includes(audioCodec))
      throw new Error('Este audio todavía no admite adaptación secuencial.');
    stage('dolby-decoder');
    decoder = await createSequentialAc3Decoder(audioCodec, audioConfig);
  }
  const close = () => {
    void output.cancel().catch(() => {});
    void decoder?.close().catch(() => {});
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    await output.start();
    stage('streaming');
    await Promise.all([
      (async () => {
        try {
          async function* allVideo() {
            yield first!;
            for await (const packet of packets) yield packet;
          }
          for await (const packet of allVideo()) {
            signal.throwIfAborted();
            await videoSource.add(
              packet.clone({
                timestamp: packet.timestamp - origin,
                type: await packetType(packet),
              }),
              {
                decoderConfig: videoConfig,
              },
            );
          }
        } finally {
          videoSource.close();
        }
      })(),
      (async () => {
        if (!audio || !audioSource || !audioConfig) return;
        try {
          for await (const packet of new EncodedPacketSink(audio).packets()) {
            signal.throwIfAborted();
            if (packet.timestamp + packet.duration <= origin) continue;
            if (audioSource instanceof EncodedAudioPacketSource) {
              await audioSource.add(packet.clone({ timestamp: packet.timestamp - origin }), {
                decoderConfig: audioConfig,
              });
            } else {
              for (const sample of await decoder!.decode(packet)) {
                let ready = sample;
                try {
                  if (sample.timestamp < origin) {
                    const trim = Math.ceil((origin - sample.timestamp) * sample.sampleRate);
                    if (trim >= sample.numberOfFrames) continue;
                    ready = sample.trim(trim);
                  }
                  ready.setTimestamp(ready.timestamp - origin);
                  await audioSource.add(ready);
                } finally {
                  if (ready !== sample) ready.close();
                  sample.close();
                }
              }
            }
          }
        } finally {
          audioSource.close();
        }
      })(),
    ]);
    signal.throwIfAborted();
    await output.finalize();
  } finally {
    signal.removeEventListener('abort', close);
    await decoder?.close();
  }
}
