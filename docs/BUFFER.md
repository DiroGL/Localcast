# Margen de reproducción (búfer)

Cuánto colchón guarda cada reproductor y cada emisión para que un corte de la conexión no pare la imagen. Se elige en **Ajustes → Margen de reproducción**.

> Es un margen **acotado**: como mucho 60 s. No vuelve la preparación de diez minutos o dos GiB que el usuario pidió eliminar, y **nada sigue llenándose durante una pausa**. Ver [CONTEXTO_AGENTE.md](CONTEXTO_AGENTE.md).

## Qué elegir

| Opción         | Cuándo                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Automático** | Lo recomendado y el valor por defecto. Cada dispositivo empieza con el margen más corto y sube solo si se corta                         |
| **Sin búfer**  | Cuando el colchón da tirones: cada reproductor guarda solo una pieza (unos 2 s) y el servidor no se adelanta. Ver «Sin búfer» más abajo |
| **Corto**      | Menos retraso respecto al directo y arranque más rápido. Es el comportamiento que tenía Localcast antes de existir esta opción          |
| **Normal**     | Wi‑Fi irregular: aguanta cortes de unos 7 s casi sin notarlos                                                                           |
| **Largo**      | Conexión inestable. Aguanta cortes de 7 s sin parar la imagen, pero **un directo tarda unos 8 s más en arrancar** y llega más retrasado |
| **Máximo**     | Películas y series con una conexión muy mala: carga hasta 60 s por delante. En un canal en directo es igual que Largo                   |

## Qué cambia cada perfil

Los valores viven en un solo sitio, `BUFFER_PLANS` de `packages/shared/src/playback-buffer.ts`. El servidor los envía a los reproductores dentro del estado de la emisión (`StreamState.buffer`), de modo que ningún reproductor tiene su propia tabla.

| Qué                                                            | Sin búfer    | Corto         | Normal         | Largo          | Máximo         |
| -------------------------------------------------------------- | ------------ | ------------- | -------------- | -------------- | -------------- |
| Carga por delante en un canal en directo (`ahead`)             | 2 s          | 4 s           | 10 s           | 20 s           | 20 s           |
| Carga por delante en una película de Emitir (`filmAhead`)      | 2 s          | 4 s           | 10 s           | 20 s           | **60 s**       |
| Distancia al borde de un directo (`edgePieces`, ×2 s)          | **6 s**      | **6 s**       | 10 s           | 16 s           | 16 s           |
| Segmentos que espera un directo para arrancar (`startPieces`)  | 1            | 1             | 3              | 5              | 5              |
| Lo que Emitir prepara por delante de una película (`burst`)    | **0 s**      | 3 s           | 8 s            | 15 s           | **60 s**       |
| Reserva máxima de Ver yo local (`localMax` / `localMiB`)       | 3 s / 16 MiB | 12 s / 64 MiB | 25 s / 128 MiB | 45 s / 192 MiB | 60 s / 192 MiB |
| Velocidad de lectura de Ver yo para reponer reserva (`refill`) | **×1**       | ×1,25         | ×1,25          | ×1,25          | ×1,25          |
| Intentos de un fragmento y espera máxima entre ellos           | 6 · 8 s      | 6 · 8 s       | 8 · 10 s       | 12 · 15 s      | 12 · 15 s      |
| Reconexiones de la fuente y tiempo total intentándolo          | 3 · 8 s      | 3 · 8 s       | 5 · 15 s       | 8 · 30 s       | 8 · 30 s       |
| Silencio de la fuente antes de darla por parada                | 25 s         | 25 s          | 40 s           | 60 s           | 60 s           |
| Lista para televisores LG antiguos (`legacyPieces`, ×2 s)      | 6 piezas     | 6 piezas      | 9 piezas       | 14 piezas      | 14 piezas      |

Reglas que no se pueden romper (hay una prueba): el silencio permitido es siempre mayor que el tiempo que se dedica a reconectar más 10 s; de lo contrario una emisión que aún está reconectando se daría por muerta.

La reserva de Ver yo con un archivo local se reduce sola cuando el bitrate es alto, para limitar el disco temporal: con 8 Mbit/s es de 12 / 25 / 45 / 60 s y con 200 Mbit/s de 3 / 5 / 8 / 8 s.

