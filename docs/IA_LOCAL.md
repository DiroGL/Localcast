# Plan de implementación del asistente de Localcast

Fecha: 3 de noviembre de 2026. Rama: `ia_integrada`.
Estado: implementación inicial realizada; configuración de Gemini y disponibilidad de Chrome se comprueban en cada instalación. Ver ASISTENTE.md para el comportamiento final y los límites.
Este documento sustituye la propuesta anterior basada en distribuir llama.cpp y Qwen.

## 1. Objetivo y decisiones

Ofrecer un chat de consultas sobre el catálogo M3U y la guía del proveedor, con tres modos:

1. Búsqueda básica local: siempre disponible, sin cuenta, clave ni modelo.
2. IA de Chrome: opcional, procesamiento local mediante Prompt API cuando el navegador, idioma y equipo sean compatibles.
3. Gemini: opcional, conectado mediante una clave que cada usuario obtiene en Google AI Studio y configura una sola vez.

No incluir un modelo propio en el EXE, exigir inicio de sesión para usar Localcast ni alojar una clave común. OAuth queda fuera de la primera versión: entrar con Google no configura automáticamente un proyecto y su cuota de Gemini.

El asistente no realiza búsquedas web generales; la excepción es una nota externa solicitada expresamente (sección 13). Gemini sí necesita conexión al servicio de IA; actualizar la guía necesita conexión al proveedor. Son operaciones distintas y deben explicarse por separado.

## 2. Alcance de la primera versión

- Buscar películas, series y canales por nombre; consultar grupos y favoritos.
- Contar contenidos, temporadas y episodios usando consultas reales.
- Preguntar qué están emitiendo, dónde emiten un contenido y qué hay después, únicamente en los canales con cobertura EPG comprobada.
- Consultar programas pasados con archivo, diferenciándolos de programas actuales y futuros.
- Resolver ahora, hoy, ayer y esta noche con un intervalo explícito y la zona horaria del proveedor; mostrar la interpretación y pedir precisión cuando sea ambigua.
- Mostrar tarjetas con título, canal, horario, origen y actualización de la guía, según corresponda.
- Permitir abrir el contenido con los controles existentes. Emitir o Ver yo requieren una pulsación explícita; el modelo no ejecuta acciones de reproducción.

No responder con conocimiento del modelo sobre argumentos, actores o eventos si no constan en los datos locales. No garantizar que una fuente funcione por aparecer en la guía. No abrir vídeo para contestar.

## 3. Experiencia de configuración

### Primer acceso al chat

El Asistente se sitúa debajo de Tu emisión en la columna derecha, sin alterar las pestañas de la biblioteca. El chat abre directamente en Búsqueda básica, con ejemplos y un botón Elegir IA. No mostrar una pantalla de registro obligatoria.

Opciones de configuración: Búsqueda básica, Usar IA de Chrome y Conectar Gemini. Conservar la elección; no cambiar silenciosamente de un modo local a Gemini.

### IA de Chrome

- Detectar la API y comprobar disponibilidad con las mismas opciones e idioma que tendrá la sesión.
- Estados: no compatible, disponible para descargar, descargando, listo y error.
- Ofrecer Activar IA de Chrome mediante una acción del usuario; mostrar progreso si Chrome descarga el modelo.
- Si no puede usarse, explicar el motivo conocido y permitir seguir con Búsqueda básica o configurar Gemini.
- Crear la sesión bajo demanda; limitar contexto y destruirla al cerrar/desactivar el asistente para permitir liberar recursos.
- No solicitar claves ni implementar un inicio de sesión con Google para este modo.

### Gemini

1. Pulsar Conectar Gemini: explicación breve de qué texto se envía y botón Obtener mi clave.
2. Abrir https://aistudio.google.com/apikey en el navegador. Allí el usuario entra con Google y acepta las condiciones. Google puede preparar una clave/proyecto para usuarios nuevos; cuentas existentes o gestionadas pueden necesitar pasos adicionales.
3. Volver a Localcast, pegar la clave en un campo oculto y pulsar Comprobar y guardar.
4. Realizar una petición mínima explícita de validación; guardar solo tras respuesta válida. Mostrar Gemini conectado.

Incluir ayuda corta junto al campo, enlace a cuotas y acciones Sustituir clave y Desconectar. No prometer dos clics exactos: los pasos de Google dependen de la cuenta. No leer automáticamente el portapapeles, automatizar AI Studio ni pedir permisos para administrar proyectos Cloud.

