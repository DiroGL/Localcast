# Localcast

Para generar un único ejecutable que puedas compartir, abre **Crear-EXE.cmd**. El resultado es **release/Localcast.exe**: extrae sus componentes, abre el navegador y conserva los datos entre versiones. Consulta [cómo generar y actualizar el ejecutable](docs/EMPAQUETADO.md).

Al iniciarse, la copia instalada comprueba si hay una Release más nueva en GitHub y, si la hay, lo avisa en el panel y la descarga cuando tú lo pidas. Consulta [Actualizaciones desde GitHub](docs/ACTUALIZACIONES.md).

Al ejecutarlo se crea una copia instalada para tu usuario, con accesos **Localcast** y **Desinstalar Localcast** en el menú Inicio y una entrada en **Aplicaciones instaladas** de Windows. El desinstalador pide confirmación antes de borrar listas y ajustes, limpia únicamente los archivos y reglas propios e intenta retirar los datos de Localcast del navegador predeterminado.

Emisor de vídeo para Windows, para tu LAN y redes VPN como Hamachi. Admite perfiles Público, Privado y Dominio. Lee tu M3U y permite elegir qué ven todos los dispositivos, con calidad automática o manual. Puedes **Ver yo** en un reproductor privado o **Emitir** para los espectadores. La emisión por sí sola no muestra vídeo ni reproduce sonido en el ordenador servidor.

## Novedades de esta rama (`feature/firetv-deteccion`)

**Televisores**

- Detección en la red de Chromecast y Fire TV, también cuando cambian de dirección.
- La misma emisión puede verse en varios televisores a la vez; cada uno se añade y se detiene por separado, y al pulsar **Emitir** se envía a los que usaste.
- El Chromecast deja de pararse en títulos con subtítulos: sus listas van sin la marca de fecha que lo detenía, y la emisión guarda 60 segundos de margen en lugar de 12.
- Si un Chromecast se sigue parando, se le baja la calidad solo, sin tocar la emisión de los demás.
- Un televisor que no responde se avisa y no recibe nada; un Fire TV en reposo no se enciende.

**Catálogo**

- TV, películas, series y temporadas se abren sin esperas.
- Ficha de películas y series con sinopsis, reparto, carátula e imágenes del proveedor.
- La tarjeta de una serie muestra la misma carátula que su ficha y se abre pulsando en cualquier punto de ella.
- Las carátulas cargan antes y cada tarjeta y ficha muestra una sola imagen, la definitiva, sin cambiar una por otra.

**Reproducción y panel**

- Los subtítulos siguen el reloj del vídeo, se muestran completos y aparecen directamente en su sitio, en blanco con sombra y sin caja negra.
- Los directos arrancan antes, y un título que termina ya no se confunde con un corte.
- La barra del reproductor muestra **Búfer N s**: lo que ya hay cargado por delante.
- Un panel abierto avisa si Localcast se ha cerrado y se recupera al reiniciarlo.
- **Margen de reproducción** en Ajustes (Automático, Corto, Normal, Largo o Máximo): colchón de seguridad contra una conexión mala. En Automático cada dispositivo empieza como antes y sube de nivel solo si se corta; con muchos dispositivos no pasa del nivel Normal. **Máximo** carga hasta 60 s en películas y series y solo se elige a mano. Sigue sin haber precarga prolongada y nada se llena durante una pausa. Consulta [el margen de reproducción y sus mediciones](docs/BUFFER.md).

## Primer uso

1. Necesitas Node.js 22.13 o posterior; se recomienda una versión LTS. Puedes importar tu M3U desde cualquier carpeta en **Ajustes → Seleccionar archivo M3U**, o pegar su enlace en **Enlace de la lista M3U → Descargar e importar**. Las listas que ya estén en la carpeta del proyecto también siguen disponibles.
2. Ejecuta `Preparar.cmd` una vez si las dependencias y la compilación no están preparadas. Guarda todo en este proyecto y no modifica el firewall.
3. Abre `Iniciar.cmd` con permisos normales. La aplicación se abre sin pedir administrador; el aviso de Windows aparece al pulsar **Emitir** por primera vez en la sesión.
4. En Ajustes, elige **Todas mis redes · LAN + Hamachi/VPN** para emitir por varias interfaces a la vez, o selecciona solo una. Activa Hamachi antes de iniciar la emisión. Empieza con 720p y codificador Automático.
5. Explora **TV**, **Series** o **Películas**. En Series, abre la serie, la temporada y después el episodio. El botón de reproducción es **Ver yo**, que abre el reproductor solo en este ordenador. El icono de antena es **Emitir**, que comparte el contenido con tu red.
6. Cuando la emisión esté lista, copia el enlace de la red correspondiente. Para un espectador de Hamachi utiliza el enlace con la IP de Hamachi, no la IP de Ethernet.
7. Usa **Detener emisión** para cerrar el acceso o el botón de encendido de la esquina superior para salir por completo.