## Sin búfer

Solo se elige a mano: Automático nunca lo usa. Es lo contrario de Máximo, para cuando el colchón es lo que da tirones.

- **Cada reproductor guarda una sola pieza** (`maxBufferLength` = 2 s, lo que dura un fragmento). En un directo se sitúa, como en Corto, a tres piezas del borde (6 s), lo mínimo que pide HLS: a una pieza se quedaba sin vídeo cada vez que la fuente entregaba a golpes (ver «Fire TV: tirones con y sin búfer»).
- **El servidor no se adelanta a la reproducción.** Emitir con una película no hace ráfaga inicial (`burst` = 0), y Ver yo no repone la reserva leyendo la fuente a ×1,25 (`refill` = 1): solo lee a velocidad real (`-re`). La reserva de Ver yo es de 3 s, el suelo de `localVodBufferSeconds`.
- **Se oculta el medidor «Búfer N s»** en el panel y en el visor `/ver` (en el visor se oculta sin quitarlo del diseño para no mover el volumen). La barra de tiempo de Ver yo sigue mostrando lo cargado.
- **La paciencia con la fuente es la de Corto** (reconexiones, silencio permitido, lista de televisores LG): no tiene que ver con el colchón.
- **Lo que cuesta:** cualquier corte de la conexión o del proveedor se nota al instante, y el arranque de una película es unos segundos más lento porque no hay ráfaga. Si los tirones eran por falta de colchón, empeorarán; Corto o Normal son entonces mejores.
- **No cambia** Chromecast, Fire TV con VLC ni la app de Samsung: llevan su propio búfer y no usan estos perfiles (ver «Qué reproductores lo usan»).
- **Sin medir:** no se ha comprobado con un reproductor real ni con las mediciones de este documento. Solo hay pruebas de que cada reproductor y FFmpeg reciben los valores indicados (`tests/playback-buffer.test.ts`, `tests/viewer-buffer.test.ts`, `tests/streaming.test.ts`).

## Perfil Máximo (60 s)

Solo se elige a mano: Automático nunca llega a él.

- **Solo cambia las películas y series.** Un canal en directo no puede cargar lo que todavía no se ha emitido, así que se comporta como Largo.
- **El servidor prepara hasta 60 s por delante** y conserva 45 piezas (90 s) en lugar de 30. Al empezar o saltar lee esos 60 s de la fuente tan rápido como esta los dé.
- **Todos ven el mismo momento.** El panel y el visor reciben en la lista principal la posición compartida (`#EXT-X-START`) y cargan desde ahí hacia delante.
- **Los reproductores que van por su cuenta** (Chromecast, VLC en Fire TV, app de Samsung y televisores con reproductor básico) empiezan por el final de la lista. Reciben una lista que termina 15 s después de la posición compartida, igual que en Largo, para que no vayan un minuto por delante del resto (`ownPaceList`).
- **Memoria en cada dispositivo** (calculada, no medida): unos 25 MB a 720p y 40 MB a 1080p. En Ver yo, un archivo muy pesado carga menos segundos para no pasar de 192 MiB.
- **El final de la película** se prepara un minuto antes de verse; la emisión sigue hasta que el reloj compartido llega al final.

## Modo Automático

Cada dispositivo decide por sí mismo; no hay un valor global que pague todo el mundo.

1. **Empieza en Corto**, igual que antes: una buena conexión no paga nada.
2. **Sube un nivel** cuando el dispositivo se para él mismo: dos paradas en un minuto, o una de 3 s o más. La primera parada de una buena conexión (cambio de fuente, un salto) se perdona.
3. **Baja un nivel** tras 10 minutos sin paradas.
4. **Se acuerda**: el nivel se guarda en ese navegador (`localStorage`, clave `localcast.bufferLevel`), así que no vuelve a pasar por las mismas paradas al reabrir.
5. **Nunca pasa de los niveles que ofrece el servidor** (ver «Muchos dispositivos») ni llega a Máximo.

