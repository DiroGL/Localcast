# Asistente de Localcast

El chat está a la derecha, debajo de **Tu emisión**, y muestra solo texto. Sus resultados actualizan la cuadrícula principal con tarjetas del tamaño habitual; escribir en el buscador o navegar por la biblioteca permite volver a la búsqueda normal. Se puede plegar; en pantallas pequeñas aparece después del panel de emisión. Da prioridad al catálogo. Con una IA activa también responde preguntas generales, por ejemplo «¿Cómo funciona un eclipse?». Estas respuestas proceden del modelo y pueden contener errores. El chat no comprueba en Internet los datos generales. No inicia reproducción ni emisión hasta que pulses una acción de una tarjeta.

## Sin configurar nada

**Búsqueda básica** interpreta expresiones previstas en español y consulta el catálogo local. Ejemplos:

- «Analiza mi catálogo» muestra canales, películas, series, episodios, favoritos y los cinco grupos más grandes. El cálculo respeta el filtro de adultos y se ejecuta en el equipo.
- «Recomiéndame películas de acción» busca coincidencias en títulos y grupos, ordenadas por año. La precisión depende de las etiquetas de la lista.
- «Busca Matrix».
- «Canales de deportes».
- «Cuántas películas tengo».
- «Cuántas temporadas de Mi serie».
- «Mis favoritos».
- «Películas de 2020».

No es una conversación de propósito general. Si no entiende una frase, prueba el título o una expresión más concreta. Los resultados tienen hasta cinco tarjetas y **Ver más resultados**. Las series abren sus temporadas; películas y canales conservan **Emitir / Ver yo** y el flujo de continuar reproducción existente.

## Programación

En **Guía guardada**, escribe un nombre de canal y pulsa **Actualizar guía**. Se consultan únicamente metadatos del proveedor, sin recibir vídeo. Sin nombre se recorren todos los canales visibles de la lista. La aplicación prepara la guía en segundo plano al iniciar o importar la lista y comprueba cada minuto si hay canales cuya última consulta tiene al menos una hora. El panel precarga una copia de SQLite y la comparte en memoria entre la guía completa y la individual; abrirlas no vuelve a pedir la programación. La comprobación periódica utiliza una versión ligera y solo renueva la copia cuando cambia. Abrir el chat o la guía no descarga del proveedor. El orden coincide con Biblioteca → Orden de la lista. El botón Actualizar fuerza una consulta; desde una guía individual se utiliza el ID exacto del canal. Los canales sin programación también conservan su posición original de la M3U.

Después puedes preguntar «Qué ponen ahora en La 1», «Dónde echan tenis», «Qué hay esta noche en Antena 3» o «Programas de ayer». Se busca en títulos/descripciones y nombres de canal guardados, con la zona horaria del proveedor. Esta noche se interpreta desde las 20:00 hasta terminar el día; después abarca las siguientes 24 horas.

Los programas actuales permiten abrir el directo. Los futuros son informativos. Los programas pasados con archivo anunciado y dentro de la retención ofrecen Catch up; el servidor comprueba de nuevo su disponibilidad al reproducir. Una marca del proveedor no garantiza que el vídeo funcione.

Se muestra cuándo se descargó la guía. Una ausencia de coincidencias no demuestra que el contenido no se emita: pueden faltar canales, datos actuales/futuros o actualizaciones. Una actualización fallida conserva los programas anteriores.

## Valoraciones

Solo se consultan cuando las pides: «Qué valoración tiene Matrix» o «Películas con más de un 7». Buscar un título, abrir tarjetas, arrancar o importar una lista no descarga notas.

Se utiliza la API del proveedor y se guarda una copia de sus campos necesarios durante 24 horas. Algunas APIs necesitan devolver un listado completo para identificar la ficha; eso no implica enviar ese listado a la IA. Las notas se identifican como **Proveedor**. Cero, vacío o dato inválido se consideran ausencia de valoración útil; una nota sin escala no participa en comparaciones. Una serie ambigua requiere concretar título/año.

Las comparaciones por nota examinan un máximo de 25 candidatos locales por consulta y explican que la muestra puede ser parcial. No equivalen a ordenar toda la biblioteca por valoraciones.

## IA de Chrome

En el engranaje del chat elige **Activar IA de Chrome**. Se comprueba la API con entrada/salida en español; si está disponible, Chrome puede descargar su modelo. Solo se inicia por una acción explícita. No necesita una clave de Gemini ni un inicio de sesión añadido por Localcast.

La inferencia es local y utiliza recursos del equipo. La disponibilidad depende de navegador, idioma y hardware; no funciona en todos los Chrome ni en móviles/TV. Al plegar el chat o cambiar de modo se destruye la sesión. Al volver a abrirlo puede ser necesario activarla otra vez. Chrome gestiona el modelo instalado; Localcast no lo incluye en el EXE.