Al cerrar la última pestaña del panel, Localcast espera **12 segundos** y se apaga por completo: detiene la reproducción y la emisión, cierra las conexiones y retira su regla temporal. Recargar o volver a abrir el panel durante ese margen cancela el apagado. Minimizar, cambiar de pestaña o cerrar un espectador no apaga el servidor. Puedes mantener varios paneles abiertos; solo cuenta el cierre del último. Tras el apagado, abre `Iniciar.cmd` para volver a usarlo. Si cancelas el permiso de emisión, puedes volver a pulsar **Emitir** sin reiniciar.

La selección de M3U guarda una copia en `data/playlists/`, sin modificar el archivo original. Admite listas de hasta 512 MB y valida que tengan entradas HTTP/HTTPS antes de sustituir el catálogo. Una carga inválida o interrumpida conserva la biblioteca anterior. Importar no abre fuentes ni descarga vídeos. Catálogo, favoritos y ajustes se conservan entre aperturas; posiciones y vistos siguen guardándose en el navegador habitual.

La opción **Descargar e importar** acepta enlaces HTTP/HTTPS de hasta 65.536 caracteres, aunque no terminen en `.m3u`, y sigue hasta cinco redirecciones. Descarga únicamente la lista en el ordenador servidor, guarda una copia local y la importa automáticamente con el mismo límite de 512 MB. El enlace queda guardado junto a esa lista, también al cerrar la aplicación. **Actualizar catálogo** vuelve a descargarlo y reemplaza el mismo archivo después de validarlo, sin crear otra lista. Si falla la descarga o la validación, se conservan el archivo y el catálogo anteriores. Para listas importadas desde un archivo local, el botón vuelve a leer ese archivo. Las listas descargadas antes de incorporar el guardado de enlaces necesitan volver a importarse desde su enlace una vez.

No necesitas cambiar el perfil de Windows a Privado. La regla de emisión funciona en todos los perfiles, sin alterar el perfil de ninguna interfaz.

Si la lista activa tiene un enlace guardado, Localcast la descarga y actualiza **al arrancar la aplicación**. Si la conexión se interrumpe o el servidor devuelve un fallo temporal, reintenta una vez. Abrir otra pestaña o recargar el navegador no inicia otra descarga. Si falla, puedes seguir usando el catálogo guardado y reintentar con **Actualizar catálogo**. Las demás listas guardadas no se descargan al iniciar.

## Permisos y red

El panel está disponible en `127.0.0.1:3000`; si otro programa ya ocupa ese puerto, Localcast utiliza el `3050` y abre el navegador ahí. Al emitir también abre ese mismo puerto **TCP** de gestión en las interfaces LAN privadas seleccionadas, limitado a su subred y excluyendo interfaces identificadas como Hamachi/VPN. Puedes desactivarlo en **Ajustes → Gestión desde la red local** y pulsar **Guardar** antes de emitir. El acceso de espectadores utiliza el **TCP 3001** en cada IPv4 seleccionada. Ambos accesos de red se cierran al detener la emisión. Basta el aviso de permisos de Windows; no hay una confirmación adicional dentro de la aplicación. El puerto del panel (3000 o 3050) sirve para administrar; para ver se utiliza `/ver` en el puerto 3001.

Node.js, FFmpeg y el navegador funcionan con permisos normales. Al pulsar **Emitir** o **Emitir prueba**, se solicita UAC si el auxiliar aún no está conectado. El auxiliar PowerShell elevado gestiona su propia regla temporal para el puerto 3001, con perfil **Any**, limitada a las direcciones, interfaces y subredes seleccionadas y al ejecutable de Node.js. La regla se retira al finalizar. El auxiliar permanece disponible hasta cerrar la aplicación para no repetir UAC entre emisiones, con el puerto cerrado cuando no se emite. No se instala como servicio permanente, no se guardan contraseñas de Windows y no se abren puertos en el router.

