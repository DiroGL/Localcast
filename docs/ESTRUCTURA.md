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

No muevas carpetas individuales. Puedes mover el conjunto con la aplicación cerrada; vuelve a comprobar la interfaz y la IP en Ajustes. Si quedó una regla antigua tras un cierre forzado, límpiala antes de cambiar de ubicación, porque su identificador depende de la ruta del proyecto.
