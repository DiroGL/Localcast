# Plan de adaptación de Localcast a extensión de Chrome

Fecha: 3 de noviembre de 2026.
Rama: `localcast_estension`, creada desde `main` (`60e9af7`).
Estado: versión autónoma implementada por autorización del usuario. Diseño existente conservado. Consulta `EXTENSION_CHROME.md` para instalación y límites comprobados. El chat y las consultas de IA se excluyen por petición posterior del usuario; se mantiene la búsqueda local.

## 1. Objetivo y alcance

Prioridad acordada: adaptar en esta rama toda la funcionalidad viable al entorno de extensión. La experiencia de Localcast es la referencia; sus tecnologías actuales no son un requisito. Podemos cambiar reproductor, almacenamiento, búsqueda, bibliotecas multimedia, herramientas de compilación y estructura cuando mejore el resultado. Reutilizar código solo cuando sea útil, sin obligar al navegador a imitar el servidor actual.

Crear una extensión Manifest V3 autónoma para Chrome de escritorio en Windows, macOS y Linux, sin instalar Node.js, FFmpeg, ejecutables auxiliares ni servicios locales. El icono abre la aplicación en una pestaña completa. La reproducción pertenece a esa pestaña y termina al cerrarla.

Alcance propuesto para la primera versión: listas M3U locales y remotas, TV/Series/Películas, búsqueda, favoritos, filtro adulto, progreso, reproducción de fuentes compatibles, ajustes y exportación/importación de datos. Guía XMLTV y catchup se incluyen. El chat de IA y sus consultas automáticas se excluyen para ahorrar recursos; el buscador local se conserva.

La emisión compartida LAN/Hamachi y el visor de espectadores quedan fuera de esta versión. Chromecast sería una función distinta que requeriría otra investigación; no equivale a la emisión actual. Móviles y televisores no forman parte del objetivo inicial. Multiplataforma no implica sincronización automática entre equipos.

## 2. Hallazgos del repositorio

- `apps/web`: React, estilos, navegación y componentes aprovechables, pero `App.tsx` y varios componentes dependen de `/api/*`, EventSource y estados del servidor.
- `packages/catalog/src/index.ts`: catálogo y búsquedas implementados sobre `node:sqlite`; necesitan otra persistencia y estrategia de búsqueda.
- `packages/catalog/src/m3u.ts` y `metadata.ts`: reglas aprovechables, mezcladas con archivos y hash de Node; hay que separar la lógica pura de la entrada/salida.
- `packages/streaming`: ejecuta FFmpeg/FFprobe y sirve HLS generado. No se puede trasladar directamente al navegador.
- `apps/server/src/assistant`: mezcla peticiones HTTP reutilizables con SQLite, archivos, AsyncLocalStorage y credenciales dependientes de Windows.
- `apps/web/vite.config.ts`: compilación del panel y visor; hace falta una compilación independiente para la extensión.
- Windows, firewall, supervisión de procesos, puertos y ciclo de vida del servidor no tienen equivalente necesario en el producto nuevo.

## 3. Arquitectura propuesta

- `apps/extension`: manifest, service worker de eventos, página principal, iconos y compilación Vite independiente.
- `packages/catalog-core`: parser, metadatos, clasificación, normalización de búsqueda e identidades sin dependencias Node.
- `packages/browser-data`: IndexedDB, versiones de esquema, importación por lotes y consultas paginadas.
- `packages/browser-playback`: selección de motores, detección de capacidades, demultiplexado/remultiplexado, conversión de audio/vídeo cuando sea viable, pistas, sincronización, cancelación y búfer acotado. Nombres de paquetes orientativos; la prueba técnica decidirá las bibliotecas concretas.
- Adaptador de servicios para la interfaz: catálogo, ajustes, favoritos, progreso, reproducción, guía y asistente. Sustituye el acoplamiento a rutas HTTP; el adaptador de escritorio puede conservarse.

La página principal mantiene el reproductor y el trabajo activo. Un Web Worker procesa importaciones e índices para no bloquear React. El service worker se usa para eventos de extensión y apertura de la pestaña; no mantiene el reproductor ni operaciones largas que dependan de que siga vivo. Su suspensión no debe perder datos ni detener la reproducción.

No inyectar contenido en otras webs ni pedir permisos de navegación sin una necesidad concreta. Todo el código ejecutable, incluidos los workers de hls.js, se incluye en el paquete y cumple la CSP de Manifest V3.

## 4. Red, permisos y datos

