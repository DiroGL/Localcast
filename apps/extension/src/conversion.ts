import { FFmpeg } from '@ffmpeg/ffmpeg';
import { mediaAsset } from './network.js';
export const CONVERSION_LIMIT = 128 * 1024 * 1024;
export async function convert(
  url: string,
  mode: 'remux' | 'audio' | 'video',
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const ffmpeg = new FFmpeg();
  const terminate = () => ffmpeg.terminate();
  signal.addEventListener('abort', terminate, { once: true });
  try {
    progress('Descargando archivo para adaptación local (máximo 128 MB)…');
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    });
    if (!response.ok || !response.body)
      throw new Error(`No se pudo descargar el archivo (HTTP ${response.status}).`);
    if (Number(response.headers.get('content-length')) > CONVERSION_LIMIT) {
      await response.body.cancel();
      throw new Error('La conversión local admite archivos de hasta 128 MB.');
    }
    const chunks: Uint8Array[] = [],
      reader = response.body.getReader();
    let length = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > CONVERSION_LIMIT)
          throw new Error(
            'El contenido supera 128 MB o es un flujo continuo. Esta conversión requiere un archivo pequeño.',
          );
        chunks.push(next.value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    signal.throwIfAborted();
    progress('Preparando el motor de conversión local…');
    await ffmpeg.load({
      classWorkerURL: mediaAsset('media/ffmpeg/worker.js'),
      coreURL: mediaAsset('media/ffmpeg-core.js'),
      wasmURL: mediaAsset('media/ffmpeg-core.wasm'),
    });
    signal.throwIfAborted();
    const data = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    chunks.length = 0;
    await ffmpeg.writeFile('input', data);
    ffmpeg.on('progress', ({ progress: value }) =>
      progress(
        `Adaptando ${mode === 'video' ? 'vídeo y audio' : mode === 'audio' ? 'audio, conservando el vídeo' : 'contenedor'}… ${Math.max(0, Math.min(99, Math.round(value * 100)))} %`,
      ),
    );
    const codecs =
      mode === 'remux'
        ? ['-c', 'copy']
        : mode === 'audio'
          ? ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k']
          : [
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-crf',
              '23',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
            ];
    const code = await ffmpeg.exec(
      [
        '-i',
        'input',
        '-map',
        '0:v:0?',
        '-map',
        '0:a:0?',
        ...codecs,
        '-sn',
        '-movflags',
        '+faststart',
        '-fs',
        String(CONVERSION_LIMIT),
        'output.mp4',
      ],
      180000,
    );
    signal.throwIfAborted();
    if (code !== 0)
      throw new Error(
        'No se pudo adaptar con este método. Prueba otro modo o una fuente compatible.',
      );
    const result = await ffmpeg.readFile('output.mp4');
    if (typeof result === 'string' || result.byteLength >= CONVERSION_LIMIT - 1024 * 1024)
      throw new Error('La salida supera el límite de conversión local.');
    return URL.createObjectURL(new Blob([new Uint8Array(result)], { type: 'video/mp4' }));
  } finally {
    signal.removeEventListener('abort', terminate);
    ffmpeg.terminate();
  }
}
