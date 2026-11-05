# Localcast para Chrome

Esta rama incluye una extensión Manifest V3 autónoma. Conserva el diseño de Localcast y ejecuta catálogo, búsqueda y reproducción en el navegador. No necesita iniciar el servidor, instalar Node.js ni FFmpeg en el equipo que la utiliza.

## Actualizar a 0.3.2

Sobrescribe el contenido de la carpeta que ya cargaste en Chrome con el ZIP nuevo. Cierra las pestañas de Localcast, abre `chrome://extensions` y pulsa **Recargar** en Localcast. No elimines la extensión: mantener su carpeta y su ID conserva listas, favoritos y progreso. Acepta el acceso a las fuentes cuando lo solicite al reproducir o abrir Catch up.

La 0.3.2 corrige la imagen achatada de los vídeos H.264 entrelazados: el adaptador calculaba la altura de un solo campo en lugar del fotograma completo. Se corrigen los metadatos antes del recorte, conservando la proporción de píxel y el vídeo comprimido original. El reproductor encaja la imagen sin estirarla ni recortarla, también al cambiar el tamaño de la ventana o entrar en pantalla completa. No se fuerza 16:9 a fuentes 4:3.

La 0.3.1 corrige el arranque en negro de fuentes con un hueco inicial entre vídeo y audio: espera datos reproducibles y coloca el reloj una sola vez dentro de ese intervalo. No cambia de MPEG-TS/HLS por una comprobación anticipada de códec; activa la recuperación tras un error real del motor o del vídeo. El reproductor muestra el motor activo. Solo solicita pulsar reproducir cuando Chrome exige un gesto, sin confundir cancelaciones de carga con bloqueos de reproducción.

El modo automático recupera fallos de formato MPEG-TS/FLV y HLS mediante adaptación por fragmentos: convierte AC3/EAC3 a Opus, normaliza el reloj de la fuente y conserva el vídeo compatible. En directos Xtream también prueba una alternativa HLS si la primera adaptación falla. Los intentos son limitados y no se inicia una conversión por un rechazo de red o permisos.

Catch up puede recuperar y buscar una posición solicitando al proveedor el tramo por fecha y hora. Los canales que se reproducen correctamente mantienen su motor habitual. Se conservan también las correcciones 0.2.0 de permisos, redirecciones, User-Agent e índices del catálogo, sin borrar datos.

## Preparar e instalar

Para **compilar** desde el código se necesita Node.js 22.13 o posterior:

```sh
npm ci
npm run build:extension
```

`npm run package:extension` compila y genera `release/Localcast-extension.zip`, con el manifest en la raíz del ZIP.

En Chrome de Windows, macOS o Linux:

1. Abre `chrome://extensions` y activa **Modo Desarrollador**.
2. Pulsa **Cargar descomprimida** y selecciona `dist/extension` (la carpeta que contiene `manifest.json`). Si recibiste el ZIP, extráelo y selecciona esa carpeta.
3. Fija Localcast en la barra de extensiones y pulsa su icono. La aplicación se abre en una pestaña; otro clic busca y enfoca la pestaña existente.
4. Abre **Ajustes**, importa un M3U desde archivo o enlace y elige **Ver yo**.

Node.js solo se necesita para construir el paquete, no para instalarlo o usarlo. El ZIP no se instala directamente en Chrome. Los equipos administrados pueden impedir cargar extensiones manualmente. Publicar en Chrome Web Store es un paso aparte.

No cambies la ubicación de la carpeta instalada: Chrome necesita conservarla. Mantener la misma carpeta e ID de extensión al actualizar conserva IndexedDB y el progreso. Cambiar de carpeta o reinstalar con otro ID puede crear un perfil nuevo; exporta una copia primero.

## Funciones disponibles

- Diseño, navegación, tarjetas, carpetas, ordenación y biblioteca del producto actual.
- Importación incremental de M3U, varias listas, actualización manual de enlaces y sustitución transaccional del catálogo. Un fallo o cancelación conserva la lista anterior.
- TV, películas, series → temporadas → episodios, favoritos de series completas y filtro adulto.
- Búsqueda global local, relaciones de títulos y categorías, sin servicios externos de IA.
- Posición local, continuar y marcado de vistos. Los datos se conservan en este perfil del navegador; no se sincronizan automáticamente entre equipos.
- Guía XMLTV desde archivo o enlace, con la guía visual existente. XML sin comprimir hasta 32 MB; `tvg-id` debe coincidir con los canales. Se conservan programas de los últimos 14 días y próximos 30.
- Catchup de proveedores Xtream compatibles: canales, programas y selección de intervalo. Depende del acceso y archivo ofrecidos por el proveedor.
- Exportación de la lista activa, favoritos y progreso; recuperación en otro equipo. Para exportar otras listas, selecciónalas antes. La guía se importa por separado.
- Sin chat de IA, consultas de IA automáticas, anuncios de proveedores ni carga de sus modelos.

## Reproducción y adaptación