Explicar que gratuito significa sujeto a modelos/cuotas disponibles. Localcast no activa facturación ni puede garantizar coste cero si el usuario conecta una clave de un proyecto con facturación habilitada.

## 4. Arquitectura y contratos

Flujo común: pregunta → interpretación → validación del servidor → consulta de solo lectura → respuesta y tarjetas verificadas.

Crear contratos compartidos para modo, intención, filtros, intervalo temporal, aclaración, error y respuesta. Intenciones iniciales: buscar catálogo, consultar serie, contar catálogo, listar favoritos y buscar guía. Usar una unión discriminada con campos permitidos y límites explícitos, validada en ejecución además de TypeScript.

Las tres estrategias generan la misma intención:

- Básica: reglas de español, normalización, sinónimos, fechas y búsqueda textual. No simular una comprensión abierta; ante una consulta desconocida, mostrar ayuda y ofrecer búsqueda por título.
- Chrome: adapta LanguageModel en el frontend para producir la intención. El backend la trata como entrada no confiable y revalida permisos, filtros e identificadores.
- Gemini: adapta la API en el backend; recibe la pregunta y contexto mínimo de la conversación, solicita una intención estructurada y la valida antes de consultar datos.

Los proveedores no reciben el catálogo completo ni la EPG completa. Mantener referencia local de resultados previos para preguntas como «¿y la segunda temporada?». Enviar solo los nombres públicos imprescindibles cuando haga falta resolver referencias. Una salida JSON válida no garantiza que la intención sea correcta.

Construir las respuestas con plantillas y datos locales en esta versión. SQL calcula conteos sobre todos los registros pertinentes, no sobre una página de resultados. Sin SQL, comandos, URLs, herramientas arbitrarias ni búsquedas web generadas por el modelo.

## 5. Catálogo y guía

Reutilizar Catalog, SQLite/FTS5, favoritos y estructura de series. Aplicar hideAdult a consultas, conteos, candidatos y tarjetas, antes de devolver cualquier resultado.

Separar el acceso al proveedor de la consulta del asistente. La integración actual de catchup.ts se centra en archivo y usa cachés en memoria; no basta para prometer una guía completa de emisión actual/futura.

Antes de elegir endpoints nuevos, comprobar con documentación y muestras saneadas qué acciones devuelve realmente el proveedor, su cobertura y su ventana temporal. Cualquier comprobación real será solo de metadatos y sin imprimir credenciales; las pruebas automatizadas usarán proveedor simulado.

Crear almacén EPG persistente con canal local, identificador de proveedor/catálogo no secreto, título, descripción limitada, inicio/fin Unix, zona horaria, marca de archivo, fecha de descarga y cobertura. Índices por canal/intervalo y texto. Migraciones versionadas y limpieza acotada de datos antiguos.

Primera versión: Actualizar guía explícito, con progreso/cancelación, peticiones deduplicadas y concurrencia inicial máxima de dos. No descargar toda la guía al preguntar ni al abrir el chat. Limitar tiempos, bytes y tamaño total almacenado; decidir valores finales tras medir una muestra. Guardar fecha de actualización y errores parciales por canal; conservar la última copia válida si falla una actualización.

Invalidar o separar por lista/proveedor al importar otro catálogo y descartar respuestas de trabajos anteriores. Una guía parcial no permite concluir «no lo emiten»: responder «no aparece en la guía disponible». Revalidar archivo y retención con las reglas actuales de Catch up al ofrecer reproducción.

## 6. API local y protección de credenciales

Rutas propuestas, todas en la administración por loopback:

- GET /api/assistant/status: modo, configuración no secreta y cobertura/fecha de EPG.
- POST /api/assistant/settings: cambiar modo y preferencias.
- POST /api/assistant/gemini/connect: validar y guardar clave; nunca devolverla.
- POST /api/assistant/gemini/disconnect: borrar la clave guardada.
- POST /api/assistant/query: pregunta para modo básico/Gemini.
- POST /api/assistant/resolve: intención procedente de Chrome para validación y consulta local.
- POST /api/assistant/guide/refresh: actualización explícita y acotada de EPG.

Reutilizar validación de origen y X-Localcast-Token en POST. Nada de estas rutas se expone al servidor de espectadores. Separar preferencias no secretas de credenciales.

