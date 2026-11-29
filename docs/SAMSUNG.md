# App para televisores Samsung (Tizen)

`tv/tizen/` es una app que pide la IP del ordenador una vez, espera a que haya una emisión y la reproduce a pantalla completa con el reproductor de Samsung (AVPlay). Sigue los cambios de canal, audio y pausa, y vuelve a la pantalla de espera cuando termina. Usa la salida compatible del servidor (`/tv/<generation>/a<audio>/index.m3u8`: vídeo y audio juntos, hasta 720p); no cambia el servidor ni el firewall. La IP se escribe con el teclado de la propia app (flechas y OK) o con los números del mando. Atrás sale del vídeo y, desde la pantalla de conexión, cierra la app. No muestra el catálogo ni subtítulos de texto, y no cuenta como espectador en el panel.

**Estado (28 de noviembre de 2026), UE50J5500 de 2015 (Tizen 2.3.0):** las versiones 1.0.0 y 1.0.1 no respondían al mando porque una coma final en una llamada (ES2017) hacía que el televisor descartara todo `app.js`; al editarlo, mantén `trailingComma: es5` en Prettier. Con la 1.0.3 el usuario conectó y el visor web respondió «Formato no compatible» al usar el reproductor nativo con la lista adaptativa. La 1.1.0 reproduce la salida compatible con AVPlay: tiene pruebas automáticas con un reproductor simulado y **el usuario confirmó que el vídeo se ve en el televisor**. No se han confirmado el sonido, la fluidez, el seguimiento de cambios de canal y pausa ni la reconexión. En la emisión examinada esa salida era H.264 Main nivel 4.2 a 720p con AAC estéreo; se desconoce el formato exacto de la emisión que el usuario vio, así que no se afirma que el modelo admita ese nivel en general.

## Reproducción directa sin ordenador (prueba de viabilidad)

El 28 de noviembre de 2026, una app temporal con AVPlay abrió desde el UE50J5500 un canal TS y una película MKV directamente del proveedor del usuario, quien confirmó imagen y sonido en ambos. Con la emisión del ordenador activa los dos fallaban con `PLAYER_ERROR_CONNECTION_FAILED`; al detenerla funcionaron, lo que apunta (sin demostrarlo) a un límite de conexiones de la cuenta. Es una sola muestra de cada tipo: no garantiza otros códecs de vídeo o audio. La app de prueba se desinstaló y la app 1.1.0 de entonces aún necesitaba el ordenador.

## Catálogo en el televisor (desde 1.2.0; Series, Favoritos y reproductor renovado en 1.6.0; interfaz revisada en 1.7.0; deporte y guía en 1.8.0; filas en 1.9.0; carga completa y carteles en 1.10.0; guía en parrilla en 1.11.0; pestañas preparadas al entrar y buscador en 1.12.0; ficha, tarjeta ampliada y reproductor nuevo en 1.13.0)

Sin sesión, la app abre **Iniciar sesión** (con un botón **Mi PC** que no necesita cuenta). Con sesión guardada entra en el catálogo, con un diseño parecido al del ordenador: **TV**, **Series**, **Películas**, **Favoritos**, **Mi PC** y **Cerrar sesión** arriba, las carpetas a la izquierda y sus carátulas a la derecha. La rejilla avanza al bajar, los botones de canal pasan de página y se recuerda la posición. Las tarjetas de películas y series llevan etiqueta, la valoración del proveedor en las películas, una barra si quedaron a medias y las iniciales cuando falta la imagen. TV, Series y Películas usan la API compatible con Xtream del proveedor del usuario y se reproducen directamente con AVPlay.

**Interfaz (1.7.0),** a partir de fotos del usuario con la 1.6.0 en el televisor:

- **Tarjetas de canal:** el nombre es el contenido principal (hasta cuatro líneas). La calidad (HD 1080, SD, HDR, 4K…) y las variantes cortas entre paréntesis o corchetes, como (B), que cierran el nombre pasan a etiquetas de colores. El logotipo ocupa la parte superior solo cuando llega a cargarse. Sin iniciales ni etiqueta «TV».
- **Nombre completo:** el elemento enfocado (canal, película, serie o carpeta) se lee bajo el título. Los nombres de carpeta, película y episodio admiten dos líneas.
- **Carpeta automática:** al entrar en una sección se abre la última carpeta usada (solo se guarda su identificador; **Cerrar sesión** lo borra) o la primera, sin mover el cursor. Es una petición al proveedor por entrada en la sección; moverse por la lista de carpetas no pide nada.
- **Foco:** lo enfocado siempre es un relleno claro con borde blanco; la sección y la carpeta abiertas solo llevan una barra verde.
- **Distribución:** cabecera más baja, márgenes laterales e inferior de unos 48 px, ayuda del botón amarillo y contador de carpetas más grandes, y el mismo icono para las carpetas de deporte que se reconocen por su nombre.

**Menú, deporte y guía (1.8.0).** Diseño aprobado: [`superpowers/specs/2026-11-29-tv-netflix-guia-design.md`](superpowers/specs/2026-11-29-tv-netflix-guia-design.md). Esto sustituye al menú, los colores y la sección inicial descritos arriba.

- **Menú:** Fútbol (sección inicial), Calendario deportivo, Baloncesto, Deportes, Series, Cine y **Más** (Todos los canales, Favoritos, Mi PC y Cerrar sesión). Fondo oscuro; lo elegido va en gris y el cursor en blanco con marco azul.
- **Carpetas de deporte:** salen de la carpeta del proveedor cuyo nombre contiene «Deportes España», filtrando por el nombre de cada canal (LaLiga, Liga de Campeones, Hypermotion, femenino, GOL y clubes, DAZN y Vamos, Baloncesto España), más las carpetas propias que correspondan. Los filtros están al principio de `browse.js` y dependen de cómo nombre el proveedor.
- **Guía (`guide.js`):** `get_short_epg`, como mucho dos consultas a la vez, guardada 10 minutos (2 si falla). El reproductor en directo muestra qué se emite ahora, su horario y avance, y qué viene después. En la rejilla se pide cuando el cursor se detiene 0,7 s en un canal.
- **Calendario deportivo:** lee la guía de hasta 24 canales deportivos principales (uno por nombre, sin repetir calidades) y la ordena en En directo, Hoy, Mañana y Próximos días (hasta el tercer día desde hoy). Muestra toda su programación, no solo partidos. Al reproducir algo se descartan las consultas pendientes.
- **Imágenes:** la app no incluye logotipos. Si el de un canal falta o falla, prueba su dirección sin cifrar y después el de un canal equivalente (mismo nombre o marca) de las carpetas ya cargadas.

**Filas (1.9.0),** a partir de una captura de Netflix aportada por el usuario. Sustituye a lo descrito arriba sobre la columna de carpetas, la rejilla, los contadores, la carpeta recordada y las iniciales.

- **Una fila por carpeta,** con tarjetas apaisadas. Izquierda y derecha recorren la fila (los botones de canal saltan cinco); arriba y abajo cambian de carpeta, y la que tiene el cursor queda primera. Sin columna lateral ni contadores. Sobre las filas se lee lo enfocado.
- **Peticiones:** solo las tres filas visibles, de una en una; al pasar deprisa se espera a que el cursor se detenga. Una carpeta vacía desaparece. Tras un error no se insiste hasta pulsar OK. Se conservan en memoria las últimas doce filas.
- **Imágenes:** en series se usa `backdrop_path` si el proveedor lo da; de `image.tmdb.org` se piden w780 (apaisadas) y w500 (carteles). Un cartel vertical se muestra entero a la izquierda con el nombre al lado. La app no puede dar más resolución que la del archivo del proveedor.
- **Seguir viendo** (Cine y Series): lo que quedó a medias, solo en el televisor y sin direcciones de la cuenta (`localcast.recent`, 30 como máximo). Un episodio abre su serie en ese punto. Lo empezado antes de la 1.9.0 no aparece hasta volver a reproducirlo.
- **Inicio de sesión:** muestra el logotipo. La pantalla **Mi PC** ya no se ve mientras la app arranca.