El reproductor elige vídeo nativo, HLS o MPEG-TS/FLV. HLS y MPEG-TS pueden adaptar el contenedor conservando las muestras comprimidas: esto no añade códecs ausentes. En HLS se pueden elegir las calidades, audios y subtítulos que exponga la fuente.

En el selector **Motor** se puede elegir explícitamente:

| Modo                    | Qué hace                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| Automático              | Detecta formato y recupera fallos multimedia mediante adaptación y alternativas compatibles                 |
| Vídeo nativo            | Entrega la fuente al reproductor del navegador                                                              |
| HLS                     | Reproduce HLS; reconoce la alternativa `.m3u8` de enlaces Xtream `/live/…/id.ts`                            |
| MPEG-TS / FLV           | Remultiplexa el flujo mediante mpegts.js                                                                    |
| Adaptar por fragmentos  | Adapta MKV, TS y HLS compatibles, conserva el vídeo y convierte AC3/EAC3 a Opus; admite directos y Catch up |
| Adaptar contenedor      | Procesa un archivo pequeño con FFmpeg WebAssembly, copiando vídeo y audio                                   |
| Convertir audio         | Conserva el vídeo y convierte el primer audio a AAC                                                         |
| Convertir vídeo y audio | Convierte a H.264/AAC dentro del navegador                                                                  |

Las tres últimas opciones son **para archivos completos de hasta 128 MB**, requieren descargarlos en memoria y solo se cargan al elegirlas. No son un motor universal de conversión continua. El procesamiento tiene un tiempo máximo de tres minutos; puede consumir bastante CPU y memoria. La conversión completa usa CRF 23 y puede perder detalle. No se reduce la resolución de forma deliberada. Cerrar el reproductor o cambiar de motor cancela y libera el motor de conversión.

La adaptación por fragmentos no tiene el límite de archivo de 128 MB: usa una caché de entrada acotada y un búfer de reproducción corto. Los directos TS se procesan secuencialmente; en Catch up Xtream, los saltos fuera del búfer solicitan otro tramo al proveedor. En otros VOD los saltos dependen del soporte de rangos del servidor. El navegador debe admitir el vídeo: esta opción no lo recodifica. Se han verificado MKV/AC3, pausa, búsqueda, TS con reloj desplazado y recuperación automática AC3/Opus. Si no llega vídeo reproducible en 30 segundos, se intenta la siguiente ruta disponible o se informa del fallo.

Las fuentes dañadas pueden fallar: en una muestra MKV real también FFmpeg detectó paquetes corruptos y cientos de errores NAL. El vídeo entrelazado y las variantes de H.264 dependen del decodificador del equipo; retirar metadatos o convertir audio no garantiza que todas las variantes se reproduzcan. No se anuncia compatibilidad universal.

No se admite conversión completa de películas grandes o directos, selección de pistas dentro de la conversión de archivos ni subtítulos de imagen. No se garantiza HEVC u otros códecs en todos los sistemas. Fuentes con DRM pueden requerir otra ruta. Se aplican el User-Agent/Referer del M3U cuando existen, y un identificador de reproductor para proveedores que rechazan navegadores; estas reglas solo afectan a peticiones de Localcast, no a otras páginas.

No hay emisión LAN/Hamachi, servidor de espectadores ni integración Chromecast. Cerrar la pestaña detiene su reproducción. El tamaño y los límites de búfer dependen del motor; pausar no garantiza cero peticiones en todos los formatos.

## Datos y permisos

IndexedDB guarda catálogo, listas, favoritos y guía. El almacenamiento local guarda el progreso. La extensión solicita almacenamiento y `unlimitedStorage` para catálogos grandes, pero sigue dependiendo del disco disponible. La importación admite hasta 512 MB; no se ha certificado ese máximo en todos los equipos.

Al importar enlaces o reproducir, Chrome solicita acceso a HTTP/HTTPS porque listas, redirecciones y segmentos pueden usar dominios diferentes. No se inyectan scripts en páginas ajenas ni se lee su historial. Puedes revocar acceso desde los ajustes de la extensión; hacerlo puede impedir actualizar o reproducir. Las peticiones salen directamente del equipo al proveedor del contenido o de la guía.

Los enlaces pueden contener credenciales. Las copias de seguridad las incluyen si están dentro de las URLs; no las compartas públicamente. La copia JSON y su recuperación están limitadas a 128 MB. Los datos del escritorio en localhost no se leen automáticamente: exporta/importa la lista y vuelve a configurar la guía.

## Verificación y límites de la entrega

```sh
npm run check
npm run check:extension
npm run test:extension:core
npm run build:extension
npm run test:extension
```

La prueba de integración necesita Chromium de Playwright (`npx playwright install chromium`) y FFmpeg **solo para crear las muestras de prueba**. En Windows busca `tools/ffmpeg/bin/ffmpeg.exe`; en otros sistemas usa `ffmpeg` del PATH o `FFMPEG_PATH`. Si Chromium está en otro directorio, define `PLAYWRIGHT_BROWSERS_PATH`.

