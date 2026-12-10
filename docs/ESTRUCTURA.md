# Organización de la carpeta

| Carpeta o archivo     | Contenido                                                        |
| --------------------- | ---------------------------------------------------------------- |
| `Iniciar.cmd`         | Abre el panel y solicita permisos solo para el auxiliar          |
| `Preparar.cmd`        | Instala dependencias locales, prepara FFmpeg, compila e importa  |
| `DiroG_playlist.m3u`  | Tu lista original; no se modifica                                |
| `apps/web/`           | Interfaz del administrador y página de espectadores              |
| `apps/server/`        | Servidor local, API y coordinación                               |
| `packages/catalog/`   | Lectura del M3U y base de datos de búsqueda                      |
| `packages/streaming/` | FFmpeg, calidades, procesos y fragmentos temporales              |
| `packages/shared/`    | Tipos compartidos                                                |
| `windows/launcher/`   | Inicio con un clic y permisos normales                           |
| `windows/firewall/`   | Auxiliar elevado, limitado a sus dos reglas temporales           |
| `windows/media/`      | Supervisor sin elevación que evita dejar FFmpeg huérfano         |
| `scripts/`            | Preparación e importación por consola                            |
| `tests/`              | Pruebas automáticas                                              |
| `data/`               | Catálogo SQLite y ajustes locales                                |
| `runtime/hls/`        | Búfer temporal de emisión, no grabaciones                        |
| `runtime/local-hls/`  | Búfer del reproductor privado, disponible solo en el panel local |
| `runtime/logs/`       | Registros locales                                                |
| `tools/`              | FFmpeg y FFprobe instalados dentro del proyecto                  |
| `.cache/`             | Caché de las descargas de npm                                    |
| `dist/`               | Aplicación compilada que utiliza Iniciar.cmd                     |
| `artifacts/`          | Capturas y resultados de verificación                            |
| `docs/`               | Instrucciones y limitaciones comprobadas                         |

## Mapa del código

Dónde mirar según lo que quieras cambiar. Las rutas son relativas a la carpeta del proyecto.

| Si quieres cambiar…                                                    | Mira en                                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Las rutas de la API, los ajustes y su validación                       | `apps/server/src/index.ts` (`validateSettings`, `publicStatus`, `status`)                    |
| Los valores por defecto de los ajustes                                 | `apps/server/src/config.ts`                                                                  |
| Qué contenido se emite y cómo se cambia                                | `apps/server/src/coordinator.ts`                                                             |
| Los tipos compartidos (`Settings`, `StreamState`…)                     | `packages/shared/src/index.ts`                                                               |
| **El margen de reproducción (búfer)**                                  | `packages/shared/src/playback-buffer.ts` y [BUFFER.md](BUFFER.md)                            |
| FFmpeg: argumentos, variantes de calidad, codificador                  | `packages/streaming/src/hls.ts`                                                              |
| El motor de emisión: arranque, pausa, saltos, vigilancia               | `packages/streaming/src/engine.ts`                                                           |
| Cuándo se retiene la codificación y cuándo se da una fuente por parada | `packages/streaming/src/progress.ts` (`holdAhead`, `playbackStalled`)                        |
| Las listas HLS para televisores antiguos (LG)                          | `packages/streaming/src/legacy-hls.ts`                                                       |
| El M3U, el catálogo y la búsqueda                                      | `packages/catalog/src/`                                                                      |
| Chromecast, Fire TV, descubrimiento y listas para cast                 | `apps/server/src/cast/`                                                                      |
| El reproductor del panel (Ver yo)                                      | `apps/web/src/components/MediaPlayer.tsx`                                                    |
| El nivel de margen que guarda cada dispositivo                         | `apps/web/src/lib/buffer-level.ts`                                                           |
| Los ajustes de la interfaz                                             | `apps/web/src/components/SettingsPage.tsx`                                                   |
| El visor de espectadores y el de televisores antiguos                  | `apps/web/public/viewer/viewer.js` (ES5 a propósito: debe funcionar en navegadores antiguos) |
| La app de Samsung                                                      | `tv/tizen/`                                                                                  |

### Pruebas

| Carpeta o patrón                     | Para qué sirve                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `tests/*.test.ts`                    | Unitarias y de motor (`npm test`). Algunas usan FFmpeg real y tardan minutos     |
| `tests/browser/*.spec.ts`            | Navegador real con Playwright (`npm run test:browser`, tras `npm run build`)     |
| `tests/browser/viewer-meter.ts`      | Utilidades para medir el visor: bloqueos, arranque, fotogramas, tráfico y cortes |
| `tests/browser/buffer-*.spec.ts`     | Rendimiento del margen: perfiles, cortes de red, muchos dispositivos y calidades |
| `artifacts/buffer-perf.json`         | Resultado de la última medición por perfil (se regenera al ejecutar la prueba)   |
| `artifacts/buffer-quality-perf.json` | Resultado de la última medición por calidad y tipo de dispositivo                |

No muevas carpetas individuales. Puedes mover el conjunto con la aplicación cerrada; vuelve a comprobar la interfaz y la IP en Ajustes. Si quedó una regla antigua tras un cierre forzado, límpiala antes de cambiar de ubicación, porque su identificador depende de la ruta del proyecto.
