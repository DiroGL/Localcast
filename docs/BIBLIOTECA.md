# Biblioteca

La lista original permanece intacta. Localcast guarda la organización en SQLite y la actualiza al importar el M3U.

En **Ajustes → Seleccionar archivo M3U** puedes elegir una lista de cualquier carpeta. Se guarda una copia independiente en `data/playlists/`, con nombre único para evitar sobrescribir listas anteriores, y se importa automáticamente. Las listas originales de la carpeta del proyecto siguen disponibles en **Archivo de origen**. Las cargas son locales y de hasta 512 MB; las listas vacías, inválidas o interrumpidas se rechazan conservando el catálogo anterior. Importar no reproduce ni contacta con las fuentes.

También puedes pegar una URL en **Enlace de la lista M3U** y pulsar **Descargar e importar**. El campo admite enlaces largos (hasta 65.536 caracteres), incluidos endpoints sin extensión `.m3u`. El servidor descarga por HTTP/HTTPS, sigue hasta cinco redirecciones y guarda una copia validada de hasta 512 MB; la descarga tiene un máximo de cinco minutos. El enlace original se guarda en `<archivo>.m3u.source.json`, junto a la lista en `data/playlists/`, y persiste al cerrar la aplicación. **Actualizar catálogo** vuelve a descargar desde ese enlace, valida y reemplaza el mismo archivo antes de importarlo, sin crear duplicados. Si el enlace redirige, se conserva la dirección original para poder recibir una nueva redirección en cada actualización. Las listas locales se reimportan sin descarga. Los errores conservan el archivo y el catálogo anteriores y eliminan los temporales. Las listas descargadas antes de este cambio deben importarse desde su enlace una vez para asociarlo.

El enlace guardado de la lista seleccionada aparece en **Enlace de la lista M3U**, con un indicador verde **Enlace guardado**. Se recupera al abrir Ajustes y al cambiar **Archivo de origen**. Si editas el texto, muestra **Enlace sin guardar** hasta importar el nuevo enlace; **Actualizar catálogo** sigue usando el enlace guardado de la lista seleccionada. El campo tiene 60 px de alto y se puede ampliar manualmente. Las listas locales muestran el campo vacío.

Al arrancar Localcast, la **lista activa** se actualiza automáticamente desde su enlace guardado, una sola vez por arranque del servidor. Abrir el panel, otra pestaña, recargar el navegador o volver a conectarse no repite la descarga. Las demás listas guardadas no se descargan. Si el intento falla, se conservan el archivo y el catálogo anteriores y se muestra un aviso; puedes reintentar con **Actualizar catálogo**. Las listas locales conservan su importación habitual sin descargas.

## Navegación

La navegación principal está en la barra superior: **TV, Series, Películas y Favoritos**, con iconos, acentos de color suaves y contadores discretos. Un fondo tenue, borde y subrayado identifican la selección; en pantallas estrechas el icono se coloca sobre el texto. El lateral se dedica a las carpetas; en móvil se abre con el botón de menú. **Ajustes** está arriba a la derecha, junto al botón de apagado, que tiene un acento rojo suave y cambia al pasar el ratón. La cabecera usa un fondo de cine local, sin descargas externas al abrirla.

- **TV:** canales en directo y sus carpetas de país o temática.
- **Series:** una tarjeta por serie. Al abrirla aparecen las temporadas; al abrir una temporada, sus episodios. Cada episodio permite **Ver yo** o **Emitir**.
- **Películas:** películas y sus carpetas por género.
- **Favoritos:** canales, películas y series completas. La estrella de una serie aparece en su tarjeta y dentro de sus temporadas/episodios; guarda una sola entrada para toda la serie. Los antiguos favoritos de episodios se convierten automáticamente en favoritos de su serie. Se conservan al actualizar el catálogo, incluidos los episodios nuevos de una serie guardada.

Las categorías se deducen del grupo y del tipo de enlace. Las series se agrupan por título, conservando el año para distinguir versiones. Se reconocen marcas como `S1 E2`, `S01E02`, `2x10` y `Temporada 2 Episodio 10`. La temporada cero se muestra como **Especiales**; si faltan números, el contenido queda en **Sin temporada**. Una serie que aparezca en varios géneros conserva todos sus episodios al abrirla desde cualquiera de ellos.

Con el archivo actual, la importación del 30 de octubre de 2026 contiene 7.662 canales de TV, 5.071 series con 138.194 episodios y 14.036 películas.

## Buscar y ordenar