La prueba valida el manifest exacto. Para automatizar reproducción en modo headless emplea después una copia temporal con permisos de host preconcedidos, sin cambiar los permisos del paquete distribuido. Por tanto, no prueba la aceptación manual del diálogo nativo de permisos.

Se han probado en Windows: importación/persistencia, conservación ante importación inválida o cancelada, series, favoritos, filtro, búsqueda, HLS, TS, las tres adaptaciones WebAssembly, guía, copia portable, actualización remota y catchup con proveedor simulado. Son muestras controladas: no certifican todas las listas ni sustituyen las pruebas físicas en macOS/Linux. La integración genera capturas en `artifacts/extension-tests`.

Verificación de esta entrega: comprobaciones TypeScript, once pruebas del núcleo y prueba de integración instalada. Incluyen altura entrelazada, recorte, proporciones 16:9/4:3 y píxeles no cuadrados, visualización en ventanas grandes y pequeñas, arranque con huecos iniciales, cancelación/autoplay, conservación de MPEG-TS cuando funciona, orden de recuperación sin bucles, audio AC3/Opus, reloj TS desplazado y búsqueda Catch up por fecha/hora. La batería existente del escritorio dio 94/95; falla también de forma aislada `assistant-concurrency.test.ts` con `Missing expected rejection`. No se ha cambiado el asistente de escritorio para alterar ese resultado; no se incluye en la extensión.

El paquete contiene todo el código ejecutable; no descarga JavaScript ni WebAssembly desde una CDN al usarlo. Los motores multimedia y FFmpeg WebAssembly se cargan bajo demanda.

Verificación con el proveedor real en 0.2.0: canal de TV reproduciendo y catchup con 52 programas y reproducción comprobada. Las pruebas automatizadas también reproducen un proveedor que rechaza el User-Agent de Chrome y una API de catchup con redirecciones. El diálogo nativo de permisos se solicita desde el clic, antes de operaciones asíncronas; su orden se comprueba con una prueba específica.

Verificación real adicional en 0.3.0: Liga de Campeones HD y un programa reciente de MotoGP Catch up reproducidos con audio; recuperación del archivo de MotoGP desde una posición anterior mediante el adaptador. No certifica todos sus programas. La variante Liga de Campeones HD 1080 sigue fallando en el equipo de prueba: H.264 entrelazado con puntos de recuperación que el decodificador rechaza. Se investigó la limpieza de SEI; el resultado no fue válido en MediaSource y no se incluye como solución. Utiliza otra variante disponible mientras este caso siga pendiente.

Verificación real 0.3.1: se reprodujo en Antena 3 HD 1080 la pantalla negra de Automático, con reloj cero y datos ya almacenados. Tras corregir el arranque, dos comprobaciones de Automático reprodujeron imagen y sonido durante más de 13 segundos, con más de 300 fotogramas y audio decodificados. En este equipo MPEG-TS manual mostraba imagen pero rechazaba el audio EAC3; la adaptación recupera el sonido. La variante Liga de Campeones HD 1080 continúa pendiente.

Verificación real 0.3.2: Antena 3 HD 1080 adaptado con resolución de presentación 1920 × 1080, proporción 16:9, imagen y sonido. El error estaba en el cálculo de altura de Mediabunny 1.65.1; la corrección se aplica al construir la extensión, sin modificar la instalación de la dependencia. Se incluye el archivo modificado completo y su parche reproducible en `licenses`.

## Cuando una variante SD funciona y otra HD falla

Las variantes de un canal pueden utilizar distinta codificación de vídeo y audio. La resolución del nombre no basta para decidir su compatibilidad. Prueba específica con la lista utilizada durante el diagnóstico de La Liga TV:

| Fuente                       | Codificación observada              | Resultado en el equipo probado                                                                            |
| ---------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| M. La Liga TV SD             | H.264 progresivo 1024 × 576 y AAC   | Imagen y sonido con MPEG-TS                                                                               |
| M. La Liga TV HD             | H.264 progresivo 1280 × 720 y AC3   | Imagen y sonido en Automático, adaptando el audio                                                         |
| M. La Liga TV HD 1080, B/C/D | H.264 entrelazado 1920 × 1080 y AC3 | La fuente normal falla tanto con MPEG-TS como con el adaptador; B/C/D comparten la codificación observada |
| M. La Liga TV HD 1080 (OR)   | H.264 progresivo 1920 × 1080 y AAC  | Verificado en directo, imagen y sonido en Automático/MPEG-TS, sin adaptar el vídeo                        |

Para este canal, selecciona **M. La Liga TV HD 1080 (OR)** y **Automático**. La comprobación real reprodujo 15 segundos y más de 750 fotogramas a 1920 × 1080. La extensión 0.3.2 ya admite esta fuente; no requiere otro motor ni otra actualización. Las fuentes y sus codificaciones pueden cambiar en el proveedor.

La adaptación por fragmentos copia el vídeo y convierte el audio cuando hace falta. No convierte un vídeo entrelazado rechazado por Chrome en vídeo progresivo. El fallo concreto de la emisión 1080 normal sigue pendiente, aunque exista una emisión Full HD alternativa compatible.