En Windows, cifrar la clave mediante DPAPI CurrentUser con un auxiliar local de mínimo alcance y sin UAC. Pasar secretos por entrada estándar, nunca argumentos de proceso, variables impresas o registros; guardar únicamente el blob cifrado bajo DATA, con reemplazo atómico. No usar localStorage ni settings.json para la clave. Si el perfil cambia o falla el descifrado, pedir reconectar. Comprobar empaquetado y desinstalación del blob; no incluirlo en el EXE ni Git.

El backend es el único que utiliza la clave. No enviarla a Chrome, bootstrap, SSE, errores ni diagnósticos. Enviar a Gemini únicamente texto necesario, nunca enlaces privados del M3U, credenciales del proveedor o información de cuenta. Limitar y sanear la pregunta/contexto antes de enviarlos; advertir que el texto escrito por el usuario sí saldrá del equipo en este modo.

## 7. Límites y errores

Valores iniciales ajustables durante validación: pregunta de 2.000 caracteres, seis turnos cortos como máximo, diez tarjetas por página, una inferencia simultánea por sesión y timeout externo de 20 segundos. Cancelar cuando el usuario lo solicite; evitar resultados obsoletos al cambiar modo/lista o cerrar el chat.

Gemini: seleccionar un modelo rápido compatible con salida estructurada y nivel gratuito en el momento de implementación. Mantener el identificador configurable, comprobar disponibilidad y no saltar automáticamente a un modelo de pago. Una clave válida no demuestra que exista cuota.

Distinguir clave inválida, permisos, cuota agotada/429, red, timeout, modelo no disponible y respuesta malformada. No hacer bucles de reintentos; respetar Retry-After y ofrecer búsqueda básica. Cancelar una petición no garantiza que el proveedor no haya contabilizado el trabajo ya realizado.

Tratar nombres y descripciones como texto no confiable, sin interpretar HTML ni instrucciones incrustadas. No guardar conversación por defecto. Diagnósticos limitados a tiempos, modo y códigos saneados, sin preguntas, claves ni URLs privadas.

## 8. Archivos previstos

- packages/shared/src/assistant.ts y exportación en index.ts: contratos.
- packages/catalog/src/index.ts: consultas específicas de búsqueda/conteos, preservando filtros.
- apps/server/src/assistant/: servicio, interpretación básica, adaptador Gemini y almacén de credenciales.
- apps/server/src/guide/: adaptación del proveedor y almacén EPG; extraer código común de catchup.ts sin cambiar su comportamiento público.
- apps/server/src/index.ts: rutas, cancelación y cierre de tareas.
- apps/web/src/components/AssistantPanel.tsx y AssistantSettings.tsx: chat y asistente de conexión.
- apps/web/src/lib/assistant-chrome.ts y api.ts: adaptación del navegador y peticiones locales.
- apps/web/src/App.tsx y estilos: acceso, accesibilidad y diseño adaptable.
- windows/: auxiliar de protección de credenciales y su inclusión en scripts de empaquetado.
- tests/: consultas, guía, credenciales, proveedores y flujos de navegador.

Son ubicaciones propuestas: ajustar al código al implementar, sin concentrar toda la lógica nueva en index.ts.

## 9. Fases y puertas de validación

### Fase 1 — Contratos y búsqueda básica

Crear servicio de solo lectura y corpus de al menos 40 consultas en español: títulos, conteos, series, fechas, ambigüedad, errores y datos ausentes. Añadir chat funcional en modo básico. La búsqueda convencional y reproducción deben seguir funcionando.

Salida: corpus con resultados esperados, contratos y chat sin dependencias externas. Todas las cifras e identificadores deben corresponder a consultas reales.

### Fase 2 — Guía consultable

Comprobar cobertura del proveedor, separar datos actuales/futuros de archivo y añadir almacenamiento persistente, actualización manual e índices. Incluir fecha/cobertura en las respuestas.

Salida: preguntas de emisión actual y próxima sobre EPG sintética; límites exactos de inicio/fin, cambio horario Europe/Madrid, cobertura parcial, datos antiguos, cambio de lista y actualización fallida conservando datos.

### Fase 3 — IA de Chrome

Realizar primero una prueba real mínima en Chrome compatible con español. Adaptar disponibilidad, descarga, intención estructurada, cancelación y cierre de sesiones. No hacer depender las pruebas de Edge de una API exclusiva de Chrome.