- Pedir acceso a los orígenes necesarios al añadir una lista o proveedor, usando permisos de host opcionales HTTP/HTTPS. Incluir en el flujo los dominios de redirecciones, segmentos, claves HLS, guía e imágenes cuando corresponda.
- Probar las peticiones en contexto real de extensión. Los permisos de host permiten peticiones privilegiadas, pero no garantizan que cualquier elemento de vídeo, worker, servidor o autenticación funcione.
- No asumir que User-Agent, Referer o cookies se pueden reproducir como en FFmpeg. Inventariar las fuentes que los exigen y validar una solución acotada; solicitar permisos adicionales solo si queda justificado.
- IndexedDB para catálogo, listas, guía y cachés grandes; `chrome.storage.local` para preferencias pequeñas. Evaluar `unlimitedStorage` con listas grandes y controlar igualmente el espacio disponible.
- Importación incremental y cancelable, con catálogo provisional: solo activar la nueva versión después de validar. Un fallo conserva el catálogo anterior. Mantener provisionalmente el objetivo actual de hasta 512 MB, sujeto a medición; no cargar todo el archivo ni el catálogo en memoria.
- Conservar identidades estables de contenido para no perder favoritos y progreso al actualizar. Diseñar migraciones versionadas y coordinación entre pestañas.
- Datos locales por defecto. Exportar/importar catálogo o listas, favoritos, progreso y ajustes con selección explícita. No incluir claves de IA por defecto. Las URLs de listas pueden contener credenciales y no deben aparecer en logs ni pruebas.
- No prometer cifrado equivalente al almacén de credenciales de Windows: una extensión no puede ocultar de forma absoluta una clave al propietario del perfil. Limitar acceso de los contextos y evitar claves en el código o sincronización.

## 5. Adaptación multimedia dentro del navegador

El objetivo incluye adaptar el contenido dentro de la extensión, sin exigir un programa auxiliar. No limitar el producto a lo que reproduce directamente un elemento de vídeo. Construir una cadena de alternativas que procese solo lo necesario:

1. Reproducción original mediante el navegador o motor de streaming.
2. Demultiplexar/remultiplexar: cambiar contenedor y empaquetado sin recodificar las muestras, manteniendo calidad original.
3. Conservar el vídeo y convertir únicamente el audio incompatible mediante un decodificador WebAssembly y una salida admitida. Evaluar AAC/Opus y MediaSource frente a una salida Web Audio; comprobar sincronización y búsqueda temporal.
4. Si falta decodificación nativa de vídeo, evaluar decodificadores WebAssembly y presentación directa. Valorar WebCodecs para los códecs admitidos y, solo si hace falta, recodificación hacia una salida reproducible. WebCodecs no aporta por sí mismo un decodificador para un códec ausente.
5. Evaluar conversión más completa con FFmpeg WebAssembly u otra biblioteca si las etapas anteriores no bastan, usando workers y procesamiento incremental cuando la biblioteca lo permita. Una herramienta que exige descargar una película completa no sirve como motor general de reproducción ni de directo.

La biblioteca actual hls.js es una candidata para HLS, no una obligación. Comparar motores y demultiplexores según fuentes reales, compatibilidad con Manifest V3, licencia, mantenimiento, memoria, tamaño del paquete, pistas y acceso HTTP. Distinguir HLS con segmentos TS de una URL MPEG-TS continua; también distinguir cambiar un contenedor MKV de convertir sus códecs.

Detectar capacidades reales por configuración, perfil, resolución y frecuencia. La aceleración GPU puede estar disponible mediante las APIs del navegador, sin poder ejecutar los codificadores nativos de FFmpeg. Si el motor necesita hilos/SharedArrayBuffer, verificar aislamiento, CSP y workers en una extensión instalada antes de basar el diseño en ello.

Audio y vídeo deben compartir un reloj; incluir fotogramas B, desfases iniciales, cambio de audio, pausa, reanudación y búsqueda. Evitar conservar pistas duplicadas o continuar recibiendo una fuente al cambiar contenido. La conversión se hace por demanda, con colas y memoria limitadas; no generar archivos de vídeo permanentes.

Subtítulos: admitir primero los de texto mediante conversión local si hace falta; investigar representación superpuesta de subtítulos de imagen para evitar recodificar todo el vídeo. Evaluar compatibilidad por formato; no prometer todos los subtítulos incrustados de FFmpeg.

