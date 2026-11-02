# Plan de IA local integrada

Fecha: 3 de noviembre de 2026. Rama: `ia_integrada`. Propuesta de arquitectura; todavía no se instala ni ejecuta ningún modelo.

## Viabilidad y alcance

Es viable un asistente de preguntas básicas en español, ejecutado en el ordenador servidor y limitado a los datos disponibles. No requiere entrenar un modelo con la lista ni enviar el catálogo a un servicio externo.

Primera versión: buscar títulos y canales, listar grupos y favoritos, contar contenidos, consultar temporadas/episodios y consultar programas archivados cuya guía esté guardada. Presentar resultados con tarjetas e identificadores locales verificables. No reproducir ni emitir automáticamente.

Ejemplos: «¿Tienes Matrix?», «¿Cuántas temporadas de esta serie hay?», «Muéstrame canales de deportes», «¿Qué programas de ayer tienes guardados de La 1?». La última pregunta depende de la guía disponible, su fecha y la retención del proveedor. Si falta información, indicarlo o pedir concretar.

## Base existente revisada

- `docs/CONTEXTO_AGENTE.md`: contexto y restricciones operativas del proyecto.
- `packages/catalog/src/index.ts`: SQLite, búsqueda FTS5 por nombre/grupo, biblioteca, series, temporadas, favoritos y filtro de adultos.
- `packages/catalog/src/m3u.ts` y `metadata.ts`: importación de nombres, grupos, logos y URLs privadas; inferencia de categoría, año y numeración de episodios. Lo inferido no equivale a metadatos editoriales confirmados.
- `apps/server/src/catchup.ts`: integración Xtream para canales con archivo y guía; sus cachés actuales son temporales en memoria. Consultar sus métodos puede provocar tráfico al proveedor.
- `packages/shared/src/index.ts`: separación entre Channel público y PrivateChannel con URL.
- `apps/server/src/index.ts`: administración por loopback y protección de POST mediante token local.

## Arquitectura propuesta

Panel React → POST local autenticado `/api/assistant/query` → interpretación local → consulta validada al catálogo o guía guardada → respuesta con resultados locales.

El modelo interpreta la pregunta en una estructura limitada (por ejemplo intención, texto, categoría, serie y fecha). El backend valida esa estructura y ejecuta funciones de lectura permitidas. No aceptar SQL generado, comandos, URLs ni llamadas arbitrarias. Reutilizar la búsqueda y añadir consultas específicas cuando haga falta; contar con SQL, sin pedir al modelo que cuente una muestra paginada.

La respuesta inicial se construye mediante plantillas sobre resultados reales. Una redacción libre posterior sería opcional, nunca la fuente de identificadores, cifras o disponibilidad. JSON válido limita el formato, pero no garantiza que la interpretación sea correcta.

No cargar el M3U completo en el contexto: recuperar pocos resultados, paginar y pedir aclaración ante títulos ambiguos. Sin base vectorial ni embeddings en la primera versión; valorar búsqueda semántica solo si las pruebas muestran una necesidad concreta.

## Modelo y recursos

Candidato para el prototipo: Qwen3-1.7B cuantizado aproximadamente a 4 bits, con razonamiento extendido desactivado, ejecutado por llama.cpp. Comparar un modelo de unos 3–4B solo si la precisión en español resulta insuficiente. Es una hipótesis que necesita medición en el equipo objetivo.

Presupuesto orientativo para 1–2B cuantizado: alrededor de 1–2 GB en disco y 2–4 GB de RAM para el proceso, según archivo, contexto y runtime. No son requisitos medidos. CPU como base; GPU opcional. Empezar con contexto corto, respuestas breves, una consulta simultánea y límite de hilos. Medir conjuntamente con FFmpeg: el vídeo tiene prioridad.