Si rechazas UAC, el catálogo y **Ver yo** siguen funcionando; **Emitir** permite volver a solicitar permiso. Si detienes la preparación mientras aparece el aviso, aceptarlo después no inicia ninguna emisión. Las reglas de otras aplicaciones se conservan. Además del firewall, cada servidor comprueba la dirección del espectador y solo admite conexiones de la subred de su interfaz. Así una autorización general preexistente de Node.js no amplía el contenido a otras redes.

El auxiliar retira su regla al detener, terminar el contenido, salir o detectar que el servidor murió. También limpia el antiguo bloqueo de perfiles públicos si existe de una versión anterior. Si desaparece el auxiliar, el servidor cierra el acceso y detiene la señal. Un cierre forzado del auxiliar o un apagón puede dejar reglas pendientes: el siguiente arranque autorizado las comprueba y retira.

## Chromecast y Fire TV

En **Tu emisión**, despliega **Chromecast / Fire TV**: los aparatos se buscan solos al abrirlo. Elige uno (o escribe su IP) y pulsa **Enviar al televisor** mientras emites. El envío sigue los cambios de contenido y de audio, y termina al detener la emisión. No necesita reglas de firewall adicionales.

- **Chromecast:** no hay que configurar nada.
- **Fire TV:** activa la **Depuración ADB** en las opciones para desarrolladores, acepta el aviso del televisor la primera vez e instala **VLC** (sin él se usa el navegador Silk).

Un Chromecast no informa de si la pantalla está apagada: si sigue alimentado, recibe la emisión. Consulta [uso, seguridad y límites](docs/CHROMECAST.md) y [los códigos de aviso](docs/ERRORES.md).

## Televisores Samsung

`tv/tizen/` contiene una app para instalar en tu televisor que abre el visor al empezar la emisión. Incluye un catálogo de TV y películas del proveedor con reproductor propio (la versión 1.6.0 aún sin probar en un aparato); en un modelo de 2015 se ha confirmado que el vídeo se ve: consulta [instalación y estado](docs/SAMSUNG.md).

## Hamachi

Conecta el servidor y los espectadores a la misma red de Hamachi y comprueba que estén en línea. Con **Todas mis redes** la misma emisión se ofrece a la vez por la LAN y por la interfaz de Hamachi. El panel muestra ambos enlaces y un botón para copiar cada uno. No necesitas redirigir puertos del router para acceder por el túnel de Hamachi.

En este ordenador se detectaron Ethernet `192.168.1.140` y Hamachi `25.27.183.33`. Mientras estén asignadas esas direcciones, los enlaces serán `http://192.168.1.140:3001/ver` y `http://25.27.183.33:3001/ver`. Utiliza siempre los enlaces actuales del panel si cambia alguna IP.

FFmpeg se ejecuta dentro de un trabajo de Windows supervisado por un pequeño ejecutable local de `windows/media/`, también sin elevación. Si se termina el servidor por la fuerza, el supervisor cierra el trabajo y Windows termina FFmpeg para que no siga recibiendo la fuente. Se compila en `tools/media-host/` con las herramientas .NET incluidas en Windows.

## Calidad y contenido

