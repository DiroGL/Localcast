# Validación de Localcast

Fecha: 29 de octubre de 2026.

**Actualización vigente:** el usuario solicitó después compatibilidad con todos los perfiles y Hamachi. Consulta `VALIDACION_RED_ACTUAL.md` y `REDES.md` para el comportamiento actual y sus pruebas. Las secciones de perfiles privados de este informe corresponden a las revisiones iniciales.

La aplicación está implementada y compilada dentro de esta carpeta. El catálogo real está importado. Las pruebas de emisión utilizaron señales sintéticas; no se abrió ningún enlace del M3U y no se creó, modificó ni eliminó ninguna regla real del firewall.

## Comprobaciones realizadas

| Área                                  | Resultado                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript del servidor y la interfaz | Comprobación de tipos correcta                                                                                                                    |
| Compilación de producción             | Correcta; aplicación disponible en `dist/`                                                                                                        |
| Catálogo real                         | 159.892 entradas, 77 grupos, 0 entradas inválidas                                                                                                 |
| Pruebas de catálogo                   | Comas entrecomilladas, duplicados, metadatos, búsqueda sin acentos, favoritos estables e importación atómica verificados                          |
| Privacidad de la API                  | Las respuestas de catálogo y espectadores no incluyen URLs originales ni cabeceras privadas                                                       |
| Coordinación                          | Última selección prevalece, no se solapan ingestas y detener cancela una preparación                                                              |
| Auxiliar del firewall                 | Código PowerShell analizado y puente C# compilado                                                                                                 |
| Reglas simuladas                      | Puerto TCP 3001, perfil Privado, interfaz, IP, subred y ejecutable comprobados; se rechazan red Pública y reglas previas más amplias              |
| Canalización real de Windows          | Conexión Node.js–PowerShell y comprobación del PID cliente verificadas; acceso de red denegado por la ACL                                         |
| Permisos de ejecución                 | Las comprobaciones se ejecutaron con una identidad sin elevación administrativa de Windows                                                        |
| Cierre forzado                        | Una prueba termina su propio servidor Node.js y verifica que desaparecen tanto su supervisor como FFmpeg                                          |
| Señal sintética con CPU               | Emisión HLS con variantes 720p, 480p y 360p reproducida en Edge                                                                                   |
| Selección automática de codificador   | Se comprobó la generación real de las tres variantes con `h264_nvenc` en la NVIDIA GeForce RTX 3060 de este equipo                                |
| Escalera de calidad                   | No amplía la resolución; conserva alturas originales como 576p y genera dimensiones pares                                                         |
| Calidad manual y automática           | Cambio manual a 360p, recuperación automática a una calidad superior y bajada automática a 360p al limitar la conexión del navegador              |
| Varios espectadores                   | Dos contextos de navegador conectados a la misma generación de emisión                                                                            |
| Detención normal                      | La emisión vuelve a reposo, el servidor de espectadores deja de aceptar conexiones y se eliminan los fragmentos                                   |
| Interfaz                              | Búsqueda, favoritos y navegación comprobados en escritorio y móvil, sin peticiones a dominios externos                                            |
| Protección del administrador          | Se rechazan peticiones sin credencial, orígenes ajenos y cabeceras Host ajenas; la API de control no está disponible en el puerto de espectadores |

Se verificaron once pruebas de Node/TypeScript, tres pruebas de navegador y un conjunto adicional de comprobaciones PowerShell con el firewall simulado. La prueba del codificador automático también se ejecutó por separado tras ajustar la detección a las dimensiones reales de salida.

Las capturas de la interfaz están en:

- `artifacts/panel-desktop.png`
- `artifacts/panel-mobile.png`
- `artifacts/reproductor.png`

## Condición detectada en este ordenador

En la comprobación inicial Ethernet tenía el perfil Pública. En la revisión posterior al aviso del firewall se confirmó que **Ethernet ya tiene el perfil Privada**. El agente no cambió el perfil en ninguna de las comprobaciones.

Para compartir con dispositivos de esa red de confianza, el usuario debe marcarla como **Privada** desde Configuración de Windows. El auxiliar comprobará el perfil antes de permitir la emisión. La aplicación no cambia perfiles de red automáticamente.

El firewall del perfil Privado está activo y su política de entrada es bloquear lo no autorizado. La aplicación comprobará estas condiciones de nuevo al iniciar una emisión.

## Corrección del aviso de MicrosoftWindows.Client.CBS

El comprobador original examinaba `Program` y el puerto, pero omitía `Package` y `PackageFamilyName`. Eso producía falsos positivos con reglas limitadas a aplicaciones de Windows. Se corrigió el filtro y se añadieron casos de regresión tanto para SID de paquete como para familia de paquete.