**Cambios de la 1.10.0** (sustituyen a lo anterior sobre el menú, las tarjetas de cine y series, los tamaños de imagen, las filas pedidas y el fondo):

- **Menú:** el rótulo «localcast.» deja su sitio a **Todos los canales**; queda el logotipo. La app sigue abriendo en Fútbol y **Más** ofrece Favoritos, Mi PC y Cerrar sesión.
- **Cine y Series:** carteles verticales enteros (220×330, siete y parte del octavo, dos filas). De `image.tmdb.org` se pide w342 para carteles, w500 para imágenes apaisadas y w300 para logotipos. Con otros servidores se usa el archivo tal como viene.
- **Carga:** una pantalla de carga cubre el arranque y cada sección nueva hasta que están las filas visibles, la siguiente y sus imágenes en pantalla. Las imágenes que tardan más de 7 s dejan de esperarse. Mientras tanto el menú sigue disponible. Se piden por adelantado dos filas más de las visibles, de una en una; al bajar deprisa aún puede verse una fila cargando.
- **Logotipo:** `icon.png` mide 512×423, el tamaño de icono de TV de Samsung (antes 256×256), y la app usa `logo.png` (512×512). Salen de `docs/branding/localcast-master.png`.
- **Fondo:** degradado azul oscuro en lugar de la fotografía de cabecera (`header.jpg`, retirada).

**Cambios de la 1.11.0,** a partir de fotos del televisor con la 1.10.0 (sustituyen a lo anterior sobre la carga, las tarjetas de canal, el foco y el fondo):

- **Carga completa:** al entrar se piden, de una en una y tras la pantalla de carga, las carpetas y la lista entera de canales, cine y series (6 consultas, hasta 90 s cada una). Después las filas no piden nada. Solo se guardan en memoria los campos que se dibujan o reproducen, y las carpetas vacías no aparecen. Si una lista falla o no dice a qué carpeta pertenece cada elemento, ese tipo se pide carpeta a carpeta como antes; si fallan las carpetas, la sección abierta las vuelve a pedir y muestra el error. Mientras carga, solo **Volver** responde (cierra la app). Las imágenes y la guía se siguen pidiendo al usarlas.
- **Guía TV (`grid.js`),** pestaña nueva: canales a la izquierda (uno por nombre, sin repetir calidades), tres horas en horizontal, línea de la hora actual y arriba el programa enfocado con su horario, avance y descripción. Seis canales en pantalla; los botones de canal pasan de seis en seis; izquierda y derecha cambian de programa (hasta 24 h). Subiendo desde el primer canal se elige carpeta con izquierda y derecha. OK abre el canal; si el programa no ha empezado, pregunta antes.
- **Canales:** tarjetas casi cuadradas (238×198, siete y parte del octavo, tres filas) con el logotipo sobre una placa gris, para que se vean tanto los negros como los blancos. La tarjeta enfocada crece y lleva marco blanco.
- **Cabecera del canal:** lo que se emite, con barra de avance, y debajo lo siguiente.
- **Fondo:** el casi negro y la fotografía de cabecera de la 1.9.0.
- **Arranque:** el logotipo de la pantalla de carga va incrustado en `index.html` (JPEG de 320 px). En una foto de la 1.10.0 salían el nombre y la barra sin el logotipo. La pantalla azul que el televisor muestra antes de iniciar la app, con un recuadro negro, no es de la app y no se ha encontrado cómo cambiarla.
- **Sin medir en el televisor:** cuánto tarda y cuánta memoria usa la carga completa (la lista del usuario ronda 7.700 canales y 14.700 películas, además de las series).

**Cambios de la 1.12.0** (sustituyen a lo anterior sobre «Más», la preparación de las secciones y las pantallas de carga al cambiar de pestaña):