En el servidor, Automático conserva lo que cuesta red o proveedor (ráfaga de 3 s y lista LG de 6 piezas) y toma el perfil Normal donde no cuesta nada hasta que hace falta: la reserva local en disco (25 s / 128 MiB, acotada) y la paciencia con una fuente que falla (5 reconexiones, 40 s). Consecuencia que conviene saber: **en Automático la reserva que prepara Ver yo en disco sube de 12 a 25 s** respecto a antes; el navegador sigue cargando según su propio nivel.

La lógica está en `nextBufferLevel` y `shouldEscalate` (compartidas con el panel) y se replica en ES5 en `apps/web/public/viewer/viewer.js`; `tests/viewer-buffer.test.ts` comprueba que ambas dan el mismo resultado.

## Muchos dispositivos

Cada dispositivo descarga los mismos fragmentos por su cuenta, así que un margen mayor cuesta a la red doméstica una vez por dispositivo, y todos lo llenan a la vez al empezar una emisión.

- Con **4 o más espectadores** el modo Automático solo ofrece Corto y Normal (`MANY_DEVICES`). Un perfil elegido a mano se respeta.
- **Ver yo cuenta siempre como un dispositivo**, aunque haya espectadores.
- El tráfico en reposo **no aumenta** con el margen (ver mediciones): lo que cuesta es el llenado inicial, una sola vez.

## Mala conexión: qué pasa en cada caso

| Situación                                       | Qué ocurre                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Corte breve del dispositivo (menos de 3 s)      | Corto lo nota un poco; Normal y Largo no                                                                                                                |
| Corte de unos 7 s                               | Corto se para unos 3 s; Normal casi no se nota; Largo no se para                                                                                        |
| Corte de unos 12 s                              | Todos se paran, pero Largo lo reduce a la mitad o menos                                                                                                 |
| Corte de unos 40 s viendo una película          | Con Máximo, en el panel y el visor no se para (ver mediciones)                                                                                          |
| El dispositivo pierde la red por completo       | Los fragmentos se reintentan según el perfil; en el visor, un error de red irrecuperable de hls.js se reintenta hasta 3 veces en vez de quedarse parado |
| La fuente del proveedor se corta o va a tirones | FFmpeg se reconecta (3 / 5 / 8 veces) y se espera 25 / 40 / 60 s de silencio antes de dar la emisión por parada                                         |
| Dispositivo lento (televisor básico)            | Mismo comportamiento; ver mediciones del dispositivo mínimo. Si se para, el modo Automático sube de nivel                                               |
| Pausa                                           | No se descarga ni se codifica de más: el margen no se llena mientras está en pausa                                                                      |
| Salto en una película                           | Reabre la fuente en el punto pedido; la ráfaga inicial vuelve a ser la del perfil                                                                       |
| Muchos dispositivos                             | Automático se limita a Normal; todos siguen reproduciendo (ver mediciones)                                                                              |

## Qué reproductores lo usan

| Reproductor                                         | Usa el margen | Cómo                                                                                        |
| --------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------- |
| Panel de Localcast (Ver yo y vista de la emisión)   | Sí            | `MediaPlayer.tsx` con `hlsBuffering()` y el nivel de `buffer-level.ts`                      |
| Visor `/ver` en navegadores y televisores modernos  | Sí            | `viewer.js` con su propio hls.js                                                            |
| Televisores LG y navegadores antiguos (lista corta) | Sí            | El servidor alarga la lista que entrega según `legacyPieces`; Máximo equivale a Largo       |
| Fire TV sin VLC (abre el visor para televisores)    | Sí            | Es la página `/ver?tv=1`                                                                    |
| App Samsung (Tizen, AVPlay)                         | **No**        | Conserva sus parámetros: no se pueden probar los de AVPlay sin un televisor real            |
| Chromecast y Fire TV con VLC                        | **No**        | Conservan sus listas y su ajuste automático de calidad (ver [CHROMECAST.md](CHROMECAST.md)) |

## Lo que se ve en la barra

La barra del reproductor muestra **Búfer N s**: los segundos de vídeo ya cargados por delante de la imagen, con una línea que se llena hasta el máximo del perfil en ese dispositivo. Está en el panel, en el visor `/ver` y en la página para televisores (`BufferMeter.tsx` y `viewer.js`, comprobado en `tests/browser/buffer-meter.spec.ts`).