La revisión de solo lectura de las 499 reglas de entrada habilitadas excluyó 61 reglas de paquetes de Windows y encontró cero conflictos con Node.js en el perfil Privado. Se detectó además una autorización de Node.js para el perfil Público; Localcast ahora crea su propio bloqueo temporal para ese perfil y para Dominio, sin alterar la regla existente. El [bloqueo explícito tiene prioridad sobre autorizaciones contradictorias](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/rules#rule-precedence-for-inbound-and-outbound-rules).

Las pruebas PowerShell verifican las restricciones de las dos reglas propias, su retirada conjunta, la recuperación si falla la creación de una de ellas y el rechazo de permisos realmente amplios para Node.js en Privado o en todos los perfiles. Las comprobaciones siguen sin modificar el firewall real.

Para cargar una actualización del auxiliar hay que salir de Localcast con el botón de encendido del panel y abrir `Iniciar.cmd` de nuevo. Recargar la pestaña no reemplaza el proceso elevado que ya estaba ejecutándose.

## Pendiente de comprobar en el uso real

- El aviso interactivo de UAC y la apertura/retirada de una regla real con el auxiliar elevado. Durante el desarrollo se utilizó un firewall simulado y no se abrió acceso de emisión a la LAN.
- La conexión desde otro ordenador, móvil o televisor físico de la red, y la inaccesibilidad desde una red externa. Las pruebas de navegador usaron exclusivamente loopback.
- La compatibilidad, autenticación y disponibilidad de las fuentes del proveedor: no se abrieron los enlaces originales.
- Sesiones largas, capacidad máxima de espectadores y comportamiento de la Wi-Fi real. Las pruebas de emisión fueron cortas.
- Navegadores distintos de Edge y la reproducción HLS nativa en dispositivos Apple.

## Comandos para repetir las comprobaciones

```powershell
npm run check
npm test
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/firewall.test.ps1
npm run build
npm run test:browser
```

Las pruebas del navegador crean su propia base de datos y ajustes dentro de `runtime/test-3110/`, fuerzan la escucha a loopback y no utilizan el auxiliar real. No cambian los favoritos ni los ajustes de uso normal. El supervisor multimedia y el puente de canalización se comprueban con procesos creados exclusivamente por las pruebas.

Para probar el conjunto real, abre `Iniciar.cmd`, acepta UAC, guarda una interfaz Privada en Ajustes y utiliza primero **Emitir prueba**. Comparte el enlace que aparezca y, al terminar, comprueba que el panel confirme la retirada de la regla. Para cerrar toda la sesión, utiliza el botón de encendido del panel.

## Pruebas de rendimiento del margen de reproducción

Miden el visor real (la página `/ver` con su hls.js) con la carta de ajuste, cortando la conexión del navegador y limitando su red y su procesador mediante el protocolo de depuración de Chrome. No usan la red real ni fuentes del proveedor.

```powershell
npm run build
npx playwright test tests/browser/buffer-profiles.spec.ts
npx playwright test tests/browser/buffer-qualities.spec.ts
npx playwright test tests/browser/buffer-resilience.spec.ts
npx playwright test tests/browser/buffer-max.spec.ts
```

| Prueba                                | Qué comprueba                                                                                                                                                                                             | Tiempo aproximado |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `buffer-profiles` por perfil          | Arranque, margen en reposo, MB descargados en 20 s y bloqueos con cortes de 3, 7 y 12 s en Corto, Normal y Largo                                                                                          | 8 min             |
| `buffer-profiles` automático          | Un dispositivo que se para sube de nivel y el mismo corte le afecta menos o nada                                                                                                                          | 2,5 min           |
| `buffer-profiles` muchos dispositivos | Con 6 dispositivos el servidor deja de ofrecer el nivel Largo y todos siguen reproduciendo                                                                                                                | 1 min             |
| `buffer-qualities`                    | 360p, 480p y 720p, con un dispositivo sin límites y otro mínimo (2,5 Mbit/s, 150 ms de retraso, procesador ×4), margen Corto y Largo                                                                      | 13 min            |
| `buffer-max`                          | Con una película y el perfil Máximo: se cargan unos 60 s, un corte de 40 s no para la imagen, quien entra tarde ve el mismo momento y los televisores con reproductor propio no van un minuto por delante | 3 min             |

La colocación de los subtítulos se comprueba aparte con `npx playwright test tests/browser/subtitles.spec.ts` y `tests/subtitle-position.test.ts`.

Los resultados quedan en `artifacts/buffer-perf.json` y `artifacts/buffer-quality-perf.json`, y las cifras medidas están en [BUFFER.md](BUFFER.md) y [RENDIMIENTO.md](RENDIMIENTO.md). Las comprobaciones del motor (reserva local acotada, nada se llena en pausa, plan del servidor) están en `tests/buffer.test.ts`, `tests/buffer-refill.test.ts` y `tests/playback-buffer.test.ts`; la lógica de nivel del visor, en `tests/viewer-buffer.test.ts`.

**No cubierto:** televisores reales (AVPlay de Samsung, webOS de LG), Chromecast y Fire TV, que conservan sus parámetros y se comprueban en el dispositivo. La carta de ajuste es 720p, así que 1080p no se ha medido; el margen depende del tamaño de los fragmentos, no de la resolución, pero a 1080p cada segundo pesa unos 5,5 Mbit/s en lugar de 3.

### Fallos conocidos que no son de esta función

Fallan también sin los cambios del margen: la prueba unitaria `assistant-concurrency` y, en navegador, `adult-content`, `app` (favoritos), `catalog-grid`, `library`, `performance` (dos), asistente con Gemini, `emission-permission`, `live-continuity`, `local-compatibility` (error de red) y `playlist-upload` (dos). Se anotan aquí para no confundirlos con regresiones.
