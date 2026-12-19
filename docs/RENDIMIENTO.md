# Rendimiento y tráfico de red

El indicador superior distingue **Emitiendo**, **Reproducción local** y **Sin reproducción**. Una emisión sigue recibiendo la fuente aunque cierres la pestaña del panel o no haya espectadores. Para terminarla usa **Detener emisión**; el reproductor privado tiene su propia parada. Pausar una película detiene también la recepción y codificación de ese modo, sin seguir preparando contenido futuro.

## Qué conexiones esperar

El [Asistente](ASISTENTE.md) no consulta valoraciones ni guía al arrancar o al buscar títulos. **Actualizar guía** consulta metadatos del proveedor; una pregunta explícita de valoración puede descargar un listado de metadatos y guardarlo durante 24 horas. Gemini envía preguntas cortas a Google solo cuando ese modo está seleccionado; Google Search se habilita únicamente para una nota externa solicitada expresamente. Chrome local puede descargar un modelo al activarlo y después realiza la inferencia en el equipo, compitiendo por CPU/GPU/RAM con la reproducción. No se incluye un modelo en el instalador ni se añade un proceso de inferencia propio permanente.

El límite de emisión sigue siendo 1080p. El ordenador prepara una escalera común de vídeo H.264 y audio AAC; cada reproductor moderno escoge su calidad según ancho de banda, tamaño y rendimiento. No se crea un codificador por espectador. La salida compatible de la LG antigua copia una variante ya preparada y el audio seleccionado dentro de segmentos conjuntos; tiene su propio margen de búfer.

Ver yo no utiliza ese límite ni la escalera de calidades: conserva el vídeo original en fragmentos MP4 y lee a velocidad normal, también en directo. No ejecuta un codificador de vídeo salvo que se integren subtítulos de imagen. El navegador reproduce la calidad Fuente sin adaptarla al tamaño de la ventana ni saltar al borde del directo si hay una espera. La lista de metadatos crece para conservar la línea temporal; los archivos de vídeo ya consumidos se eliminan, dejando unos ocho segundos detrás del punto reproducido.

- **Fuente de vídeo:** FFmpeg recibe contenido cuando hay una emisión o reproducción local activa. Ambos modos son independientes.
- **Espectadores:** el servidor envía vídeo por la LAN o VPN. Es tráfico de red, pero no necesariamente Internet.
- **Panel:** la API y sus avisos de estado utilizan la dirección de loopback del propio ordenador. No descargan vídeos al explorar el catálogo.
- **Logos y carátulas:** el navegador descarga las imágenes del archivo cuando son necesarias. Las de TMDB se piden a 342 píxeles de ancho (500 en pantallas con escala superior al 125 %; 780 solo para el fotograma horizontal de una serie sin cartel) en lugar del original; los SVG mantienen su formato original. Medido sobre una muestra de la lista real: unos 50 KB por cartel a 342 px, 92 KB a 500, 198 KB a 780 y 399 KB el original; las series se pedían antes a 780 (unos 4,8 MB por página). Solo se solicitan las tarjetas visibles o a una fila de distancia. No se descarga toda la biblioteca.
- **OneDrive:** sincroniza los archivos normales que estén dentro de su carpeta, independientemente del estado de Localcast. Puede tener trabajo pendiente aunque la aplicación esté cerrada.

