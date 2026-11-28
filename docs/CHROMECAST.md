# Chromecast

## Uso

1. Inicia una emisión.
2. En **Tu emisión**, despliega **Chromecast**, pulsa **Buscar aparatos** y elige el aparato. Si no aparece, escribe su dirección IP (la muestra la app Google Home en la información del dispositivo).
3. Elige la calidad y pulsa **Enviar al televisor**.
4. **Detener envío** cierra el reproductor del televisor. Detener la emisión o salir de Localcast también lo cierra.

La dirección, el nombre y la calidad elegidos se recuerdan en el navegador del panel. No hay direcciones fijas en el código. Si el router cambia la IP del Chromecast, vuelve a buscarlo; conviene reservarla en el router.

## Comportamiento

- Un solo Chromecast a la vez. Enviar a otro sustituye el envío anterior.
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
- No se envían subtítulos. Los subtítulos de imagen incrustados en el vídeo sí se ven.
- Quitar el sonido en los controles de la emisión no se aplica al Chromecast: usa la pista predeterminada.
- La búsqueda puede no encontrar nada con VPN, Wi-Fi de invitados o aislamiento de clientes; escribe la IP.

## Pruebas

`tests/cast-*.test.ts` usan un receptor simulado con el formato real de mensajes (sin TLS). `tests/browser/cast.spec.ts` comprueba el panel y la protección de las rutas. Ninguna contacta con un Chromecast real.