- Es lo cargado de verdad (`video.buffered`), no el objetivo. En un directo suele quedar bastante por debajo del máximo, porque no se puede cargar lo que todavía no se ha emitido: con el perfil Largo se midieron unos 10 s de un máximo de 20. En una película sí se llena: con Máximo se midieron de 57 a 59 s.
- Se actualiza una vez por segundo y solo con los controles en pantalla; la página solo se redibuja cuando cambia la cifra.
- La app de Samsung, Chromecast y Fire TV con VLC no lo muestran: sus reproductores no informan de los segundos cargados o no usan esta barra.

## Mediciones

Con el visor real (hls.js en Edge, con Playwright), la carta de ajuste 720p y la conexión cortada por el protocolo de depuración de Chrome. Una sola ejecución por caso, en el ordenador de desarrollo. Cómo repetirlas: [VALIDACION.md](VALIDACION.md).

### Por perfil, con cortes de 3, 7 y 12 s (`buffer-profiles.spec.ts`)

| Perfil     | Arranque | Colchón en reposo | Tráfico en 20 s | Corte de 3 s      | Corte de 7 s      | Corte de 12 s     |
| ---------- | -------- | ----------------- | --------------- | ----------------- | ----------------- | ----------------- |
| **Corto**  | 2,7 s    | 0,7 s             | 8,4 MB          | 1 parada de 2,8 s | 1 parada de 3,0 s | 1 parada de 7,7 s |
| **Normal** | 6,4 s    | 4,2 s             | 8,4 MB          | sin paradas       | 1 parada de 0,8 s | 1 parada de 6,1 s |
| **Largo**  | 10,5 s   | 8,1 s             | 8,4 MB          | sin paradas       | sin paradas       | 1 parada de 2,2 s |

- **El margen no encarece el tráfico en reposo**: 8,4 MB en 20 s con los tres.
- **El coste del margen es el arranque**: Largo tarda unos 8 s más en empezar un directo porque espera 5 segmentos. Por eso Automático no empieza en él.

### Una película con el perfil Máximo (`buffer-max.spec.ts`)

Película de prueba de 4 minutos a 480p, servida desde el propio ordenador. La opción se elige en Ajustes, el dispositivo entra con la emisión ya empezada y se le corta la red 40 s.

| Reproductor             | Cargado | Quedaba tras 40 s sin red | 8 s después | Paradas | Distancia a la posición compartida al entrar |
| ----------------------- | ------- | ------------------------- | ----------- | ------- | -------------------------------------------- |
| Visor `/ver`            | 59,4 s  | 19,4 s                    | 57,4 s      | ninguna | 0 s                                          |
| Página para televisores | 57,1 s  | 17,1 s                    | 57,0 s      | ninguna | 0,4 s                                        |

- **Ver yo** cargó 59 s, con 60 s preparados por delante.
- **La salida para televisores con reproductor propio** llegaba 14 s por delante de la posición compartida, frente a 61 s de la lista completa.

### Modo Automático

- En una ejecución, el primer corte de 7 s paró la imagen 6,4 s; el dispositivo subió a Normal y los dos cortes siguientes no la pararon.
- En otra, un tropiezo del arranque ya había subido el nivel y los tres cortes pasaron sin paradas.

### Seis dispositivos a la vez

El servidor dejó de ofrecer el nivel Largo (2 niveles). Los seis siguieron reproduciendo, sin paradas, con arranques de 0,6 a 2,5 s, y cada uno avanzó 8 s en 8 s.

### Por calidad, con un dispositivo sin límites (`buffer-qualities.spec.ts`)

La carta de ajuste es 720p, así que se miden 360p, 480p y 720p. **1080p no se ha medido.** Corte de 5 s.