Para integración distribuible, preferir un runtime privado supervisado por Localcast, ligado exclusivamente a loopback, con acceso restringido a la instancia de la aplicación. Arranque bajo demanda y cierre al salir, incluyendo terminación del servidor. Descargar/instalar el modelo como componente opcional con versión, licencia y checksum comprobados, o permitir importación desde archivo. Evitar añadir gigabytes al EXE principal. Tras instalarlo, la inferencia puede funcionar sin conexión.

## Política de red y datos

El asistente no busca en la web ni consulta APIs externas de IA. Por defecto tampoco actualiza la API del proveedor: solo usa catálogo local y una futura copia persistente de metadatos ya obtenidos. Mostrar fecha de actualización y ausencia de guía. El arranque actual de Localcast puede actualizar el M3U y Catch up puede consultar al proveedor: esa conducta general es independiente del asistente y no equivale a un modo sin red de toda la aplicación.

Persistir, si se incorpora guía al asistente, únicamente campos necesarios y saneados, con origen, fecha y caducidad. Invalidar o separar datos por catálogo/proveedor al cambiar lista; revalidar retención al mostrar archivo disponible. No prometer datos actuales con una copia antigua. Mantener las actualizaciones en el flujo explícito existente, fuera de la interpretación del modelo.

No enviar al modelo URLs originales, claves, tokens, información de cuenta ni cabeceras privadas. Nombres y descripciones se tratan como datos no confiables, nunca como instrucciones. Aplicar el filtro +18 en todas las consultas, contadores y tarjetas, antes de construir la respuesta. Conversación efímera por defecto, límites de tamaño y cancelación; evitar registrar preguntas y contenido privado por rutina.

## Problemas previsibles

- Datos escasos: sin sinopsis o reparto no se pueden responder de forma fundada preguntas sobre argumentos, actores o recomendaciones por trama. La API actual no demuestra que existan esos datos para películas y series.
- Precisión: modelos pequeños confunden nombres, fechas e intenciones; devolver resultados verificados, desambiguar y responder «no consta» cuando corresponda.
- Rendimiento: inferencia compite con la reproducción y recodificación; medir RAM, CPU, latencia y continuidad del vídeo en el mismo equipo. No fijar promesas de segundos sin pruebas.
- Catálogos grandes: consultas globales de guía pueden ser costosas; indexar la copia local y limitar resultados, sin descargar toda la EPG ante cada pregunta.
- Distribución: tamaño del modelo, compatibilidad del runtime con Windows/CPU, licencias, actualizaciones y limpieza del proceso requieren trabajo adicional.
- Disponibilidad: tener un canal o un programa en los metadatos no garantiza que la fuente de vídeo funcione. No abrir vídeos para contestar.

## Fases y criterios de aceptación

1. Preparar un conjunto de preguntas reales en español con respuestas esperadas: búsqueda, temporadas, conteos, ambigüedad, datos ausentes, adultos ocultos y fechas Europe/Madrid. Usar datos sintéticos, sin fuentes reales.
2. Implementar servicio de consultas de solo lectura y respuestas por plantillas; sin modelo todavía. Contrastar conteos con SQLite y respetar el filtrado existente.
3. Probar modelo local y salida restringida al esquema de intenciones. Medir acierto, latencia en frío/caliente y pico de RAM; comprobar coexistencia con FFmpeg antes de decidir tamaño y límites.
4. Añadir panel de asistente, cancelación, estados de carga/error y tarjetas verificables. Sin modelo disponible, conservar la búsqueda convencional.
5. Incorporar guía persistente si se necesita, con caducidad e invalidación. Verificar ausencia de tráfico externo causado por preguntas, secretos ausentes del contexto y rechazo de instrucciones incrustadas en metadatos.
6. Resolver instalación opcional, supervisión y cierre del runtime. No generar EXE ni reiniciar la aplicación habitual durante esta planificación.

## Referencias técnicas

- Qwen3-1.7B y modos de ejecución: https://huggingface.co/Qwen/Qwen3-1.7B
- Servidor llama.cpp: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- Restricciones de salida y JSON Schema: https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md

Estas referencias respaldan capacidades del runtime/modelo, no el rendimiento ni la precisión dentro de Localcast.