Los búferes de emisión y reproducción privada se guardan como archivos `.tmp`, incluidas las listas. OneDrive excluye estos temporales de la sincronización, según las [restricciones oficiales de Microsoft](https://support.microsoft.com/en-us/onedrive/restrictions-and-limitations-in-onedrive-and-sharepoint). El servidor traduce los enlaces habituales del reproductor a esos archivos internos. Se conserva la limpieza al detener y los límites de tiempo y tamaño. No se han cambiado ajustes globales de OneDrive ni movido el proyecto.

El catálogo, los ajustes, el código y los demás archivos normales del proyecto conservan la configuración de sincronización que ya tengan en OneDrive. `.gitignore` controla Git y no excluye archivos de OneDrive.

## Fluidez del directo

La señal se anuncia al estar disponible su primera lista HLS, sin acumular cuatro segmentos. Las listas conservan seis segmentos de unos dos segundos y un margen adicional para solicitudes atrasadas. La salida compatible para TV también entrega su primera lista con un segmento. Los reproductores modernos y el visor TV mantienen como objetivo unos cuatro segundos detrás del borde, con cuatro segundos de carga por delante y dos por detrás. Son márgenes técnicos de HLS; se ha eliminado la precarga prolongada. Estas cifras son las del perfil **Corto** (el de Automático al empezar); con una conexión mala se puede elegir Normal o Largo en Ajustes: consulta [el margen de reproducción](BUFFER.md).

Para reducir la espera al arrancar o saltar en VOD/Catch up, FFmpeg prepara inicialmente un máximo temporal de tres segundos (8 con el perfil Normal y 15 con Largo) antes de seguir a velocidad normal. Se conserva `readrate_catchup=1`, de forma que una pausa no activa una ráfaga de recuperación. Los saltos dentro del búfer del navegador no reinician la fuente. El elemento de vídeo y el controlador HLS permanecen preparados en el panel y el visor moderno; una parada libera los búferes sin destruir el reproductor.

La sincronización automática tolera pequeñas diferencias y no inicia otro salto mientras se está buscando una posición o faltan datos. El botón **En directo** sigue permitiendo solicitar una resincronización. Una desconexión breve del canal de estado no desmonta inmediatamente el vídeo que ya está en el búfer. Esto no puede ocultar cortes de la fuente más largos que el margen disponible ni corregir fotogramas ausentes en el original.

Para diagnosticar un bloqueo se envía cada cinco segundos un informe pequeño al propio servidor con el modo de reproducción, tiempo, búfer, fotogramas y saltos. Se mantiene solo en memoria, con un máximo de dieciséis entradas, y el panel de diagnóstico por loopback muestra las recibidas en los últimos dos minutos. No contiene enlaces originales, no se envía a Internet y no inicia conexiones cuando no hay reproducción compartida.

### Imágenes buscadas en Internet

La búsqueda de imágenes que faltan ([BIBLIOTECA.md](BIBLIOTECA.md)) no está en el camino de la página. Medido con el servidor real y la red real:

| Qué                                                                      | Coste                                                                                  |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Leer lo ya guardado al servir una página de 60 tarjetas (`/api/library`) | 0,6 ms. Con 4 tarjetas de prueba y todo guardado, la petición completa tardó unos 6 ms |
| Buscar 2 películas en IMDb (en segundo plano, tras dibujar la página)    | 93 ms en total, en paralelo                                                            |
| Descargar e indexar la base de logos de TV (una vez por semana, 14 MB)   | 0,5 s en total; el servidor se detiene como máximo 131 ms                              |
| Buscar un canal con la base ya descargada                                | 2 ms, sin red                                                                          |
| Todo lo ya consultado, otra vez                                          | 0,6 ms, sin red                                                                        |
| 60 canales que no están en la base (7 lecturas indexadas cada uno)       | 4 ms en total (0,07 ms por canal), en segundo plano y sin red                          |
| Cartel de IMDb a 400 px frente al original                               | 33 KB frente a 115 KB                                                                  |

Las consultas no se repiten (se guardan, también las fallidas), se limitan a 3 simultáneas, esperan 250 ms tras dibujar la página para no consultar cada página que se pasa de largo, se piden en grupos de 6 y solo afectan a las tarjetas sin imagen. Si no hay nada que buscar, no se abre ni se crea la base `artwork.db`. Las iniciales de un canal sin logo se calculan al dibujar la tarjeta con su nombre, sin red ni imagen, y la tarjeta no cambia dos veces: queda vacía mientras se busca y muestra directamente el resultado.

El tamaño de imágenes se adapta siguiendo el [formato de URLs de TMDB](https://github.com/TmdbAPI/TMDB/blob/master/docs/documentation/image_basics.mdx). Otros proveedores mantienen las URLs del archivo y su tamaño depende de ellos.

## Comprobación del 30 de octubre de 2026

La primera lectura encontró una emisión activa, un espectador y FFmpeg en ejecución. Abrir el panel de TV en un navegador nuevo no añadió peticiones externas durante 14 segundos. En Películas se midieron 2.515.366 bytes de imágenes al abrir y cero bytes adicionales en los siguientes siete segundos. Tras reducir las imágenes y limitar su carga se midieron 1.046.311 bytes y de nuevo cero bytes adicionales en el segundo intervalo; después se amplió la reducción a los formatos de recorte de TMDB.

Estas medidas corresponden a las imágenes del navegador, no a todo el tráfico del ordenador ni al de FFmpeg. Son una carga inicial, no una tasa sostenida. No se observaron solicitudes externas del panel de otro tipo.

Después de que el usuario detuviera la aplicación se confirmó que el servidor había terminado, no quedaba ningún proceso multimedia del proyecto y no había errores registrados. OneDrive seguía ejecutándose. Esto permite descartar una recepción de vídeo de Localcast en ese momento, pero no atribuir automáticamente a OneDrive todo el tráfico del ordenador.

Las pruebas del navegador comprueban el catálogo realmente inactivo, la ausencia de acciones de reproducción al navegar, la carga de miniaturas cercanas, la ocultación y reaparición de controles, el volumen y el botón de directo. Las pruebas con FFmpeg comprueban que los archivos HLS son temporales y que las URLs públicas conservan su formato y tipo de contenido.

## Rendimiento por calidad y por tipo de dispositivo

Medido con el visor real, la carta de ajuste 720p y la conexión del navegador cortada y limitada con el protocolo de depuración de Chrome (una ejecución por caso, ordenador de desarrollo). El **dispositivo máximo** no tiene límites; el **mínimo** tiene 2,5 Mbit/s, 150 ms de retraso y un procesador cuatro veces más lento, como un televisor básico en una Wi‑Fi débil. Todas las tablas y su interpretación están en [BUFFER.md](BUFFER.md).

| Calidad pedida | Tráfico sostenido | Dispositivo máximo (Corto → Largo)         | Dispositivo mínimo (Corto → Largo)                  |
| -------------- | ----------------- | ------------------------------------------ | --------------------------------------------------- |
| 360p           | 2,5 MB cada 20 s  | corte de 5 s: parada de 3,5 s → sin parada | parada de 2,5 s → sin parada                        |
| 480p           | 4,1 MB cada 20 s  | parada de 5,9 s → sin parada               | parada de 1,9 s → sin parada                        |
| 720p           | 8,4 MB cada 20 s  | parada de 5,1 s → sin parada               | reproduce 480p (4,1 MB cada 20 s): 2,0 s → sin parada |

- En los doce casos la imagen avanzó 20 s cada 20 s y se recuperó tras el corte; se perdieron como mucho 5 fotogramas de 1200.
- **Máximo rendimiento:** el margen Largo evita la parada del corte, a costa de unos 8 s más para arrancar un directo. Si la conexión es buena, Corto o Automático arrancan en unos 2,5 s.
- **Mínimo rendimiento:** la calidad baja sola a la que cabe en la red (720p → 480p) y el margen Largo evita la parada, con unos 3 s más de arranque.
- **El tráfico en reposo no depende del margen**: con los tres perfiles fue de 8,4 MB en 20 s a 720p. El margen solo añade un llenado único al empezar.
- **Muchos dispositivos:** con seis a la vez, el servidor dejó de ofrecer el margen Largo y los seis reprodujeron sin paradas.
- **No medido:** 1080p, televisores reales (AVPlay, webOS), Chromecast y el consumo de CPU de FFmpeg por perfil.