- Una única ingesta lógica se comparte entre todos los espectadores; las fuentes HLS pueden realizar varias peticiones a sus fragmentos.
- Las variantes se generan una vez para todos. Se utiliza H.264/AAC y una lista HLS adaptativa.
- Automático prueba si un codificador de GPU funciona antes de usarlo; si no, utiliza CPU. Que FFmpeg incluya un codificador no significa que tu GPU lo admita.
- La resolución máxima inicial de **Emitir** es 720p. Puedes elegir hasta 1080p; no se amplía una fuente de menor resolución. **Ver yo** utiliza la calidad original de la fuente, sin ese límite, y conserva el vídeo sin recodificarlo. Si el navegador rechaza el formato, cambia automáticamente a H.264 conservando resolución y cadencia; el reproductor indica la conversión. Los cortes de red no activan ese cambio. Los subtítulos de imagen también requieren procesar el vídeo, manteniendo su resolución.
- Cada espectador dispone de calidad automática y manual cuando utiliza hls.js. En reproducción HLS nativa la adaptación depende del navegador.
- El modo actual genera las variantes mediante recodificación. Puede perder algo de detalle respecto al original; no promete retransmisión sin pérdidas.
- Películas y episodios se emiten como un directo compartido. Quien entra después se incorpora al punto actual. Los espectadores no tienen pausa ni barra de tiempo; el administrador controla la posición y puede pausar películas o episodios. No hay grabación permanente ni reproducción desde el principio por espectador.
- En el reproductor local y en el panel de emisión puedes seleccionar el audio y los subtítulos disponibles. Las películas y episodios con duración conocida también permiten saltos de ±30 segundos o elegir una posición. Los controles de emisión cambian el contenido para todos. Consulta [los controles y sus límites](docs/REPRODUCCION.md).
- El contenido termina sin repetirse automáticamente. Los cambios producen una nueva emisión que el reproductor carga sin recargar toda la página.
- FFmpeg hace reintentos breves de conexión. Si deja de llegar vídeo o se supera el tiempo de preparación, se detiene la emisión y se cierra el acceso.
- El búfer HLS se elimina y tiene controles de antigüedad y tamaño. No es una videoteca grabada.
- Tanto Ver yo como Emitir reciben las películas a velocidad de reproducción, sin precarga de minutos. Pausar detiene también la recepción; se mantienen adelantar, retroceder, posición y pistas. Solo queda el margen técnico corto de HLS. Los directos no se pueden pausar.
- El navegador del espectador puede pedir una pulsación para reproducir con sonido.

## Organización y desarrollo

El **Asistente**, debajo de **Tu emisión**, busca títulos, resume el catálogo y consulta series y favoritos sin configuración. Prueba «Analiza mi catálogo» o «Recomiéndame películas de acción». Para preguntas generales, activa la IA de Chrome o elige un proveedor conectado. Su engranaje permite activar la IA local de Chrome si es compatible o conectar una clave propia de Gemini. La guía se guarda localmente y se actualiza en segundo plano cuando supera una hora o al pulsar Actualizar; abrir la guía solo lee la copia local. Las valoraciones se consultan solo al pedirlas; las búsquedas de notas en Google también requieren una petición explícita y Gemini conectado. Consulta [configuración, ejemplos y límites](docs/ASISTENTE.md).

Para continuar el trabajo con otro agente, empieza por [el contexto resumido del proyecto](docs/CONTEXTO_AGENTE.md). Todos los documentos están ordenados por tema en [el índice de la documentación](docs/README.md).

Consulta [la biblioteca y su búsqueda global](docs/BIBLIOTECA.md), [la estructura](docs/ESTRUCTURA.md), [el plan](PLAN_IMPLEMENTACION.md) y [la validación](docs/VALIDACION.md).

La pestaña **Catch up** permite elegir un canal en diferido, consultar sus programas por fecha y usar **Emitir / Ver yo**. Si falta la guía, puedes seleccionar fecha, hora y duración manualmente. Requiere que el proveedor anuncie archivo en su API compatible con Xtream. Consulta [la documentación de la API y Catch up](docs/PROVEEDOR_API.md).

Para el consumo de Internet, las imágenes y OneDrive, consulta [rendimiento y tráfico](docs/RENDIMIENTO.md).

Para televisores LG, navegadores antiguos y permisos de red del móvil, consulta [compatibilidad del visor](docs/COMPATIBILIDAD.md).

```powershell
npm ci
npm run setup:media
npm run build
npm run import
npm run check
npm test
```

`npm start` y `Iniciar.cmd` arrancan el servidor normal; el propio servidor solicita el auxiliar al pulsar **Emitir**. Las dependencias y herramientas no se instalan globalmente. La base de datos, el M3U, los fragmentos, los ajustes y los registros quedan excluidos de Git.

La carta de ajuste de Ajustes permite probar imagen y sonido sin abrir fuentes de la lista. En uso normal también necesita permiso del auxiliar porque se comparte en la LAN.

Para pruebas de desarrollo existe `LOCALCAST_TEST=1`: el acceso de espectadores queda forzado a loopback y el firewall nunca se modifica. No sirve para compartir con otros dispositivos. El lanzador de uso normal elimina esa variable.

