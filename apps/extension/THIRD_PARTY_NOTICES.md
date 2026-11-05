# Componentes de Localcast Extension

Las dependencias exactas y sus hashes están en `package-lock.json` del proyecto.

- React / React DOM: MIT — https://github.com/facebook/react
- Lucide: ISC — https://github.com/lucide-icons/lucide
- hls.js: Apache-2.0 — https://github.com/video-dev/hls.js
- mpegts.js: Apache-2.0 — https://github.com/xqq/mpegts.js
- @ffmpeg/ffmpeg: MIT — https://github.com/ffmpegwasm/ffmpeg.wasm
- @ffmpeg/core 0.12.10: GPL-2.0-or-later. Core y scripts de construcción: https://github.com/ffmpegwasm/ffmpeg.wasm/tree/main/packages/core y https://github.com/ffmpegwasm/ffmpeg.wasm/tree/main/build. FFmpeg y bibliotecas incluidas: https://github.com/ffmpegwasm/ffmpeg.wasm/blob/main/Dockerfile y https://ffmpeg.org/legal.html
- flag-icons: MIT — https://github.com/lipis/flag-icons
- Mediabunny y @mediabunny/ac3 1.65.1: MPL-2.0 — https://github.com/Vanilagy/mediabunny. El decoder se adapta en `ac3-decoder.ts` para usar un worker empaquetado en vez de una URL blob; el núcleo AC3/EAC3 no se modifica. Se incluyen licencia y código fuente del paquete de audio en `licenses`.

Se conservan los avisos de licencia de las bibliotecas empaquetadas. FFmpeg WebAssembly es la versión de un hilo, sin modificaciones al núcleo, distribuida por @ffmpeg/core. Su licencia es distinta de la del wrapper JavaScript.

Localcast 0.3.2 corrige el cálculo de altura AVC entrelazada de Mediabunny 1.65.1 en `codec-data.js`: aplica el factor `2 - frame_mbs_only_flag` antes del recorte. El archivo modificado completo, conservando su aviso MPL-2.0, está en `licenses/mediabunny-codec-data.js`; el parche reproducible está en `licenses/localcast-avc-patch.mjs`. No se modifica el contenido comprimido del vídeo.