| Calidad | Margen | Arranque | Tráfico en 20 s | Fotogramas perdidos | Corte de 5 s      |
| ------- | ------ | -------- | --------------- | ------------------- | ----------------- |
| 360p    | Corto  | 2,6 s    | 2,5 MB          | 5 de 1202           | 1 parada de 3,5 s |
| 360p    | Largo  | 10,6 s   | 2,5 MB          | 0 de 1306           | sin paradas       |
| 480p    | Corto  | 2,4 s    | 4,1 MB          | 0 de 1152           | 1 parada de 5,9 s |
| 480p    | Largo  | 10,5 s   | 4,1 MB          | 0 de 1301           | sin paradas       |
| 720p    | Corto  | 2,3 s    | 8,4 MB          | 0 de 1169           | 1 parada de 5,1 s |
| 720p    | Largo  | 10,5 s   | 8,4 MB          | 0 de 1301           | sin paradas       |

### Por calidad, con un dispositivo mínimo

2,5 Mbit/s, 150 ms de retraso y un procesador cuatro veces más lento, como un televisor básico en una Wi‑Fi débil.

| Calidad pedida | Margen | Calidad reproducida | Arranque | Tráfico en 20 s | Fotogramas perdidos | Corte de 5 s      |
| -------------- | ------ | ------------------- | -------- | --------------- | ------------------- | ----------------- |
| 360p           | Corto  | 360p                | 7,1 s    | 2,5 MB          | 2 de 1201           | 1 parada de 2,5 s |
| 360p           | Largo  | 360p                | 10,3 s   | 2,5 MB          | 0 de 1288           | sin paradas       |
| 480p           | Corto  | 480p                | 9,0 s    | 4,1 MB          | 0 de 1225           | 1 parada de 1,9 s |
| 480p           | Largo  | 480p                | 12,2 s   | 5,2 MB          | 0 de 1299           | sin paradas       |
| 720p           | Corto  | **480p**            | 9,1 s    | 4,1 MB          | 0 de 1225           | 1 parada de 2,0 s |
| 720p           | Largo  | **480p**            | 12,1 s   | 5,2 MB          | 0 de 1297           | sin paradas       |

Lo que se ve:

- **La calidad se adapta sola.** Con 2,5 Mbit/s no cabe el 720p (unos 3 Mbit/s): hls.js baja a 480p y la imagen avanza sin paradas en reposo. El margen no interfiere con esa adaptación.
- **El procesador lento no es el problema.** Con el procesador cuatro veces más lento se perdieron 2 fotogramas de 1201 como mucho; el cuello de botella es la red.
- **El margen Largo evita la parada del corte de 5 s** en las tres calidades, pero cuesta unos 3 s más de arranque y, mientras se llena, algo más de tráfico (5,2 MB frente a 4,1 MB en los primeros 20 s; es un llenado único).
- **Con margen Corto, el dispositivo sin límites paró más ante el mismo corte** (3,5 a 5,9 s) que el mínimo (1,9 a 2,5 s). El colchón medido en reposo fue de 0,2 a 2,6 s en el primero y de 3,2 a 3,7 s en el segundo. Es una sola ejecución y no se ha aislado la causa; sí indica que la potencia del dispositivo no predice cuánto colchón tiene, y por eso Automático sube de nivel según lo que le pasa a cada dispositivo.

## Fire TV: tirones con y sin búfer (diciembre de 2026)

Medido con el servidor compilado, AMD AMF y el visor del Fire TV (`/ver?tv=1&solo=1`) en Edge con el procesador 4 veces más lento y una red de 25 Mbit/s y 20 ms. El Fire TV real no se pudo usar: su depuración ADB no reconoce la clave de este equipo.