Crear una matriz con HLS H.264/AAC, MP4, MPEG-TS continuo, MKV, HEVC, AC3/EAC3, múltiples audios, subtítulos de texto e imagen, redirecciones y cabeceras especiales. Para cada caso registrar: motor, método de adaptación, sistema/equipo, arranque, búsqueda, estabilidad, consumo y sincronía. La compatibilidad de HEVC y otros códecs puede variar por sistema y hardware.

Clasificar cada función/formato como: validado, experimental, pendiente o incompatible con causa documentada. Un fallo de una biblioteca exige investigar otra vía razonable antes de declarar imposible una función.

Estados separados: formato/códec no compatible, permiso pendiente, autenticación, error HTTP, red, fuente caducada y DRM. No tratar errores de red como errores de códec. No implementar evasión de DRM.

Criterio de producto: conservar resolución y cadencia cuando sea viable; mostrar claramente cuándo se convierte contenido y si hay pérdida de calidad. Si no se mantiene tiempo real, ofrecer una opción explícita de menor calidad cuando exista una ruta viable, o explicar el límite. No prometer transcodificación de cualquier directo en cualquier ordenador.

## 6. Fases y criterios de aceptación

### Fase 0 — Prueba de viabilidad de reproducción y red

Crear una extensión mínima cargable y ensayar una muestra representativa de fuentes autorizadas del usuario, sin copiar credenciales al repositorio. Verificar permisos, redirecciones, CSP, hls.js y formatos en contexto `chrome-extension://`.

Entrega: matriz de compatibilidad, comparación de bibliotecas y decisión de motores/formato admitido. Incluir prototipos de remultiplexado, audio convertido con vídeo conservado y adaptación de vídeo/subtítulos para los casos relevantes. Medir reproducción sostenida de directos, no solo que aparezca el primer fotograma. Esta fase es la condición para comprometer el alcance del reproductor. Si una fuente clave falla, documentar el motivo y las alternativas antes de migrar toda la interfaz.

### Fase 1 — Base de extensión y contratos

Añadir manifest MV3, compilación `build:extension`, pestaña principal, service worker mínimo y servicios tipados. Separar tipos de reproducción local de estados de emisión. Mantener operativa la compilación de escritorio mientras se comparte código.

Aceptación: paquete autónomo cargable; abre la interfaz sin localhost, procesos externos, código remoto ni errores CSP.

### Fase 2 — Catálogo y persistencia

Extraer parser y metadatos puros; implementar IndexedDB, importación de archivo/enlace, varias listas, actualización, índices y búsqueda. Conservar agrupaciones, series/temporadas, favoritos y filtro adulto. Evaluar rendimiento de búsqueda antes de decidir si hace falta otro índice; no trasladar SQL FTS literalmente.

Aceptación: catálogo persistente tras reiniciar Chrome; importación inválida/cancelada conserva los datos; actualización no pierde favoritos/progreso; interfaz usable con listas grandes. Registrar tiempos y consumo para muestras crecientes, incluida la mayor lista disponible.

### Fase 3 — Reproductor y adaptación multimedia integrados

Integrar los motores y las rutas de adaptación validados en fase 0. Dividir la entrega en reproducción original/remultiplexado, conversión de audio y adaptación de vídeo/subtítulos, conservando cada avance utilizable. Registrar alternativas descartadas y su motivo técnico. Adaptar MediaPlayer, controles, pistas, volumen, pantalla completa, avance y continuar VOD. Reemplazar arranque/parada/progreso HTTP por servicios locales y eventos. Al cambiar contenido, abortar peticiones y liberar el motor anterior. No descargar fuentes antes de reproducir ni guardar vídeo permanentemente.

Aceptación: reproducción comprobada con fuentes de prueba y reales; error claro para formatos no admitidos; cierre/parada libera conexiones; pausa y búfer tienen límites medidos. No prometer que pausar detiene toda petición: depende del motor y del formato.

### Fase 4 — Interfaz y portabilidad de datos

Conservar identidad visual, navegación y biblioteca. Retirar controles de emisión, red, GPU, firewall y apagar servidor en la variante extensión. Añadir permisos, estado de almacenamiento, exportación/importación y diagnóstico de compatibilidad. Migrar datos de escritorio mediante exportación explícita; el origen localhost no comparte almacenamiento con la extensión.

Aceptación: recorrido completo instalar → importar → buscar → reproducir → guardar progreso → cerrar → volver a abrir. Copia exportada recuperable en otro equipo. Comportamiento definido para varias pestañas y reproductores.

### Fase 5 — Guía y catchup (IA excluida por instrucción posterior)