En pruebas, el apagado al cerrar el panel está desactivado por defecto para permitir varias pruebas consecutivas; `LOCALCAST_AUTO_EXIT=1` lo activa. En desarrollo puede desactivarse con `LOCALCAST_AUTO_EXIT=0`. No se utilizan temporizadores de actividad del navegador: se supervisan las conexiones del panel. El servidor espera a que se conecte el primer panel antes de vigilar su cierre.

`LOCALCAST_STORAGE_DIR` permite separar `data/` y `runtime/` de los archivos de la aplicación. El EXE utiliza `%LOCALAPPDATA%\Localcast`; el proyecto conserva sus ubicaciones actuales por defecto. Los datos de desarrollo no se trasladan automáticamente al perfil del ejecutable. Consulta [el empaquetado](docs/EMPAQUETADO.md).

## Resolución de problemas

- **Permiso pendiente o cancelado:** pulsa **Emitir** y acepta el aviso de Windows. No necesitas reiniciar.
- **Hamachi no aparece:** actívalo antes de emitir y recarga el panel. En Ajustes selecciona Todas mis redes o la interfaz Hamachi.
- **Puerto 3001 cerrado:** es normal cuando no hay emisión. Selecciona contenido o usa Emitir prueba y espera a que el panel muestre los enlaces.
- **Perfil Público:** está admitido. No se necesita cambiar el perfil de la red.
- **No se abre el panel:** comprueba `runtime/logs/server-error.log` y que el puerto 3000 o el 3050 esté libre. Si otro programa ocupa el 3000, el panel se abre en el 3050; si ocupan los dos, Localcast lo indica.
- **No se puede emitir:** comprueba que las herramientas aparezcan disponibles, que la fuente funcione y que la configuración del proveedor permita recibirla.
- **Codificación por debajo de 1× o cortes:** reduce la resolución máxima o utiliza Automático. La CPU/GPU debe producir vídeo a velocidad de reproducción.
- **Otros dispositivos no conectan:** comprueba que usen el enlace correcto de LAN o Hamachi, que Hamachi esté en línea y que no sea una Wi-Fi de invitados con aislamiento entre clientes. Una regla explícita de bloqueo de Windows o del antivirus puede impedir la conexión incluso con una autorización de Localcast.
- **La aplicación se movió o cambió la IP:** cierra la sesión, abre de nuevo y guarda la interfaz correcta en Ajustes. Se recomienda reservar la IP en el router.

El software es gratuito. Los costes del proveedor de contenido, electricidad o conexión son independientes. No se utiliza alojamiento externo.

## API-servidor opcional para listas HTTPS

En **Ajustes**, selecciona una lista guardada o pega el enlace M3U completo. En **API-servidor** escribe la URL HTTPS completa de un servicio de configuración de confianza. Pulsa **Consultar portales** y marca los destinos que autorices a recibir la ruta y los parámetros de tu lista, incluidas sus credenciales. Para una lista nueva pulsa **Descargar e importar**. Para una lista guardada pulsa **Actualizar catálogo**. Para desactivarlo, vacía el campo y actualiza la lista.

Localcast hace un GET a la URL indicada sin añadir los datos de la lista. Ejemplo de respuesta simulada:

```json
{
  "status": "success",
  "urls": {
    "portal": "https://principal.example:2053",
    "portal2": "https://reserva.example:2053"
  }
}
```

Se admiten hasta cinco orígenes HTTPS (portal, portal2, portal3, portal4 y portal5), sin rutas ni parámetros, en la raíz o en urls como objeto o texto JSON. No se incluyen licencias ni adaptadores específicos de terceros. La URL de configuración y las preferencias se guardan localmente con el enlace.

Al iniciar o actualizar, Localcast consulta de nuevo la API. Si falla, puede reutilizar la última configuración válida durante siete días. Solo prueba los destinos aprobados en el orden recibido y deja el origen original como respaldo si aún no lo ha probado. Cambia de destino ante fallos de conexión y errores HTTP temporales. Un 401 o 403 detiene los intentos. En este modo se bloquean las redirecciones entre orígenes. Si cambia un dominio, vuelve a consultar y aprobar los portales.

Este ajuste afecta a la descarga del catálogo. La reproducción utiliza los enlaces incluidos en la M3U descargada.