Salida: flujo automatizado con adaptador simulado y comprobación manual documentada en Chrome real. Medir acierto sobre el corpus, latencia en frío/caliente y recursos mientras FFmpeg reproduce una fuente sintética. Si el soporte no es suficiente, conservar el modo deshabilitado con explicación.

### Fase 4 — Conexión Gemini

Añadir DPAPI y asistente Obtener clave → Pegar → Comprobar y guardar. Integrar interpretación estructurada, límites, cambio de clave y desconexión. No exigir cuenta propia de Localcast.

Salida: API simulada para claves inválidas, errores 429/5xx, red, timeout y JSON incorrecto; comprobar cifrado persistente, ausencia de secretos y que solo este modo envía preguntas al servicio externo. Una comprobación real requiere una clave facilitada/configurada por el usuario, nunca incluida en pruebas.

### Fase 5 — Integración y entrega

Pulir ayuda, estados vacíos, teclado/foco, móvil de 320 px y compatibilidad de navegación. Actualizar README, documentación de datos/red y CONTEXTO_AGENTE con el estado realmente implementado.

Ejecutar npm run check, pruebas selectivas de cada módulo y pruebas de navegador aisladas; ampliar la regresión cuando cambien contratos existentes. Validar construcción con npm run build. Revisar diffs y que el empaquetado no incorpore credenciales ni datos personales.

No generar EXE ni reiniciar la aplicación del usuario sin una petición posterior. Usar proveedores/vídeos sintéticos en pruebas y no modificar el firewall real.

## 10. Criterios globales de entrega

- Sin configuración, el usuario puede consultar el catálogo mediante búsqueda básica.
- Fallar Chrome o Gemini no impide buscar, reproducir ni emitir.
- Ninguna inferencia abre vídeo, inicia emisión o cambia ajustes.
- Ningún resultado elude el filtro de adultos ni la lista activa.
- Conteos, horarios e identificadores proceden del servidor, nunca de una afirmación del modelo.
- Se distingue ausencia de coincidencias de falta de cobertura/datos.
- Gemini solo recibe preguntas tras elección expresa de ese modo; no hay cambio automático a nube.
- La clave persiste cifrada y no es recuperable desde las respuestas de la API local.
- Las mediciones informan equipo, navegador, modelo y condiciones; no se prometen segundos ni consumo sin evidencia.

## Referencias para la implementación

- Chrome Prompt API: https://developer.chrome.com/docs/ai/prompt-api
- Chrome: requisitos, idiomas y disponibilidad: https://developer.chrome.com/docs/ai/get-started
- Gemini: claves y proyectos: https://ai.google.dev/gemini-api/docs/api-key
- Gemini: cuotas: https://ai.google.dev/gemini-api/docs/rate-limits
- Gemini: precios/modelos: https://ai.google.dev/gemini-api/docs/pricing
- Gemini: OAuth, reservado para una fase posterior: https://ai.google.dev/gemini-api/docs/oauth

Verificar estas capacidades al implementar: versiones de navegador, modelos, cuotas y condiciones pueden cambiar.

## Estado de la implementación y validación

Implementados los modos básico, Chrome y Gemini; chat bajo Tu emisión, consultas de catálogo, notas explícitas del proveedor, guía persistente con actualización manual, conexión de clave protegida y búsqueda opcional de una nota IMDb mediante Google. El comportamiento final y sus límites están en [ASISTENTE.md](ASISTENTE.md).

Validación: tipos y compilación correctos, **71 pruebas generales** y **7 pruebas de navegador relevantes para el buscador, biblioteca, filtros y asistente** correctas, incluyendo reproducción/emisión sintéticas, Catch up, filtros, biblioteca, chat a 320 px, configuración de Gemini y adaptación de Chrome. El corpus de interpretación incluye más de 40 expresiones en español. DPAPI se comprobó con cifrado/descifrado real de un secreto sintético en Windows.

La comprobación de Chrome real (156.0.8078.74, perfil automatizado) expuso LanguageModel, pero devolvió unavailable para español: no se descargó ningún modelo ni se midió inferencia real. Activación, interpretación y cancelación están comprobadas con un adaptador simulado. Gemini y Google Search están comprobados con respuestas simuladas, incluida cuota y verificación de citas; falta validación real con la clave que configure el usuario. No se afirma precisión ni latencia de modelos reales.