Separar lógica pura y proveedores HTTP de archivos/SQLite/procesos. Llevar cachés a IndexedDB; adaptar cancelación y cuotas. Recuperar guía, búsqueda de programas, catchup y valoraciones. Asistente con clave aportada por el usuario y solo proveedores que funcionen desde una extensión. Proveedores locales son opcionales y requieren un servicio externo; no pertenecen al funcionamiento autónomo básico.

Aceptación: las funciones de catálogo funcionan sin IA; claves excluidas de exportación por defecto; guía/cache sobreviven a reinicios; errores de proveedor no bloquean la biblioteca. Solicitudes externas limitadas a lo que la función requiere.

### Fase 6 — Validación y distribución

Pruebas de lógica y persistencia; Playwright con extensión cargada en Chromium compatible, y verificación manual en Chrome estable. Probar reinicio del service worker, revocación de permisos, pérdida de red, actualización de esquema, importación interrumpida y CSP. Ejecutar pruebas reales en Windows, macOS y Linux: una sola máquina no demuestra compatibilidad multiplataforma.

Entregar carpeta y ZIP de extensión, instrucciones y limitaciones conocidas. Preparar ficha y política de privacidad si se publica en Chrome Web Store; publicar será una acción posterior explícita. La carga manual sirve para desarrollo y prueba, pero no garantiza instalación en equipos administrados.

## 7. Orden recomendado y definición de terminado

Orden: viabilidad → base → catálogo → reproductor → interfaz/datos → guía/IA → distribución. El primer hito útil termina en fase 4; fase 5 recupera las funciones avanzadas y fase 6 valida cada entrega distribuible.

La extensión completa busca recuperar todas las funciones viables del escritorio; el primer hito no equivale a dar por terminada la adaptación. La primera versión está terminada cuando se instala sin componentes nativos, importa listas, permite navegar y buscar, reproduce las fuentes declaradas compatibles, conserva datos, permite trasladarlos y ha sido verificada en los tres sistemas objetivo. Las incompatibilidades deben estar documentadas por formato y causa.

No se asignan fechas todavía: dependen de la matriz de fuentes y del rendimiento del catálogo. No se requiere decidir ahora entre mantener toda la aplicación de escritorio o retirarla: la migración se desarrolla por separado dentro de esta rama.

## 8. Referencias técnicas oficiales

- Peticiones y permisos de host: https://developer.chrome.com/docs/extensions/develop/concepts/network-requests
- Ciclo de vida del service worker: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Almacenamiento y cuotas: https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies
- API de ajustes: https://developer.chrome.com/docs/extensions/reference/api/storage

## 9. Inventario de funciones y estrategia de migración

| Función actual                                             | Destino propuesto                                          | Condición de aceptación                                            |
| ---------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ |
| TV, películas, series, temporadas y episodios              | Conservar experiencia y clasificación                      | Navegación y orden equivalentes con las mismas listas              |
| Importar archivo/enlace, varias listas y actualizar        | Archivos del navegador, fetch y persistencia transaccional | No perder catálogo válido ante errores                             |
| Búsqueda global y relaciones de títulos                    | Índices locales y reglas compartidas cuando sean útiles    | Resultados correctos y respuesta medida con listas grandes         |
| Favoritos, filtro adulto, vistos y continuar               | Persistencia local versionada                              | Conservarlos entre reinicios y actualizaciones de lista            |
| Directo y VOD                                              | Motores web con adaptación incremental                     | Fuentes validadas, búsqueda VOD y directo sostenido                |
| Audio y subtítulos                                         | Selección, conversión o representación local               | Sincronía y cambios de pista comprobados                           |
| Calidad Fuente y modo compatible                           | Conservar original o activar adaptación necesaria          | Indicación clara y sin reducción silenciosa                        |
| Guía y programas anteriores/catchup                        | Servicios del navegador y caché local                      | Recuperar proveedores viables y reproducción de programas          |
| Asistente, proveedores y valoraciones                      | Servicios HTTP y almacenamiento locales                    | Revisar proveedor por proveedor, sin dependencia obligatoria de IA |
| Catálogo sin conexión                                      | Lectura de datos persistidos                               | Navegar sin red; reproducir sigue requiriendo acceso a la fuente   |
| Trasladar datos a otro equipo                              | Exportación/importación portable                           | Recuperación verificable, sin sincronización automática implícita  |
| Emitir por LAN/Hamachi y visor compartido                  | Fuera del primer alcance autónomo                          | No mostrar controles que dependan de un servidor inexistente       |
| Chromecast u otros destinos                                | Investigación separada si se solicita                      | No confundir envío a dispositivo con servidor LAN                  |
| Ejecutable, firewall, GPU de FFmpeg y apagado del servidor | Sustituir por ciclo de vida y capacidades del navegador    | Instalación y uso sin componentes nativos                          |