- **Todo preparado al entrar:** tras las listas, y con la misma pantalla de carga, se dejan listas las filas y las imágenes de la primera pantalla de Todos los canales, Fútbol, Baloncesto, Deportes, Series y Cine, la guía del canal en el que cae el cursor, el Calendario deportivo (hasta 24 canales), los 12 primeros canales de la primera carpeta de la Guía TV y los nombres para buscar. Esta fase dura como máximo 30 s; lo que no llegue a tiempo se completa después.
- **Cambiar de pestaña** ya no pone pantalla de carga si lo que se va a ver está aquí. Pasados 10 minutos, el calendario y la guía se siguen mostrando mientras se vuelven a leer. Al volver de ver algo, las tarjetas se conservan y solo se actualizan sus marcas.
- **Lo que se sigue cargando al usarlo:** las imágenes al bajar o desplazarse más allá de la primera pantalla, la guía de los demás canales y carpetas (el proveedor la da canal a canal), los episodios de cada serie y la lista de favoritos.
- **Buscar (`search.js`)** ocupa el sitio de **Más**. Teclado en pantalla (los números del mando también escriben; **Volver** borra y, con el campo vacío, sube al menú) y, desde 2 letras, filas de canales, películas y series, sin distinguir mayúsculas ni acentos. Primero los nombres que empiezan por lo escrito; se muestran 60 por tipo y se indica el total. Bajo el teclado cabe una fila de carteles; las demás están más abajo. Busca en lo cargado al entrar: no pregunta al proveedor.
- **Favoritos, Mi PC y Cerrar sesión** son botones arriba a la derecha de Buscar. Mi PC sigue también en la pantalla de inicio de sesión.
- **Medido solo en el PC,** con unas 28.500 entradas inventadas y la red simulada: arranque en menos de 1 s, cambio de pestaña entre 1 y 12 ms, preparar los nombres 56 ms y cada búsqueda 2 ms. **En el televisor no se ha medido** el tiempo de arranque, la memoria ni la fluidez.

**Cambios de la 1.13.0,** a partir de tres capturas de Netflix que dio el usuario: se toma la disposición y el uso con el mando, sin su marca ni sus recursos. Sustituyen a lo anterior sobre abrir una película o serie y sobre la disposición del reproductor.

