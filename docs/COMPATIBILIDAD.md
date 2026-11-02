# Compatibilidad del visor

El enlace de espectadores `/ver` mantiene la interfaz original en ordenador, móvil y tablet. El servidor reconoce el navegador de una televisión por su User-Agent y entrega únicamente en ese caso el visor simplificado: HTML con contenido inicial y un controlador JavaScript clásico compilado para ES5. Ese visor no necesita módulos JavaScript ni React para dibujar la página. El panel del administrador mantiene su interfaz habitual. La respuesta varía por User-Agent y no se guarda en caché.

En las LG antiguas, como la UH635V con webOS 3 y Chromium 38, se utiliza hls.js mediante MediaSource cuando está disponible, con un paquete ES5 que incluye las funciones de JavaScript que faltan en esos navegadores. Recibe la misma escalera adaptativa que el ordenador, hasta el máximo configurado de 1080p. Si MediaSource no está disponible o falla se intenta el reproductor nativo con la salida alternativa descrita abajo. No se cambian las pistas nativas que ya estén seleccionadas, para evitar reinicializar el decodificador en cada actualización de estado. Todo se sirve desde este ordenador, sin CDN. Si falla la reproducción aparece un código `LC-…` y un botón para volver a intentarlo. Los navegadores sin EventSource consultan el estado mediante HTTP.

La alternativa nativa recibe una lista HLS sencilla con vídeo H.264 y el audio AAC seleccionado juntos en los mismos segmentos MPEG-TS. Evita las pistas alternativas `EXT-X-MEDIA`, no admitidas por el reproductor nativo de webOS 3.5 y anteriores. Utiliza la variante disponible más alta hasta 720p. Un proceso FFmpeg copia los paquetes ya codificados desde el servidor por loopback; no vuelve a contactar con la fuente ni recodifica el vídeo. La salida se comparte entre televisores con el mismo audio y se elimina tras dejar de usarse o al detener la emisión. Sus archivos físicos terminan en `.tmp` para excluirlos de OneDrive.

Se conservan los controles de volumen, sincronización y pantalla completa. MediaSource permite calidad adaptativa y pistas como en el ordenador. En la alternativa nativa la calidad queda fijada a la variante compatible; cambiar el audio desde gestión vuelve a conectar esa salida sin reiniciar la emisión principal. Los subtítulos de texto independientes no se incluyen en esa alternativa; los que ya estén incrustados en la imagen sí se ven. No se puede asegurar la decodificación en un modelo físico sin probarlo.

## Fluidez y pantalla completa en LG antigua

El visor de TV utiliza un Web Worker para convertir los segmentos MPEG-TS en los fragmentos que recibe MediaSource. El worker antiguo se compila para ES5 e incluye sus propias funciones de compatibilidad: las añadidas en la página no se comparten con otro hilo. Esto descarga el hilo que atiende la interfaz y evita concentrar en él el trabajo de cada segmento. Si el navegador no permite workers, hls.js conserva su alternativa de procesamiento dentro de la página. El servidor y el reproductor React de ordenador no cambian con esta selección.

En la LG antigua, el botón de pantalla completa amplía el reproductor hasta ocupar la ventana del navegador mediante CSS. Mantiene el mismo elemento de vídeo, la misma fuente MediaSource y la reproducción actual; no utiliza la transición nativa de pantalla completa que producía imagen negra en ese modelo. Se sale con el mismo botón, Escape o Atrás del mando. Las barras propias del navegador dependen del modo de visualización de la televisión. Los modelos recientes conservan la API de pantalla completa.

`npm run build:viewer` actualiza solo el HTML, CSS y JavaScript de televisión y su worker con nombre basado en su contenido. No reinicia el servidor ni recompila los archivos del reproductor React. La compilación completa también ejecuta esa misma preparación.

LG documenta que sus televisores utilizan distintas versiones de Chromium y WebKit según el año, incluidas versiones que no entienden los módulos de una aplicación web moderna. También documenta limitaciones de etiquetas HLS y pistas alternativas en modelos antiguos:

- [Motores web de LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine).
- [Protocolos y restricciones HLS de LG](https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm).

## Pantalla vacía frente a conexión bloqueada

Una televisión que recibe el título de Localcast pero no dibuja la página puede estar fallando al ejecutar el JavaScript de la interfaz. El HTML inicial y el controlador clásico evitan esa dependencia y permiten mostrar información de estado incluso si la reproducción no está disponible.

En cambio, un navegador que muestra `ERR_TOO_MANY_RETRIES` antes de recibir HTML tiene un problema de conexión o permisos. Que `nc` conecte al mismo puerto desde una terminal del móvil no demuestra que el navegador tenga el mismo permiso de red.

En Android 17, el acceso a la red local se controla por aplicación mediante el grupo de permisos **Dispositivos cercanos**. Revisar ese permiso para Chrome puede resolver un fallo del navegador aunque otra aplicación del mismo teléfono acceda a la LAN. Es un ajuste del teléfono; no se puede conceder desde el servidor Windows. Consulta la [documentación de Android](https://developer.android.com/privacy-and-security/local-network-permission).

## Verificación

Se comprueban la sintaxis ES5 del controlador, la visualización del HTML sin JavaScript, una pantalla de móvil mediante emulación de navegador y la alternativa HTTP cuando falta EventSource. FFprobe verifica que los segmentos de la alternativa nativa contienen H.264 y AAC juntos; otra prueba reproduce vídeo sin algunas API de JavaScript ausentes en Chromium 38. La prueba del worker también elimina funciones dentro de su propio contexto y comprueba que se recuperan. Al ampliar la imagen se verifican dimensiones, movimiento, píxeles distintos del negro, continuidad de la fuente y salida con botón, Escape y Atrás. Estas comprobaciones no sustituyen la prueba en la televisión LG física.

La detección por navegador activa automáticamente el perfil antiguo en LG con Chromium anterior a 53. Para forzarlo, abre `/ver?tv=2`. El parámetro `/ver?tv=1` identifica un televisor, pero permite mantener el reproductor moderno si su navegador es reciente. `/ver?tv=0` fuerza la interfaz original. Ninguno abre otro puerto ni cambia la fuente de la emisión.

El perfil antiguo vuelve a numerar sus segmentos al arrancar. Su reproductor se sincroniza con el borde en directo de esa salida, en lugar de confundir sus tiempos con la posición absoluta de una película ya empezada. Las correcciones automáticas esperan a que termine un salto y haya datos suficientes; no persiguen cada actualización de la lista. La prueba de incorporación tardía exige varios segundos de fotogramas decodificados y comprueba que no se abre otra vez la fuente.