## 10. Secuencia inmediata tras revisar el plan

1. Acordar el alcance descrito y comenzar por los riesgos técnicos de multimedia, red y listas grandes.
2. Preparar fuentes sintéticas de prueba sin credenciales y seleccionar muestras reales autorizadas, sin modificar las listas originales.
3. Crear prototipos aislados de la fase 0 y registrar resultados reproducibles; no reescribir toda la interfaz antes de conocerlos.
4. Elegir las tecnologías a partir de esos resultados y actualizar este documento con los límites comprobados.
5. Implementar fases incrementales conservando una extensión instalable en cada hito y un inventario visible de funciones recuperadas y pendientes.

Referencias adicionales:

- hls.js y adaptación de segmentos: https://github.com/video-dev/hls.js
- WebCodecs y capacidades del navegador: https://www.w3.org/TR/webcodecs/
- Limitaciones y rendimiento de FFmpeg WebAssembly: https://github.com/ffmpegwasm/ffmpeg.wasm/blob/main/apps/website/docs/faq.md

## 11. Resultado de implementación en esta rama

- Extensión MV3 instalable en `dist/extension`, construida con `npm run build:extension`.
- Se reutilizan biblioteca, tarjetas, temporadas, carpetas, categorías, guía visual y estilos; nueva capa de servicios sobre IndexedDB y Web Worker, sin servidor.
- Importación incremental y transaccional, varias listas y actualización manual por enlace; favoritos, filtro adulto, progreso y copia portable. Limpieza de generaciones incompletas antes de importar bajo un bloqueo compartido entre pestañas.
- Búsqueda local con relaciones de títulos; no se importa el chat ni se ejecutan consultas de IA. Los motores se cargan bajo demanda.
- Reproducción nativa, HLS y MPEG-TS/FLV, con remultiplexado. FFmpeg WebAssembly de un hilo para adaptar contenedor, audio o vídeo de archivos completos de hasta 128 MB, por selección explícita; no equivale a conversión continua de fuentes grandes.
- Guía XMLTV local/remota y catchup Xtream adaptado a APIs del navegador.
- Pruebas específicas del parser, identidades compatibles, cancelación, búsquedas y zonas horarias. Pruebas de integración con una extensión instalada y muestras multimedia generadas para verificar los motores y conversiones.
- Pendiente de validación física: macOS/Linux, listas reales representativas, cargas de 512 MB, diálogo manual de permisos y todas las combinaciones de pistas/códecs.
- Investigación futura: adaptación incremental de audio/vídeo incompatible en directos y VOD grandes, subtítulos de imagen y cabeceras especiales. Estas funciones no se anuncian como implementadas.
- La prueba existente `assistant-concurrency.test.ts` del producto de escritorio falla con `Missing expected rejection`; no se ha modificado el asistente para ocultar ese fallo. El chat está ausente de la extensión.

Las fases anteriores documentan el diseño original y las posibles ampliaciones. Este apartado y la guía de uso describen el alcance real entregado; no se promete compatibilidad universal por completar la estructura de la aplicación.

## 12. Corrección 0.2.0 tras pruebas con fuentes reales

- Se reprodujo el rechazo HTTP 403 del proveedor al recibir el User-Agent de Chrome. Las peticiones de la extensión ahora emplean un identificador de reproductor, mediante reglas de sesión limitadas a la propia extensión y permisos de host concedidos. Las páginas ajenas no se modifican.
- Catchup solicita permisos al pulsar su pestaña, antes de operaciones asíncronas. Se admiten redirecciones de la API y se muestran códigos HTTP útiles.
- Verificación real: TV reproduciendo y catchup mostrando 52 programas de un canal y reproduciendo un programa. No se guardaron credenciales en el repositorio ni en la documentación.
- Adaptación incremental MKV con Mediabunny, audio AC3/EAC3 mediante un worker WebAssembly local y salida Opus cuando es necesaria. No descarga el archivo entero; caché y búfer acotados. Pausa y salto fuera del búfer verificados con una muestra válida.
- Una fuente MKV real contiene paquetes vacíos/corruptos: Chromium rechaza sus fragmentos y FFmpeg independiente detecta cientos de errores NAL. Ese caso no queda resuelto ni se anuncia compatibilidad universal.
- Índices versión 2: resolución directa por ID y lectura de TV por categoría, sin recorrer todas las películas/episodios. Migración desde versión 1 comprobada sin pérdida de datos.
- Validación: seis pruebas del núcleo e integración instalada con servidor que rechaza navegadores, API con redirecciones, reproducción/conversión, pausa/búsqueda y recuperación de datos. ZIP actualizado en `release/Localcast-extension.zip`.

