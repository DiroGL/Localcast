# Chromecast y Fire TV

## Uso

1. Inicia una emisión.
2. En **Tu emisión**, despliega **Chromecast**, pulsa **Buscar aparatos** y elige el aparato. Si no aparece, escribe su dirección IP (la muestra la app Google Home en la información del dispositivo).
3. Elige la calidad y pulsa **Enviar al televisor**.
4. **Detener envío** cierra el reproductor del televisor. Detener la emisión o salir de Localcast también lo cierra.

La dirección, el nombre y la calidad elegidos se recuerdan en el navegador del panel. No hay direcciones fijas en el código. Si el router cambia la IP del Chromecast, vuelve a buscarlo; conviene reservarla en el router.

## Búsqueda

Al desplegar el panel se buscan televisores automáticamente: anuncios mDNS (`_googlecast` y `_amzn-wplay`) y, para routers que no pasan multicast entre cable y wifi, un sondeo de los puertos 8009 y 5555 en la subred `/24` de cada red privada. El aparato recordado se reconoce por su nombre, así que se sigue aunque cambie de IP al moverlo. El televisor debe estar encendido y en la misma red.

## Fire TV

1. En el Fire TV: **Ajustes → Mi Fire TV → Acerca de**, pulsa 7 veces sobre el nombre para activar las opciones para desarrolladores, y en **Opciones para desarrolladores** activa **Depuración ADB**.
2. Instala **VLC** en el Fire TV (recomendado). Sin VLC se abre la página del visor en el navegador Silk, que puede pedir pulsar OK.
3. La primera vez el televisor pregunta si permite la depuración desde este ordenador: marca «permitir siempre», acepta y, si el panel mostró E806, vuelve a enviar.

Límites: ADB no informa de la reproducción, así que «Reproduciendo» significa que la app se abrió, y cerrarla en el televisor no se detecta. La depuración ADB permite controlar el aparato desde la red local; desactívala si no la usas. La clave de este ordenador se guarda en `data/adb-key.pem`. Los modelos con Vega OS no admiten este método. **No se ha probado en un Fire TV real**, solo con un aparato simulado.

## Comportamiento

- Se puede enviar a varios televisores a la vez; cada uno se añade y se detiene por separado.
- Si un Chromecast se para varias veces en un minuto, o lleva 15 s cargando, se le envía solo la calidad inmediatamente inferior (sin tocar la emisión). No vuelve a subir hasta que envíes de nuevo.
- Un televisor que no responde no recibe nada y se avisa (E803/E805). Un Fire TV en reposo tampoco, y no se le enciende (E807). Un Chromecast no informa de si la pantalla está apagada: si sigue alimentado, recibe la emisión.
- Al cambiar de contenido, reintentar o recuperar la señal (nueva `generation`), o al cambiar la pista de audio, se vuelve a cargar solo.
- Si otra app usa el televisor o se detiene desde el móvil, Localcast termina el envío y no cierra la app ajena. No vuelve a enviar hasta que lo pidas.
- Si se pierde la conexión se muestra E803; hay que pulsar de nuevo **Enviar al televisor**.
- Una carga rechazada se reintenta una vez. Después se muestra E804.
- El Chromecast no cuenta como espectador en el panel.

## Cómo funciona

- Control: protocolo Cast (TLS, puerto 8009 del aparato) con el reproductor estándar de Google (`CC1AD845`). Búsqueda: una consulta mDNS `_googlecast._tcp.local` por cada interfaz LAN privada. Implementado con `node:tls` y `node:dgram`, sin dependencias nuevas.
- Vídeo: el Chromecast lo descarga del mismo puerto 3001 de los espectadores, en `/live/<generation>/cast.m3u8`: una sola variante (la mayor que no supere la calidad elegida; si todas la superan, la menor) y una sola pista de audio. Las demás rutas de vídeo son las normales.
- Firewall: no cambia. Se usa la regla temporal que Localcast ya abre para el puerto 3001. El Chromecast debe estar en la subred de una de las interfaces de la emisión.

## Seguridad

- El reproductor de Google exige CORS. Localcast lo añade (y relaja `Cross-Origin-Resource-Policy`) **solo** en `/live/`, **solo** para la IP del Chromecast elegido y **solo** mientras dura el envío. La administración, `/view-api/` y la página `/ver` conservan la política estricta.
- `cast.m3u8` solo responde al Chromecast elegido.
- Solo se admite una IPv4 dentro de la subred de una interfaz que esté emitiendo.
- Las rutas `/api/cast/*` requieren la misma autorización que el resto del panel.
- Los Chromecast usan certificados propios no verificables, así que la conexión de control cifra pero **no autentica** al aparato. Por ella solo viajan la dirección local de la emisión y el título del contenido.

## Límites

- En un Chromecast antiguo (versión 1.56), la lista completa de una emisión 1080p se quedó cargando y la reducida a 720p se reprodujo. Se usa 720p por defecto. 1080p queda disponible para aparatos más nuevos, sin probar.
- La calidad del televisor es fija: no hay adaptación automática.
- **1440p (2K) y 2160p (4K)** aparecen desde diciembre de 2026 para televisores 4K (Fire TV 4K, Chromecast con Google TV). Solo llegan si la **Resolución máxima** de Ajustes es igual o mayor y la fuente tiene esa resolución: nunca se amplía. Por encima de 1080p la emisión va a 30 imágenes por segundo como máximo y 14 Mbit/s (2160p) u 8 Mbit/s (1440p), porque el Fire TV decodifica H.264 4K a 30 fps y hasta 20 Mbit/s. Sin probar en un aparato real.
- No se envían subtítulos. Los subtítulos de imagen incrustados en el vídeo sí se ven.
- Quitar el sonido en los controles de la emisión no se aplica al Chromecast: usa la pista predeterminada.
- La búsqueda puede no encontrar nada con VPN, Wi-Fi de invitados o aislamiento de clientes; escribe la IP.

## Pruebas

`tests/cast-*.test.ts` usan un receptor simulado con el formato real de mensajes (sin TLS). `tests/browser/cast.spec.ts` comprueba el panel y la protección de las rutas. Ninguna contacta con un Chromecast real.