Chrome interpreta una intención estructurada y el servidor vuelve a validarla. No recibe el M3U completo, enlaces privados ni toda la EPG. Este modo no proporciona búsquedas en Google.

## Conectar Gemini

1. Abre el engranaje y pulsa **Obtener mi clave en Google AI Studio**.
2. Inicia sesión allí, acepta las condiciones que correspondan y copia tu clave.
3. Pégala en Localcast y pulsa **Comprobar y guardar**.

Se realiza una petición mínima para comprobar el acceso. No hay que instalar herramientas ni editar archivos. La clave se guarda cifrada mediante Windows DPAPI para el usuario actual; solo el backend la utiliza y no se devuelve a las páginas ni espectadores. No se incluye en el instalador. Cambiar de perfil de Windows puede requerir volver a conectarla. **Desconectar y borrar clave** elimina la copia guardada.

Por defecto, **Comprobar y guardar** consulta el listado de modelos de la clave y prueba, por orden, los modelos de texto con nivel gratuito verificado: Gemini 3.5 Flash-Lite, 3.1 Flash-Lite y 2.5 Flash-Lite, priorizando modelos estables y ligeros en lugar del más reciente. Guarda el primero que responde correctamente y muestra su identificador. Si uno no tiene acceso o cuota disponible, prueba el siguiente de esa lista; nunca prueba modelos de pago ajenos a la lista ni sustituye una clave anterior si falla la comprobación. En **Modelo y cuotas** puedes desactivar la elección automática y configurar un modelo manualmente.