## 13. Recuperación de reproducción 0.3.0

- Los canales compatibles conservan su motor. Un fallo multimedia de MPEG-TS/FLV activa una ruta incremental antes de mostrar un error definitivo; en Xtream directo se prueba después HLS y, si procede, adaptación de HLS. Los intentos se registran para impedir bucles. Los errores originales de red/autorización no disparan conversiones.
- TS en directo se lee secuencialmente, preservando puntos de acceso indicados por el contenedor y evitando búsquedas de un IDR hasta el final de una fuente sin final conocido. Se copia el vídeo y se transforma AC3/EAC3 a Opus cuando es necesario.
- Normalización de relojes TS/HLS sin modificar el vídeo comprimido ni reducir resolución.
- Catch up Xtream reanuda y busca por tramos calculados en minutos, manteniendo la posición global del programa; no depende de saltos arbitrarios por bytes dentro del TS.
- Caché y búfer acotados, cancelación al cerrar/cambiar motor y tiempo máximo de arranque de 30 segundos. La compatibilidad final del vídeo sigue dependiendo del navegador, el equipo y la integridad de la fuente.
- Ocho pruebas de núcleo e integración instalada con recuperación automática Dolby, TS con reloj desplazado y salto Catch up fuera del búfer. Se mantiene el diseño y la ausencia del chat IA.
- Pruebas reales adicionales: Liga de Campeones HD y un programa reciente de MotoGP Catch up reproducidos con audio. Sigue pendiente la variante Liga de Campeones HD 1080, con H.264 entrelazado y puntos de recuperación rechazados en el equipo de prueba. La limpieza de SEI se investigó, pero no resolvió la reproducción mediante MediaSource y se descartó del paquete.

## 14. Corrección del arranque 0.3.1

- Reproducido el fallo de Antena 3 HD 1080: el adaptador volvía a posicionar el reloj a cero en cada fragmento, dentro de un intervalo inicial sin vídeo reproducible. Ahora selecciona un intervalo con datos suficientes y posiciona una sola vez. El búfer sigue acotado mientras se espera el arranque.
- MPEG-TS/HLS intentan reproducir antes de cualquier adaptación: se elimina el cambio anticipado por `isTypeSupported` y solo se recuperan errores reales. Se ignoran eventos sin error vigente y cancelaciones normales de carga.
- Un `AbortError` de `play()` no solicita interacción. `NotAllowedError` sí la solicita, y el estado se restaura cuando el usuario reproduce. Se muestra el motor activo para que Automático sea comprensible.
- Antena 3 HD 1080 verificado dos veces con imagen y sonido en Automático; MPEG-TS manual en el equipo de prueba solo recuperaba imagen porque rechazaba EAC3. Liga de Campeones HD 1080 mantiene el fallo de decodificación conocido.
- Diez pruebas del núcleo e integración instalada ampliada con audio retrasado, arranque por gesto y comprobación del motor MPEG-TS en fuentes compatibles.

## 15. Proporción de imagen 0.3.2

- Corregido el cálculo de altura H.264 entrelazada de Mediabunny 1.65.1: se aplica `2 - frame_mbs_only_flag` a las filas de macrobloques antes del recorte. Conserva la proporción de píxel y el vídeo comprimido; no obliga a usar 16:9 en otras fuentes.
- Parche reproducible durante la compilación, sin editar `node_modules`. La compilación exige revisar la corrección si cambia el código original. El archivo MPL modificado y el parche se incluyen en el paquete.
- El vídeo utiliza `object-fit: contain`; pantalla completa elimina el límite de altura de la ventana normal.
- Once pruebas del núcleo e integración con una fuente entrelazada 720 × 576 de píxel no cuadrado, presentada en 16:9, y ventanas grandes/pequeñas. Se comprueban también metadatos progresivos, recorte de 1088 a 1080 y fuentes 4:3.
- Antena 3 HD 1080 real verificado con imagen, audio y proporción de presentación 1920 × 1080.