Ajustes de alcance de esta primera versión: reglas básicas deliberadamente acotadas; comparación de notas sobre hasta 25 candidatos con aviso de muestra parcial; guía manual de hasta 40 canales por operación; resultados web solo en memoria del turno, sin caché persistente. DPAPI se ejecuta mediante un proceso PowerShell breve y oculto desde el backend, por lo que no requiere añadir un auxiliar separado al empaquetado. La configuración no requiere OAuth.

Código fuente y dist actualizados. No se ha regenerado el EXE ni reiniciado la aplicación habitual, ni usado vídeo del proveedor real para estas pruebas.

## 11. Consultas de valoraciones: decisión y comprobación del proveedor

Actualización del 3 de noviembre de 2026. Esta sección precisa el alcance anterior: consultar o actualizar valoraciones y metadatos adicionales únicamente cuando la pregunta lo solicite explícitamente. No enriquecer el catálogo al arrancar, importar, abrir una tarjeta o hacer una búsqueda normal. Una petición explícita permite resolver sus datos necesarios, con límites y reutilización de la copia local; no requiere otra confirmación por cada llamada.

Orden de resolución: datos ya guardados → API del proveedor cuando falten → fuente externa solo si el usuario solicita explícitamente esa fuente o información externa. Una nota solicitada sin fuente se resuelve con la del proveedor; no activa OMDb, IMDb, TMDB ni búsquedas web. «Busca Matrix» no consulta valoraciones; «películas con más de un 7» sí solicita valoraciones del proveedor. «Nota en IMDb» requiere una fuente identificada de IMDb; no sustituirla silenciosamente por otra. Si no existe conexión con esa fuente, explicar la limitación y ofrecer la nota del proveedor.

Comprobación real realizada mediante JSON, sin abrir vídeo, modificar datos de usuario ni imprimir enlaces o credenciales:

- El catálogo SQLite actual no tiene columnas de valoración. El importador M3U y los contratos actuales tampoco conservan estos campos.
- get_series devolvió 4.889 entradas: todas con rating no vacío. La primera muestra tenía rating='8' y rating_5based='4'; get_series_info confirmó esos campos para esa muestra.
- get_vod_streams devolvió 14.671 entradas: todas con rating no vacío, pero las tres primeras muestras tenían rating='0' y rating_5based=0. Un campo presente no demuestra una valoración útil.
- get_vod_info de una película devolvió campos de sinopsis, género, reparto, dirección, fecha y rating; en esa muestra rating estaba vacío. No se comprobó la cobertura de cada campo en todo el catálogo.
- La presencia de tmdb_id en respuestas no acredita el origen de rating. No etiquetar esas notas como IMDb ni TMDB. Mostrar «Valoración del proveedor», conservando valor original y escala cuando esté confirmada. Ceros, cadenas vacías y valores inválidos no se interpretan automáticamente como valoraciones reales; definir disponibilidad con muestras y reglas explícitas.

Añadir a la fase de metadatos un adaptador del proveedor y almacenamiento de notas con procedencia, escala, fecha y estado de disponibilidad. Vincular por identificador de proveedor y catálogo, no solo por título. Las series locales se agrupan por nombre mientras la API usa series_id: resolver y comprobar esa correspondencia, desambiguando si hace falta. No usar identificadores de episodio como identificadores de serie.

Las listas del proveedor pueden contener miles de entradas: si no hay endpoint de búsqueda puntual adecuado, una pregunta explícita puede necesitar una descarga de listado para resolver identificadores o valoraciones. Deduplicar esa petición, guardar solo campos necesarios, respetar límites y no repetirla por cada candidato o pregunta. No prometer que las recomendaciones cubren toda la biblioteca si los metadatos son parciales.

Validación adicional: búsqueda normal sin tráfico de metadatos; pregunta explícita con consulta acotada; repetición con caché sin otra descarga; cero/vacío sin nota inventada; notas del proveedor sin etiqueta IMDb; petición de IMDb sin proveedor externo configurado; lista cambiada invalidando asociaciones; instrucciones incrustadas sin activar consultas externas.

## 12. Alcance restringido, brevedad y ubicación del chat

Decisión del usuario: ambos modos de IA se limitan a Localcast: catálogo, películas/series, fichas y valoraciones solicitadas, canales/EPG, favoritos y ayuda sobre funciones reales de la aplicación. Ante consultas ajenas responder brevemente «Solo puedo ayudarte con el catálogo, la programación y el uso de Localcast». Esta limitación también se aplica al modo básico.