La lista de niveles gratuitos se verificó el 3 de noviembre de 2026 en la [tarifa oficial de Google](https://ai.google.dev/gemini-api/docs/pricing) y debe mantenerse actualizada: el listado de modelos de la API no incluye precios ni acredita el plan de facturación del proyecto. Por eso se elige el mejor de los candidatos verificados que acepta la clave, sin prometer acceso a cualquier modelo futuro. Localcast no activa facturación, pero las peticiones pueden facturarse si el proyecto del usuario está en un plan de pago. La búsqueda con Google tiene condiciones y cuotas independientes del texto gratuito.

Este modo envía a Google el texto necesario para interpretar tu pregunta. No pegues secretos ni información privada en la conversación. El historial se mantiene solo en memoria de la página, con seis turnos; no se guarda un registro de preguntas en disco. Los títulos de referencia se resuelven por identificadores locales.

### Nota IMDb mediante Google

Una petición explícita como «Nota IMDb de Matrix» o «Busca en Google la nota de Matrix» permite usar Google Search a través de Gemini, sin una API de OMDb/IMDb. Primero debe identificarse una única película/serie de tu catálogo. Solo esa operación tiene acceso a la herramienta de búsqueda.

La respuesta necesita fuentes de IMDb identificadas, soporte de la nota y coincidencia de título; si faltan, informa que no se pudo confirmar. Se muestran enlaces y los elementos de atribución de Google en una vista aislada. No se extraen páginas mediante scraping ni se usa la memoria del modelo como nota actual. Los resultados web no se persisten en una caché de disco en esta versión; permanecen en el turno mostrado.

La búsqueda tiene cuotas y posibles costes propios. Una pregunta puede causar más de una búsqueda del proveedor. La petición explícita es necesaria: preguntar por la nota del proveedor no activa Google Search. Desde Chrome local hay que elegir Gemini expresamente para usar esta función.

## Límites y funcionamiento

- Una consulta activa a la vez; botón **Cancelar**, sin reintentos automáticos.
- Preguntas de hasta 2.000 caracteres; intenciones y resultados validados en el servidor.
- Límite local de 20 llamadas a Gemini cada cinco minutos por proceso. Una pregunta normal usa una llamada; la nota externa puede usar dos. La comprobación de clave también cuenta. Este límite no sustituye cuotas ni presupuestos de Google y se reinicia al cerrar Localcast.
- Proveedor: 15 s y 32 MiB por respuesta, 64 MiB por lote de 20 canales en la actualización completa de guía; se consultan dos canales simultáneamente y se conserva la cancelación al cerrar o importar otra lista. No hay límite global de 40 canales ni de dos minutos.
- Guía: hasta 1.250 programas por canal y 50.000 guardados; limpieza de datos anteriores a siete días. El archivo reproducible sigue limitado por la retención real del proveedor.
- Cambio de catálogo, ocultación de adultos o modo invalida las consultas en curso. Se aplican los filtros de visibilidad también a notas, conteos y programas.
- El asistente no ejecuta SQL generado, comandos, archivos ni llamadas a URLs elegidas por el modelo. Las respuestas habituales se construyen con plantillas locales.

Los datos del asistente están bajo `data/`: `assistant.json` (preferencias), `assistant.db` y sus temporales SQLite (metadatos/guía), y `gemini.dpapi` (clave cifrada). Respetan `LOCALCAST_STORAGE_DIR` y no entran en Git ni en el EXE. Si conservas los datos al desinstalar, también se conservan estos archivos; desconecta Gemini antes si quieres eliminar su clave.

Referencia técnica y pruebas de aceptación: [plan de implementación](IA_LOCAL.md).

Si un modelo no responde durante la comprobación en 20 segundos, se prueba el siguiente candidato gratuito; también se toleran fallos temporales del servicio. Los errores de DNS, HTTPS y certificado se distinguen de una respuesta lenta del modelo. La validación e interpretación usan razonamiento bajo en Gemini 3.8 Flash, mínimo en 3.5 Flash-Lite y desactivado en 2.5 Flash/Flash-Lite; no se necesita razonamiento profundo para estas intenciones. Una cancelación no inicia otras pruebas ni guarda una clave nueva.

## Títulos, versiones y consultas web de canales

El asistente distingue el título de etiquetas como [4K], (2026), HD, UHD, HDR o HEVC. Por ejemplo, «La bola negra», «La bola negra (2026)» y «[4K] La bola negra (2026)» identifican la misma obra. Los nombres originales, IDs, favoritos y versiones reproducibles no se cambian. Un título escrito solo se busca localmente si coincide con una obra visible del catálogo; las búsquedas explícitas conservan las coincidencias y relaciones habituales. Para consultar valoraciones se agrupan versiones de calidad de la misma obra, manteniendo separados remakes de años distintos. Si hace falta, indica el año entre paréntesis para concretar la ficha. Números reales como 1917, 1984, Blade Runner 2049, La 1 y DAZN 2 se conservan. Las temporadas de versiones distintas no se suman como si fueran episodios nuevos.

Además de buscar un canal puedes pedir «Información sobre el canal La 1», «Qué es el canal Eurosport» o «Busca en Internet la programación de La 1 para mañana». Requiere seleccionar Gemini y que Google Search esté habilitado para el modelo/proyecto; las cuotas de texto gratuito no garantizan acceso gratuito a esta herramienta. Chrome local y el modo básico indican cómo conectarlo, sin cambiar a nube silenciosamente. Las preguntas de información pública del canal autorizan esa consulta web; una búsqueda normal de canal no la activa. Las preguntas de programación consultan primero la guía guardada y, si no hay coincidencias para el tema y horario, recurren a Internet con Gemini.

La consulta se limita a información para ver contenido (películas, series, canales y eventos deportivos), aunque no exista en el catálogo: si el nombre es ambiguo pide concretarlo. Antes de buscar se retiran las etiquetas de calidad y no se envían URLs privadas del proveedor. Se priorizan fuentes oficiales y se muestran únicamente fragmentos de respuesta respaldados por citas HTTPS. Si no hay soporte verificable, no se afirma una programación o un dato. La búsqueda de programación incluye fecha de referencia y zona Europe/Madrid, y permite hoy, ahora, ayer, mañana, esta noche o después; no garantiza que la fuente pública coincida con la guía del proveedor ni que el vídeo esté disponible. La respuesta permanece en el chat y las tarjetas se muestran en la biblioteca principal.

La configuración guardada con Gemini 3.8 Flash se migra al iniciar a 3.5 Flash-Lite conservando la clave. Google no expone la cuota restante en listModels: no se promete un número de preguntas ni se interpreta un HTTP 429 como agotamiento necesariamente diario. Revisa RPM, TPM y RPD del proyecto en AI Studio. Google Search tiene acceso, condiciones y cuota independientes del texto gratuito.

Puedes pedir sinopsis, reparto, recomendaciones y dónde ver un contenido sin mencionar Internet. Las valoraciones siguen requiriendo pedirlas. La ausencia en la guía no significa que el evento no se emita: la respuesta distingue la búsqueda web del catálogo y devuelve fuentes verificables. Si Google Search no está disponible o se alcanza su cuota, se informa sin inventar respuestas.
Al fallar una consulta por HTTP 429, 404, error temporal 5xx, timeout o falta de Google Search, se reintenta la misma operación con modelos publicados para esa clave. Orden: Flash-Lite 3.5, 3.1, 2.5 y Flash 3.8 como último recurso. No se repite el modelo fallido ni se prueban modelos ajenos a esta lista; las comprobaciones de conexión siguen priorizando modelos estables. La clave no cambia, no se activa facturación y el modelo que responde se guarda y se indica en el chat. Google aplica cuotas por proyecto/modelo/herramienta: este cambio no garantiza gratuidad en proyectos con facturación ni resuelve cuotas compartidas. Cancelar detiene los intentos y una clave no válida no se rota. Cuando el error incluye métricas de cuota, se informa del tipo y periodo sin mostrar el mensaje privado de Google.

## Proveedores y claves independientes

En Configurar asistente, elige Configurar proveedor: Gemini, Groq, OpenRouter, OpenAI/GPT, Claude u OpenCode. Pega una clave, comprueba el modelo y guarda. El selector Responder con cambia entre las conexiones guardadas sin borrar las demás. Cada proveedor tiene un archivo DPAPI propio; la API de estado solo devuelve si está conectado y su modelo. No se envían claves al navegador al recuperarlas ni se incluyen en mensajes o preferencias. Se conserva la conexión Gemini anterior.

Groq propone `openai/gpt-oss-20b`, y OpenRouter `openrouter/free` o un identificador `:free`. Son opciones con nivel gratuito sujeto a la cuenta y sus cuotas, no una garantía de coste cero si el usuario tiene facturación en el proveedor. OpenAI, Claude y OpenCode aparecen como API de pago y requieren marcar la aceptación antes de comprobar una clave. OpenCode exige indicar un modelo de pago: sus modelos de chat gratuitos solo pueden usarse dentro de OpenCode, no desde Localcast. Los identificadores predeterminados se pueden editar si el proveedor cambia su catálogo.

Los proveedores nuevos interpretan la pregunta en JSON validado; Localcast ejecuta las consultas al catálogo y la guía. No se presentan datos actuales inventados por un modelo sin búsqueda. La búsqueda web se intenta automáticamente con la conexión seleccionada cuando tiene integración nativa; Gemini y Groq guardados sirven como alternativas. No hace falta activar un puente manual. Los servicios de búsqueda pueden tener cuotas o cargos propios. La recuperación automática entre modelos Gemini se mantiene; el selector permite cambiar manualmente los demás proveedores si falla su cuota.

Referencias: [Groq compatible API](https://console.groq.com/docs/openai), [OpenRouter](https://openrouter.ai/docs/quickstart), [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create), [Claude Messages](https://platform.claude.com/docs/en/api/messages/create), [restricción de modelos gratuitos de OpenCode](https://opencode.ai/v2/docs/console/harnesses/).

El panel de emisión se presenta compacto: estado y contenido arriba, controles de reproducción durante la emisión, enlaces para espectadores y acceso al reproductor local. Conexión y detalles técnicos agrupa calidad, métricas y estado del firewall. Se elimina la ilustración decorativa de emisión, conservando los avisos de error y los controles operativos.

## Búsqueda web automática y valoraciones en tarjetas

Las preguntas de programación sin coincidencias locales consultan ahora una conexión web guardada automáticamente, incluso desde búsqueda básica o Chrome. Se intenta el proveedor seleccionado cuando tiene integración web (Groq Browser Search, OpenRouter web, OpenAI Responses web_search o Claude web_search); como alternativas disponibles se usan Gemini y Groq. OpenCode sigue recurriendo a estas conexiones para web. No hace falta activar el antiguo puente de Gemini. Acceso, cuota y posibles cargos de búsqueda dependen de cada cuenta y herramienta; no se inventan respuestas cuando no hay fuentes verificables. La búsqueda web se reserva para contenido audiovisual y retransmisiones. Una petición explícita de IMDb fuerza búsqueda externa aunque el intérprete devuelva rating; nunca se sustituye por la nota del proveedor.

Las tarjetas de películas y series muestran por defecto la nota del proveedor. El panel solicita lotes de hasta 100 IDs visibles; el servidor carga y comparte el catálogo de metadatos por cuenta/categoría, con caché de 24 horas y solicitudes simultáneas agrupadas. No consume IA ni consultas IMDb. Se conserva la escala confirmada del proveedor (por ejemplo 3/5); si falta la nota o no se identifica la obra, aparece Sin valoración del proveedor. Se excluyen canales TV y contenido oculto por el filtro de adultos.

Las peticiones abreviadas de partidos/competiciones (por ejemplo Busca partido del Atlético de Madrid en Champions) se reconocen como programación aunque no incluyan hora ni Internet. Las intenciones audiovisuales identificadas por el modelo ya no se rechazan por faltar palabras exactas de una lista. Las valoraciones requieren una petición explícita. Las fuentes se mantienen para verificar internamente la consulta, pero el mini chat y la modal muestran solo texto: sin enlaces, tarjetas de fuentes ni iframe de Google. Se eliminan URLs y marcas Markdown escapadas del texto visible.