- **Tarjeta ampliada (`sheet.js`):** al detener el cursor 0,9 s en un cartel de película o serie se amplía con imagen apaisada, título y una línea con tipo, año, edad, duración, HD y nota, más los géneros. No recibe el cursor: indica las teclas (**OK** ficha, **Reproducir** del mando, botón amarillo favoritos). Cualquier tecla la quita.
- **Ficha:** **OK** en una película o serie abre una pantalla completa con la imagen, **Reproducir** o **Continuar**, **Desde el principio** si procede, **Favoritos** y **Cerrar**; sinopsis y, al lado, reparto, géneros y dirección. Debajo, en las series, las temporadas, y **Similares**: hasta 20 títulos de la misma carpeta del proveedor (la fila lo dice; no hay otro criterio de parecido). Al bajar a las filas la cabecera se encoge. Ver una película desde su cartel son ahora dos **OK**; la tecla Reproducir la empieza sin pasar por la ficha. La ficha sustituye a la pregunta de continuar en las películas.
- **Solo lo que el proveedor envía.** Los datos salen de `get_vod_info` y `get_series_info`; lo que falta no deja hueco. Sin imagen apaisada se muestra el cartel entero. No hay logotipos de título, «me gusta» ni etiquetas de tono. «HD» o «4K» solo si el proveedor da el ancho del vídeo. **No se ha comprobado qué campos rellena el proveedor del usuario** (no se le ha consultado).
- **Consultas nuevas:** una por título en el que se detiene el cursor o cuya ficha se abre (se recuerdan 40). Son consultas de datos, no de vídeo. No se reproduce vídeo de vista previa.
- **Reproductor:** flecha de salir arriba a la izquierda, barra a todo lo ancho con la duración a la derecha y el tiempo sobre el punto actual; debajo, a la izquierda pausa, retroceder y avanzar (en directo, pausa y cambio de canal), el título en el centro y a la derecha botones redondos cuyo nombre se lee sobre el que tiene el cursor. En directo se mantiene la guía. Sin botones de volumen ni de pantalla completa: ya los da el televisor.
- **Audio y subtítulos:** el botón aparece solo si AVPlay informa de más de una pista de audio o de alguna de texto (`getTotalTrackInfo`, `setSelectTrack`). Los subtítulos de texto los dibuja la app. La [referencia de AVPlay](https://developer.samsung.com/smarttv/develop/api-references/samsung-product-api-references/avplay-api.html) sitúa el módulo en Tizen 2.3, sin versión propia para estas funciones ni decir quién dibuja el texto. **Probado solo con un reproductor simulado.**

**Reproductor (`player.js`).** Tiempo actual, barra y duración; debajo, retroceder 10 s, pausa y avanzar 10 s en botones redondos (en directo: canal anterior, pausa y siguiente). Encima van los botones pequeños: Reparto (solo si el proveedor da nombres), Desde el principio, Siguiente episodio, Lista de canales, favorito y Salir. Se ocultan a los 5 s, salvo en pausa.

- Con los controles ocultos, izquierda y derecha eligen el minuto (10 s; 30 s y 60 s si se repite) y se salta al dejar de pulsar o con OK; **Volver** cancela el salto pendiente. Con ellos visibles, las flechas recorren los botones y la barra.
- En directo, arriba y abajo cambian de canal con los controles ocultos o recién cambiado; izquierda o derecha entran en los botones.
- Mando: reproducir, pausa, parar, adelantar, retroceder y canal, si el televisor los entrega.
- A partir del primer minuto se guarda por dónde iba cada película o episodio (100 como máximo, solo en el televisor y sin direcciones) y al abrirlo se ofrece continuar. Se olvida al pasar del 95 % y al cerrar sesión.
- Al terminar un episodio empieza el siguiente de la misma temporada.
- Si falla, o se corta antes de tiempo, se ofrece **Reintentar** (desde el mismo punto) o **Volver**.

**Series y Favoritos.** Una serie muestra sus temporadas a la izquierda y los episodios a la derecha. Los favoritos (200 por tipo, solo en el televisor, sin direcciones de la cuenta) se marcan con el botón amarillo en la rejilla, desde el reproductor o, en las series, desde su pantalla. Se borran al cerrar sesión. No se comparten con el ordenador.

**Imágenes.** De los carteles alojados en `image.tmdb.org` se pide una copia pequeña (w185, w300 o w342) y, si falla, la que figura en el catálogo. Se preparan las filas siguientes antes de llegar a ellas y se guardan en memoria las últimas ocho carpetas por sección, así que volver a una es inmediato hasta cerrar la app. En la lista del usuario casi todas las carátulas vienen de ese servidor, muchas en tamaño grande u original; no se ha medido el tiempo en el televisor.

El usuario y la contraseña se escriben en **Iniciar sesión** con un teclado en pantalla. La dirección del proveedor solo se pide si el paquete no la lleva (ver abajo); sin esquema se usa HTTPS. La cuenta se guarda en el almacenamiento de la app en el televisor, sin cifrado propio; **Cerrar sesión** la borra, tras confirmarlo. El usuario y la contraseña no van en el código ni en el paquete. La API y los vídeos reciben las credenciales en la dirección; con HTTP viajan sin cifrar. La app no muestra las direcciones de la API ni de los vídeos, y la contraseña aparece oculta salvo al pulsar **Ver clave**.

Teclado (desde 1.4.0): arriba y abajo van a la tecla que queda debajo o encima, y los bordes continúan por el lado contrario. Los números del mando escriben, **Volver** borra (con el campo vacío, cierra la app), **Siguiente** pasa de campo y también hay **Borrar todo** y **Ver clave**. Probado solo en navegador, no en el televisor.

**Dirección ya configurada:** `tv/tizen/provider.js` está vacío en el repositorio. Para tu propio televisor, mete en el paquete una copia con `window.LocalcastProvider = 'https://servidor:puerto';` sin modificar el archivo del repositorio. Ese `.wgt` identifica a tu proveedor: no lo publiques. Si el proveedor cambia de dirección hay que volver a crear el paquete. Una sesión ya guardada en el televisor conserva su dirección.

Sin incluir: Catch up, subtítulos, elección de audio, número de elementos por carpeta (habría que descargar el catálogo entero) ni filtro de contenido para adultos (la opción del ordenador no se aplica). El usuario confirmó que la 1.5.0 funciona en el aparato. La 1.6.0 se instaló y sus fotos muestran el catálogo de TV. **Pendiente de comprobar en el televisor** (también todo lo de la 1.10.0)**:** el reproductor renovado, Series y la reproducción de episodios, el reparto, el botón amarillo, la rapidez de las imágenes y la fluidez; y de la 1.7.0 a la 1.9.0, todo (la 1.8.0 se instaló, sin que conste su prueba): además de la fluidez de las filas y si el proveedor da imágenes apaisadas, en particular si el proveedor da guía y con qué contenido, si cargan los logotipos, el recorte de nombres a varias líneas en el motor de 2015, la legibilidad a distancia y si el televisor recorta los bordes. Las pruebas (`tests/browser/tizen-catalog.spec.ts`) usan un proveedor y un reproductor simulados en un navegador moderno. Desde el ordenador, una consulta directa de prueba recibió 403, mientras la función Catch up de Localcast sí obtuvo canales.

## Instalación

Los nombres de menús y herramientas pueden variar según la versión. Consulta la documentación de Samsung sobre [dispositivos de TV](https://developer.samsung.com/tv/develop/getting-started/using-sdk/tv-device) y [certificados](https://developer.samsung.com/tv/develop/getting-started/setting-up-sdk/creating-certificates).

1. En el ordenador, instala Tizen Studio con las extensiones de TV y de certificados de Samsung.
2. En el televisor, abre **Apps** y teclea **12345**. Activa **Developer mode**, escribe la IP del ordenador y reinicia el televisor.
3. En **Device Manager**, añade la IP del televisor y conéctalo.
4. En **Certificate Manager**, crea un certificado **Samsung** para **TV** con tu cuenta Samsung. El certificado de distribución debe incluir el DUID de tu televisor. Guarda el certificado de autor: las actualizaciones deben usar el mismo.
5. Desde la carpeta del repositorio, en PowerShell, sustituyendo `PERFIL` y `TELEVISOR` (lo muestra `sdb devices`):

```powershell
tizen build-web -- tv/tizen
tizen package -t wgt -s PERFIL -- tv/tizen/.buildResult
tizen install -n Localcast.wgt -t TELEVISOR -- tv/tizen/.buildResult
```

6. Abre **Localcast** en el televisor y escribe la IP del ordenador, la del enlace para espectadores. Conviene reservarla en el router.

No se publica en la tienda de Samsung.

## Televisores de 2015 (Tizen 2.3) con la extensión de VS Code

En el UE50J5500, con la extensión Tizen para VS Code, fallaron `tz install`, `sdb install` y **Permit to install applications** (intentaba copiar a la raíz del televisor). Esto funcionó, con un certificado **Samsung** para TV cuyo perfil se llama `Localcast`. En el televisor, la **Host PC IP** debe coincidir exactamente con la del ordenador; el cambio no se aplicó hasta reiniciarlo.

1. Crea un `.zip` con `config.xml`, `index.html`, `guide.js`, `player.js`, `grid.js`, `search.js`, `sheet.js`, `browse.js`, `catalog.js`, `app.js`, `provider.js`, `style.css`, `header.jpg`, `icon.png` y `logo.png` de `tv/tizen/` en la raíz, y renómbralo `unsigned.wgt`.
2. Fírmalo: `tz pack -t wgt -s Localcast -b unsigned.wgt -o Localcast.wgt .`
3. Copia el permiso y el paquete, e instala. `tz` y `sdb` están en `.tizen-extension-platform/server/sdktools/data/tools/`; `PERFIL` es la carpeta del certificado y `TELEVISOR` lo muestra `sdb devices`. El permiso cambia qué apps firmadas admite el televisor.

```powershell
sdb -s TELEVISOR push PERFIL\device-profile.xml /home/developer/device-profile.xml
sdb -s TELEVISOR push Localcast.wgt /opt/usr/apps/tmp/Localcast.wgt
sdb -s TELEVISOR shell 0 vd_appinstall LclCast001.Localcast /opt/usr/apps/tmp/Localcast.wgt
```