Aplicar instrucciones de sistema y una lista de intenciones permitidas validada en el backend. Una instrucción al modelo no es una barrera suficiente: rechazar operaciones desconocidas, no proporcionar ejecución de código ni acceso arbitrario a red/archivos, y validar las respuestas. La interpretación fuera de tema puede consumir una llamada, pero no habilita acciones. No prometer inmunidad absoluta a desvíos conversacionales; probarlos y limitar su efecto.

Respuestas: una a tres frases y objetivo máximo de 60 palabras, excluyendo tarjetas y referencias exigidas por la fuente. Un máximo inicial de cinco tarjetas visibles, con Ver más. Solicitar respuestas cortas y limitar tokens de salida de cada adaptador sin truncar JSON ni citas; validar completitud y usar respuesta controlada ante fallos. No mostrar razonamiento interno. Para ayuda más extensa, ofrecer un enlace a documentación en lugar de alargar la conversación.

Ubicación definitiva: columna derecha, debajo de Tu emisión, integrado en el diseño existente; sustituye la propuesta de un acceso separado como ubicación principal. Extraer un contenedor de columna derecha para emisión y chat: la emisión actual tiene reglas de altura/scroll que deben ajustarse para que no desplace el chat fuera de alcance. Mantener controles de emisión accesibles, chat plegable, historial con scroll propio y entrada visible. Al expandir controles o con poca altura, permitir scroll de columna sin superponer controles. En pantallas estrechas, mantener orden emisión → chat y panel plegable sin desbordamiento horizontal. Probar teclado, foco, 320 px y emisión activa.

## 13. Consulta opcional de valoraciones mediante Google Search

Es posible usar Gemini API con la herramienta google_search para una petición explícita como «Busca en Google la nota IMDb de esta película», sin configurar una API de IMDb/OMDb. Esta es una excepción acotada a la política general sin búsquedas web, no un buscador general del asistente. Mantenerla desactivada para cualquier otra consulta.

El modelo local de Chrome no incluye por sí mismo acceso a Google Search. En modo Chrome, ofrecer configurar/usar Gemini para esta función, sin cambiar a nube silenciosamente; si no está conectado, mostrar la limitación. No automatizar el panel de Gemini de Chrome ni extraer resultados de Google mediante scraping como sustituto.

Implementar como operación separada de servidor, nunca entregar google_search al intérprete general. Autorizar únicamente tras una intención explícita de consulta externa, vinculada a una película o serie identificada y visible del catálogo. Construir consulta acotada con título, año, tipo y fuente solicitada; sin datos privados. Una petición puede generar varias búsquedas del proveedor: limitar llamadas desde Localcast no garantiza una sola búsqueda facturable.

Mostrar únicamente una nota respaldada por las fuentes devueltas para la obra correcta, con enlace, origen y fecha de consulta. Si no se puede verificar, responder «No he podido confirmar esa valoración». No utilizar memoria del modelo como nota actual ni presentar un resultado de otra fuente como IMDb. Conservar los elementos de atribución y sugerencias de búsqueda que exijan las condiciones de Google; su presentación obligatoria puede ocupar más espacio que el texto breve.

Antes de activar la operación, verificar disponibilidad, cuotas y facturación de grounding para el modelo/proyecto seleccionado. No asumir que tener Gemini gratuito incluye búsquedas gratuitas. Ante función no habilitada, cuota o presupuesto insuficiente, informar sin cambiar de modelo/plan ni activar facturación. Cachear resultados verificables respetando condiciones de fuente y fecha; no volver a consultar si la copia sigue vigente salvo petición explícita de actualización.

Añadir pruebas de rechazo fuera de tema y de instrucciones incrustadas; brevedad; ausencia de búsquedas externas ante consultas normales o notas del proveedor; grounding solo para la petición explícita y obra correcta; citas ausentes/incorrectas; fallos de cuota; modo Chrome sin conexión a Gemini; ubicación y scroll del chat durante reproducción.

Referencia de búsqueda: https://ai.google.dev/gemini-api/docs/google-search

Actualización del buscador: coincidencias textuales primero y relaciones después, sin duplicar IDs y con paginación compartida. Diccionario local de 179 familias/620 variantes y erratas acotadas con vocabulario visible del catálogo; no implica descargar EPG ni metadatos. Configuración de Gemini ahora automática por defecto: lista de modelos de la clave, candidatos con nivel gratuito verificado ordenados por capacidad y prueba mínima antes de guardar. Ver BIBLIOTECA.md y ASISTENTE.md para ejemplos, límites y facturación del proyecto.