- **Películas: la posición compartida iba pegada al final de la lista.** El reloj compartido iba 2 s por detrás de lo que FFmpeg decía tener, pero la última pieza no existe hasta que se cierra, así que lo publicado iba solo 1,3 a 1,9 s por delante de esa posición de media (Sin búfer, Corto y Automático), y a veces por detrás. Además, el visor empezaba a reproducir antes de que el reloj echara a andar y quedaba 3 a 4 s por delante de él, dentro de la tolerancia de 6 s, así que nadie lo devolvía. Resultado: el Fire TV nunca tenía más de 1 a 2 s cargados (mínimo 0,6 s) aunque el perfil pidiera 4 s, y cualquier bache de la Wi-Fi era un tirón. Se corrige en `StreamEngine`: la posición nunca se acerca a menos de `SHARED_LEAD` (6 s, las tres piezas que pide HLS) del final de lo publicado, la emisión de una película no se da por iniciada hasta que hay 6 s publicados, y todos los reproductores entran por la posición compartida (`#EXT-X-START`), no solo en Largo y Máximo. Lo publicado por delante pasó a 6,0 a 9,5 s (media 8,1) en todos los perfiles, y el visor con Corto pasó de 1,2 s cargados de media (mínimo 0,7) a 4,2 s (mínimo 3,7). El arranque de una película tarda unos segundos más.
- **Directos: a una o dos piezas del borde.** Sin búfer se situaba a una pieza (2 s) y Corto/Automático a dos (4 s). Una fuente que entrega a golpes (una lista HLS con piezas de 6 s, habitual en IPTV) publica tres piezas de golpe y luego nada durante 6 s, así que el reproductor se quedaba sin vídeo antes de cada golpe: Sin búfer, 2 paradas por minuto y mínimo 0,1 s cargado. Ahora todos se sitúan al menos a tres piezas (6 s): 0 paradas y mínimo 1,1 s.
- **Fire TV abriendo `/ver` a mano** recibía la interfaz completa del panel: su navegador (Silk) no se reconocía como televisor. Ahora se reconoce por el modelo (`AFT…`); las tabletas Fire (`KF…`) siguen con la interfaz completa.
- **VLC en el Fire TV** (cuando está instalado se abre con `cast.m3u8`) no usa estos perfiles. Se beneficia de que la lista tenga siempre 6 s publicados por delante de la posición compartida y la lista principal la indica ahora también en Corto; no se ha comprobado con VLC si la respeta.

## Qué no se ha podido comprobar

- **Televisores y reproductores reales**: AVPlay de Samsung, webOS de LG, Chromecast y Fire TV. Se emula la red y el procesador en un navegador de escritorio.
- **1080p**: la fuente de prueba es 720p. El margen depende del tamaño de los fragmentos, no de la resolución, pero a 1080p cada segundo pesa unos 5,5 Mbit/s en lugar de 3.
- **Consumo de CPU de FFmpeg** por perfil: no se midió por separado. El margen no cambia lo que se codifica, solo cuánto se adelanta al empezar o saltar (3 / 8 / 15 / 60 s en Emitir con películas).
- **Máximo en televisores reales**: no se sabe cuáles pueden guardar 60 s en memoria. hls.js reduce el margen si el navegador no admite más, pero no se ha provocado ese caso.
- **Ver yo con un archivo muy pesado que no declare su bitrate**: la reserva se calcula como si fueran 8 Mbit/s.
- **Sesiones largas**: las pruebas duran minutos. La bajada de nivel tras 10 minutos tranquilos se comprueba con tiempos simulados en `tests/playback-buffer.test.ts`, no esperando 10 minutos.

## Dónde está el código

| Qué                                                    | Dónde                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Perfiles, modo automático, reserva local               | `packages/shared/src/playback-buffer.ts`                                                                                  |
| Ajuste y su validación; niveles que se publican        | `apps/server/src/config.ts`, `apps/server/src/index.ts` (`withBuffer`)                                                    |
| Ráfaga, reconexiones y silencio permitido de la fuente | `packages/streaming/src/hls.ts`, `packages/streaming/src/engine.ts`                                                       |
| Lista de los televisores LG                            | `packages/streaming/src/legacy-hls.ts`                                                                                    |
| Lista recortada para reproductores que van por libre   | `packages/streaming/src/playlists.ts` (`withoutTail`), `engine.ts` (`ownPaceList`), `apps/server/src/cast/playlist.ts`    |
| Panel y nivel guardado                                 | `apps/web/src/components/MediaPlayer.tsx`, `apps/web/src/lib/buffer-level.ts`                                             |
| Ajuste en la interfaz                                  | `apps/web/src/components/SettingsPage.tsx`                                                                                |
| Visor (ES5)                                            | `apps/web/public/viewer/viewer.js`                                                                                        |
| Pruebas                                                | `tests/playback-buffer.test.ts`, `tests/viewer-buffer.test.ts`, `tests/buffer*.test.ts`, `tests/browser/buffer-*.spec.ts` |