Las carpetas de países muestran banderas SVG del paquete [flag-icons](https://github.com/lipis/flag-icons); los deportes, géneros y eventos usan iconos temáticos de Lucide. Los archivos se incluyen en la aplicación y funcionan sin consultar servicios externos. Las carpetas no reconocidas conservan un icono de su categoría.

El buscador principal **¿Qué quieres ver hoy?** tiene una altura de 44 px y siempre incluye **todo el catálogo**, aunque estés dentro de una carpeta, temporada o Favoritos. Busca por palabras del nombre o del grupo, sin distinguir mayúsculas ni acentos. Las series se muestran agrupadas también en los resultados. El botón **Limpiar búsqueda** devuelve a la ubicación anterior. La tecla `/` lleva el foco al buscador.

El campo **Filtrar carpetas** de la barra lateral sirve exclusivamente para encontrar carpetas de la categoría actual.

En **Ajustes → Contenido de la biblioteca → Ocultar contenido +18** puedes ocultar las entradas cuyo título o carpeta tenga marcas explícitas como `+18`, `18+`, `XXX` o `adultos`. El filtro también se aplica a búsquedas, favoritos, temporadas y contadores. Se guarda automáticamente en los ajustes del servidor y puede cambiarse durante la reproducción. Está desactivado por defecto; al quitarlo reaparecen las entradas con sus favoritos conservados. No requiere volver a importar ni modifica el M3U.

Las carpetas se pueden ordenar de A a Z, de Z a A o por cantidad de contenidos. El contenido admite nombre ascendente o descendente, orden original de la lista, últimos elementos de la lista y año más reciente cuando figura en el título. Este último criterio utiliza el año del título, no una consulta a una base de datos externa. En temporadas y episodios, el orden ascendente o descendente utiliza los números, de modo que el episodio 2 aparece antes del 10. La preferencia de orden del contenido se guarda en el navegador.

## Logos y carátulas

Las tarjetas conservan la anchura de una cuadrícula de TV llena incluso cuando solo hay uno o dos resultados y tienen **412 px de altura** en todas las categorías. La portada se adapta al espacio que necesitan el título, el progreso y los botones. El número de columnas depende del ancho disponible; el número de elementos por página se ajusta para completar todas sus filas, en torno a 36 elementos. Solo la última página de una categoría, carpeta o búsqueda puede quedar incompleta. No se crean tarjetas de relleno ni se omiten elementos entre páginas.

Las tarjetas utilizan el diseño **Cine**: carátula grande, degradado oscuro y título de 23 px, con botones de icono y texto para **Ver yo** y **Emitir**. Es el único diseño aplicado; no hay selector. Las imágenes de reserva utilizan iconos de categoría. En móvil, las tarjetas se presentan en una columna. En escritorio, el panel **Tu emisión** permanece visible al desplazar el catálogo; si sus controles exceden la altura de la pantalla, se desplaza su interior. En pantallas de hasta 850 px aparece bajo el contenido.

Las tarjetas utilizan la URL HTTP o HTTPS indicada en `tvg-logo`; en TMDB se pide una copia de 342 píxeles de ancho (500 en pantallas con escala superior al 125 %, y 780 cuando una serie solo trae un fotograma horizontal que la tarjeta recorta). Los SVG mantienen su formato. Las imágenes se piden al quedar a una fila de la parte visible del panel. Si la entrada no tiene imagen o el servidor de imágenes falla, se muestra un icono de su categoría. La disponibilidad depende de las direcciones incluidas en el archivo.

**Una sola imagen.** La tarjeta no dibuja nada que luego vaya a tapar: queda vacía mientras la imagen carga o se busca, y aparece la imagen definitiva, o el icono o las iniciales si no la hay. La primera imagen que muestra una tarjeta se conserva (también en su ficha); una mejor que llegue después se usa la próxima vez que se abra el panel.

**Imágenes buscadas en Internet.** Si una película, serie o canal llega sin imagen, Localcast la busca fuera y la guarda para no repetir la consulta:

- **Películas y series:** se consulta el servicio público de sugerencias de IMDb con el título normalizado (minúsculas, sin acentos, sin etiquetas de calidad ni año) y se usa el primer resultado del tipo correcto. El año no se envía: se usa en el propio ordenador para filtrar la respuesta, que debe coincidir con una diferencia de un año como máximo, de modo que una película no recibe el cartel de un remake. Del ordenador sale solo ese título (y, como en cualquier web, la dirección IP); nunca el proveedor, la cuenta ni las direcciones de vídeo. Los títulos con etiqueta de contenido adulto no se consultan. El cartel se pide a 400 píxeles de ancho.
- **Canales:** se usa la base pública de logos de [iptv-org](https://github.com/iptv-org/api). Se descarga una vez por semana (unos 14 MB) y se consulta en el propio ordenador, de modo que ningún nombre de canal sale de él. Un prefijo de país como `ES:` o `FR |` decide entre canales homónimos; sin prefijo se prefiere España (`LOCALCAST_ARTWORK_COUNTRY` lo cambia) y, si varios canales de otros países comparten nombre, no se adivina. Antes de buscar se quitan las etiquetas que ponen las listas: un país entre paréntesis delante (`(CAN) BabyTV`) y letras sueltas detrás (`(D)`, `(S)`). Un `&` se conserva como «and», de modo que `&FLIX` no se confunde con `FLIX`. Si el nombre no está tal cual, se prueba añadiendo o quitando una palabra genérica (`Channel`, `TV`, `Television`, `Network`, `Canal`, `Tele`: «Phoenix Hong Kong» es «Phoenix Hong Kong Channel»), y solo se acepta si queda un único candidato; un logo de otro canal es peor que ninguno.
- **Canales sin logo:** si no se encuentra ninguno, o el logo no carga, la tarjeta muestra las iniciales del canal (`KH` para «KINO HITS») sobre un color que es siempre el mismo para ese canal y no cambia entre HD y SD. No usa red. Si el servidor ya sabe que no hay logo (lo comprueba en la base descargada al servir la página), las iniciales salen desde el primer momento; mientras se busca, la tarjeta queda vacía.
- **Cuándo:** la lista se dibuja primero y, cuando las tarjetas ya están en pantalla, el panel pide en segundo plano las que faltan (en grupos de 6, para que vayan apareciendo, y 3 consultas a la vez). El resultado, también «no encontrada», se guarda en `data/artwork.db`: los aciertos 90 días y los fallos 3 días. Si IMDb no responde, se pausa 5 minutos sin guardar nada. La imagen de una tarjeta que ya tiene la suya nunca se sustituye.
- **Desactivar:** `LOCALCAST_ARTWORK=0` apaga la búsqueda; las películas y series sin imagen muestran entonces el icono de su categoría y los canales, sus iniciales. En las pruebas automáticas está apagada.

Estas peticiones descargan imágenes del proveedor desde el navegador del administrador. Los enlaces de vídeo solo se reciben al pulsar **Ver yo** o **Emitir**. El panel sigue limitado a este ordenador y la emisión conserva la configuración de LAN y VPN.

## Vistos y pendientes

Las tarjetas de episodios y películas guardan **Ver yo** y **Emitir** por separado. Solo muestran los modos con progreso o una marca de visto: uno si solo existe uno, ambos si existen los dos. **Ver yo · Pendiente** aparece en azul y **Emitir · Pendiente** en morado, cada uno con su tiempo (`mm:ss` o `h:mm:ss`). Cada modo muestra **Visto** en verde al alcanzar el 95 % de su duración. Puedes pulsar cada indicador para marcar o desmarcar ese visto manualmente. Volver a empezar conserva su marca hasta que la desmarques, sin cambiar el otro modo.

El progreso se guarda en `localStorage` de este navegador: una entrada `localcast-progress:<id>` con `segundos-locales,segundos-emisión`; cada número admite el sufijo `v` si ese modo está visto. Se omiten los modos vacíos: `123` solo local, `,456` solo emisión, `123,456` ambos y `0v,456` local terminado y emisión pendiente. Los valores únicos de la versión anterior se conservan como progreso local. No contiene títulos, enlaces, imágenes ni vídeo. Sobrevive a una recarga y al cierre del navegador; borrar los datos del sitio elimina posiciones y vistos. No se sincroniza entre navegadores, perfiles ni direcciones distintas del panel.

## Verificación

Se han comprobado la clasificación, la agrupación entre géneros, los títulos con años distintos, el orden numérico, la conservación de favoritos y que las búsquedas ignoren los filtros de navegación. Las pruebas del navegador cubren las categorías, carpetas, temporadas, episodios, ordenación, búsqueda global y diseño móvil. Para que esas pruebas sean repetibles, las imágenes remotas se sustituyen por imágenes de prueba; los fallos de imágenes reales usan el icono de reserva.

El filtro +18 tiene pruebas de catálogo para carpetas, búsqueda global, paginación, series, contadores y recuperación de favoritos. `tests/browser/adult-content.spec.ts` comprueba el cambio desde Ajustes, persistencia al recargar, restauración de favoritos y continuidad de una reproducción local sintética sin cambiar su generación.

## Búsqueda local por relaciones

El buscador principal conserva primero las coincidencias textuales por palabras/prefijos y añade después contenidos relacionados, sin duplicar un mismo identificador de contenido o serie entre ambos bloques ni entre páginas. La ordenación elegida se aplica dentro de cada bloque. La búsqueda sigue siendo global entre TV, películas y series; una frase que pide explícitamente un tipo limita los resultados relacionados a ese tipo. Se mantienen los filtros de contenido adulto.

Incluye 179 familias y 620 variantes: deportes/competiciones, nombres de canales, géneros, temas, idiomas, sagas, traducciones y abreviaturas. Ejemplos: «la Champions» → Liga de Campeones; «dónde puedo ver tenis» → canales con etiquetas relacionadas; «fórmula uno» → F1; «quiero ver pelis de miedo» → películas de terror; «juego de tronos» → Game of Thrones. También corrige de forma acotada algunas erratas usando palabras reales del catálogo, como «matrx». No requiere IA, clave ni consultas al proveedor o a Internet.

Un aviso muestra cuántas coincidencias son directas y relacionadas. Las relaciones se basan en nombres/grupos guardados: no confirman derechos deportivos, idioma real de audio ni qué se está emitiendo ahora. Para programación actual se necesita la guía; el buscador no la descarga al escribir. Las variantes de calidad con IDs distintos siguen siendo alternativas independientes. El diccionario se amplía en packages/catalog/src/search-relations.ts; no puede reconocer cualquier expresión posible ni deducir tramas o reparto ausentes del catálogo.
