/* Copyright (c) 2026-present Vanilagy and contributors. MPL-2.0.
 * Adapted from @mediabunny/ac3's decoder to use a packaged worker under MV3.
 * https://github.com/Vanilagy/mediabunny/tree/main/packages/ac3
 */
import {
  AudioSample,
  CustomAudioDecoder,
  registerDecoder,
  type AudioCodec,
  type EncodedPacket,
} from 'mediabunny';
import { mediaAsset } from './network.js';
class ExtensionAc3Decoder extends CustomAudioDecoder {
  private worker?: Worker;
  private sequence = 0;
  private ctx = 0;
  private pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >();
  static supports(codec: AudioCodec) {
    return codec === 'ac3' || codec === 'eac3';
  }
  private command(type: string, data: unknown, transfer: Transferable[] = []): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ id, command: { type, data } }, transfer);
    });
  }
  async init() {
    this.worker = new Worker(mediaAsset('media/ac3.worker.js'));
    this.worker.onmessage = (event) => {
      const { id, success, data, error } = event.data,
        task = this.pending.get(id);
      if (!task) return;
      this.pending.delete(id);
      if (success) task.resolve(data);
      else
        task.reject(
          new Error(typeof error === 'string' ? error : 'No se pudo decodificar el audio Dolby.'),
        );
    };
    this.worker.onerror = () => {
      for (const task of this.pending.values())
        task.reject(new Error('El decodificador de audio no pudo arrancar. Recarga la extensión.'));
      this.pending.clear();
    };
    this.ctx = (await this.command('init-decoder', { codec: this.codec })).ctx;
  }
  async decode(packet: EncodedPacket) {
    const encodedData = packet.data.slice().buffer;
    const result = await this.command(
      'decode',
      {
        ctx: this.ctx,
        encodedData,
        timestamp: Math.round(packet.timestamp * this.config.sampleRate),
      },
      [encodedData],
    );
    this.onSample(
      new AudioSample({
        data: result.pcmData,
        format: result.format as AudioSampleFormat,
        numberOfChannels: result.channels,
        sampleRate: result.sampleRate,
        timestamp: result.pts / result.sampleRate,
      }),
    );
  }
  async flush() {
    await this.command('flush-decoder', { ctx: this.ctx });
  }
  async close() {
    this.worker?.terminate();
    this.worker = undefined;
    for (const task of this.pending.values())
      task.reject(new DOMException('Operación cancelada.', 'AbortError'));
    this.pending.clear();
  }
}
let registered = false;
export function registerAc3() {
  if (!registered) {
    registerDecoder(ExtensionAc3Decoder);
    registered = true;
  }
}
// Sequential access is important for open-ended TS: timestamp seeking would
// otherwise wait for the end of a stream which never ends.
export async function createSequentialAc3Decoder(codec: AudioCodec, config: AudioDecoderConfig) {
  const samples: AudioSample[] = [];
  const decoder = new ExtensionAc3Decoder();
  Object.defineProperties(decoder, {
    codec: { value: codec },
    config: { value: config },
    onSample: { value: (sample: AudioSample) => samples.push(sample) },
    onError: { value: () => {} },
  });
  await decoder.init();
  return {
    async decode(packet: EncodedPacket) {
      await decoder.decode(packet);
      return samples.splice(0);
    },
    async close() {
      for (const sample of samples) sample.close();
      await decoder.close();
    },
  };
}
