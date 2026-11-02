# Plan de implementación: emisor de vídeo en red local

Estado: aplicación implementada en esta carpeta. Consulta `README.md` para abrirla y `docs/VALIDACION.md` para las comprobaciones realizadas y las pendientes en la red real.

Actualización de alcance: el usuario ha solicitado compatibilidad con todos los perfiles de Windows y con Hamachi. `docs/REDES.md` y `README.md` describen el funcionamiento vigente: emisión simultánea por las interfaces seleccionadas, regla temporal con perfil Any y comprobación de la subred de cada conexión. Esto sustituye las restricciones a un único perfil Privado y una sola interfaz del diseño inicial que se conserva a continuación como referencia.

## 1. Objetivo y alcance

Crear una aplicación para Windows que lea `DiroG_playlist.m3u`, permita buscar y seleccionar contenido y lo retransmita a los dispositivos de la red local. El ordenador recibirá y procesará el contenido en segundo plano, sin abrir un reproductor ni emitir sonido.

Habrá una única emisión compartida. El administrador decidirá qué se emite; los espectadores verán ese contenido desde una URL fija y podrán recibir calidades diferentes. No podrán elegir otro contenido, controlar la emisión ni acceder a los enlaces originales.

La aplicación no se publicará en Internet. No se configurarán redirecciones de puertos, UPnP, túneles ni servicios de alojamiento. El servidor sí necesitará conectarse a Internet para recibir las fuentes originales.

No habrá grabación permanente, historial reproducible ni descarga anticipada del catálogo. HLS utilizará un conjunto limitado de fragmentos temporales que se eliminarán continuamente.

## 2. Tecnologías y componentes

| Componente                     | Tecnología propuesta           | Responsabilidad                               |
| ------------------------------ | ------------------------------ | --------------------------------------------- |
| Panel y página de espectadores | React + TypeScript             | Catálogo, control y reproducción              |
| Servidor local                 | Node.js + TypeScript           | API, catálogo, sesiones y control de procesos |
| Catálogo                       | SQLite con FTS5                | Indexación, grupos, favoritos y búsquedas     |
| Motor audiovisual              | FFmpeg y FFprobe               | Sondeo, recepción, conversión y salida HLS    |
| Reproductor                    | hls.js y HLS nativo compatible | Reproducción y adaptación de calidad          |
| Lanzador                       | PowerShell sin elevación       | Arranque coordinado y apertura del panel      |
| Auxiliar del firewall          | Proceso PowerShell elevado     | Gestión limitada de la regla de emisión       |

Todo el software previsto puede utilizarse sin pagar suscripciones. La capacidad dependerá del equipo, de la fuente y de la red local.

Se utilizará una versión LTS de Node.js compatible con la biblioteca SQLite seleccionada. Las versiones se fijarán al comenzar la implementación. Se comprobará que FTS5 está disponible en la distribución elegida.

## 3. Arquitectura de acceso

Se crearán dos puntos de acceso independientes dentro del servidor:

- Administración: `http://127.0.0.1:3000`, disponible únicamente en el propio ordenador.
- Espectadores: `http://IP_LOCAL:3001/ver`, disponible en la interfaz de red seleccionada y únicamente durante la emisión.

Los puertos son valores iniciales propuestos; se comprobará su disponibilidad antes de fijarlos. El auxiliar solo podrá gestionar el puerto de emisión acordado, no puertos enviados libremente por la interfaz.

El punto de acceso de espectadores solo expondrá la página de reproducción, los eventos de estado y los recursos HLS. No incluirá rutas de administración, catálogo completo, archivos originales ni operaciones del firewall.

La primera versión utilizará IPv4 y una única interfaz local elegida. No escuchará en todas las interfaces ni añadirá acceso IPv6 implícito. Se recomendará reservar la IP del ordenador en el router para mantener estable la URL.

## 4. Arranque con un clic y permisos separados

Un acceso directo ejecutará el lanzador con los permisos normales del usuario. El lanzador iniciará el servidor normal y solicitará a Windows la elevación del auxiliar del firewall.

Con UAC habilitado y su configuración habitual, Windows mostrará un aviso en cada apertura de la aplicación. Un usuario estándar necesitará credenciales de administrador. No se almacenarán contraseñas ni se instalará una tarea para evitar el aviso.

El proceso elevado no iniciará Node.js, FFmpeg ni el navegador. Esos componentes procederán del lanzador sin elevación y conservarán permisos normales. Los procesos auxiliares se abrirán sin ventanas de consola visibles.

Después de la comprobación inicial se abrirá el panel. Si el usuario rechaza la elevación, podrá consultar el catálogo, pero la emisión hacia la red quedará deshabilitada. No se repetirá automáticamente la solicitud.

El auxiliar permanecerá activo durante la sesión de la aplicación. Detener y volver a iniciar una emisión en esa misma sesión no requerirá otra elevación. Cerrar y abrir la aplicación comenzará una sesión nueva.

El auxiliar será local y temporal: no será un servicio remoto ni un servicio permanente de Windows.

## 5. Comunicación con el auxiliar y ciclo del firewall

El servidor y el auxiliar se comunicarán mediante una canalización con nombre de Windows, restringida a las identidades necesarias. Se verificará que ambos pertenecen a la misma sesión de la aplicación, incluso si la elevación utiliza otra cuenta administradora.

El protocolo solo permitirá consultar el estado, habilitar la regla de emisión, retirarla y finalizar el auxiliar. No aceptará comandos de PowerShell, rutas de ejecutables ni nombres de reglas arbitrarios. Las credenciales de sesión no aparecerán en URLs, argumentos visibles ni registros.

La regla tendrá un identificador propio y predecible para poder recuperarla después de un cierre anómalo. Estará limitada a:

- Tráfico entrante TCP en el puerto de emisión.
- Perfil de Windows Privado.
- Interfaz y dirección IPv4 seleccionadas.
- Rango IPv4 de la red local seleccionada.
- Ejecutable del servidor, cuando la configuración permita aplicar esta condición.

No se cambiará automáticamente una red de Pública a Privada. Si la interfaz seleccionada no cumple el perfil acordado, el panel explicará por qué no puede iniciar la emisión.

Antes de emitir se revisarán reglas existentes que puedan permitir un acceso más amplio al mismo servidor. Añadir una regla restringida no anula otras reglas permisivas. Si hay un conflicto que impida cumplir el aislamiento, se impedirá iniciar la emisión y se indicará la regla que debe revisarse, sin modificar reglas ajenas automáticamente.

La implementación revisada distingue reglas de paquetes de Windows y reglas que sí afectan a Node.js en el perfil Privado. Añade una segunda regla propia de bloqueo en perfiles Público y Dominio, restringida al mismo ejecutable, puerto, IP e interfaz. De este modo una autorización pública preexistente no obliga a modificar reglas ajenas. Las dos reglas se crean como una operación con recuperación ante fallo parcial y se retiran juntas al terminar.

| Situación                               | Comportamiento previsto                                                                         |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Aplicación abierta, sin emitir          | Panel local activo; sin escucha para espectadores ni permiso de emisión activo                  |
| Iniciar emisión                         | Preparar entrada y salida, habilitar acceso y confirmar estado antes de anunciar disponibilidad |
| Cambiar contenido                       | Mantener el acceso mientras se sustituye la fuente                                              |
| Detener o terminar el contenido         | Cerrar conexiones de espectadores, detener FFmpeg y retirar la regla                            |
| Recuperación breve de la fuente         | Mostrar reconexión con un tiempo máximo definido                                                |
| Fallo definitivo de la fuente           | Detener emisión y retirar la regla                                                              |
| Cierre o fallo del servidor             | El auxiliar detecta la terminación y retira la regla                                            |
| Fallo del auxiliar                      | El servidor cierra el acceso de espectadores y detiene la emisión                               |
| Reapertura después de un cierre anómalo | Comprobar y limpiar la regla propia antes de permitir otra emisión                              |

Cerrar la emisión también cerrará las conexiones activas; retirar una regla por sí solo no sustituye esa operación.

Limitación: si el auxiliar se termina por la fuerza o el ordenador pierde alimentación, no se puede garantizar que se ejecute la retirada de una regla persistente. Si desaparecen ambos procesos, no quedará el servidor de emisión escuchando; al siguiente arranque autorizado se limpiará la regla pendiente antes de volver a emitir. El panel deberá distinguir entre emisión detenida y retirada del firewall confirmada.

## 6. Catálogo e interfaz

El archivo observado contiene 159.892 entradas y 77 grupos. Estas cantidades son una referencia del archivo actual, no un límite del sistema.

El importador leerá el M3U de forma secuencial, conservará la codificación y recogerá nombre, grupo, logotipo y atributos adicionales disponibles. Los enlaces se guardarán únicamente en el almacenamiento del servidor.

No se abrirán enlaces durante la importación. Las entradas incorrectas se contabilizarán sin impedir la carga del resto. Los identificadores serán estables para mantener favoritos al actualizar la lista; no se eliminarán automáticamente duplicados que puedan representar alternativas distintas.

SQLite incluirá un índice de búsqueda de texto. La API ofrecerá filtros por grupo, búsqueda tolerante a mayúsculas y acentos y resultados paginados. El navegador no recibirá toda la lista de una vez.

El panel incluirá buscador, grupos, favoritos, contenido seleccionado, contenido en emisión, botones de inicio y detención, estado del auxiliar, estado de la regla y errores comprensibles. Una selección iniciará o cambiará la emisión; pulsaciones rápidas se resolverán a favor de la última selección y no crearán varias emisiones simultáneas.

La API local validará el origen de las peticiones y utilizará una credencial de sesión para las acciones de control. Los nombres y metadatos del M3U se tratarán como datos, sin ejecutar HTML ni comandos.

Los logotipos serán opcionales y de carga diferida. Un fallo de logotipo no afectará al catálogo ni a la emisión.

## 7. Recepción y tratamiento del contenido

Al seleccionar contenido se realizará un sondeo breve y limitado con FFprobe para identificar pistas, códecs, resolución, frecuencia de imagen y características relevantes. Ese sondeo finalizará antes de iniciar FFmpeg; no se realizarán sondeos por espectador.

FFmpeg mantendrá una única ingesta lógica compartida. En una fuente HLS esto puede implicar varias peticiones HTTP a listas y fragmentos; el objetivo es evitar que cada espectador abra una ingesta adicional del origen.

Los ejecutables se invocarán con argumentos estructurados, sin construir comandos de shell con los datos del M3U. Se validarán los protocolos y se limitarán los accesos de FFmpeg a los necesarios para las fuentes admitidas. Los registros ocultarán credenciales y parámetros sensibles de las URLs.

Para películas y episodios, el servidor leerá el contenido a velocidad de reproducción y lo presentará como una emisión común. Quien entre después se incorporará al directo; no comenzará una sesión desde el principio ni podrá desplazarse por toda la película.

La detección de contenido en directo o bajo demanda no dependerá únicamente de la extensión del enlace. Se combinarán los metadatos disponibles y el sondeo, con una opción de corrección si es necesaria.

Al cambiar de contenido se cancelará la preparación anterior y se detendrá la entrada antigua antes de abrir la siguiente. Cada emisión tendrá su propia versión de recursos HLS para evitar mezclar fragmentos del contenido anterior. Se comunicará el cambio a los reproductores para que recarguen la nueva emisión.

Los reintentos tendrán límite y espera progresiva. No se crearán procesos de FFmpeg por cada intento sin cerrar los anteriores. Cuando termine un contenido bajo demanda, la emisión se detendrá; no se repetirá automáticamente salvo que se añada expresamente esa función.

## 8. Calidad y adaptación

Antes de fijar las calidades se comprobarán CPU, GPU y codificadores disponibles. Se probará una muestra representativa con autorización de implementación, sin recorrer todo el catálogo ni probar enlaces masivamente.

Se distinguirán dos modos:

1. Retransmisión compatible sin recodificar: menor consumo y conservación del vídeo original, pero sin generar por sí sola calidades adicionales.
2. Emisión adaptativa: generación de varias versiones alineadas para que el reproductor pueda cambiar entre ellas.

Para cumplir el objetivo de calidad automática se implementará el segundo modo. Se valorarán 1080p, 720p y 480p según la fuente y el equipo, sin ampliar artificialmente la resolución ni aumentar fotogramas para aparentar más calidad. H.264 y AAC serán la base inicial de compatibilidad que se validará con los dispositivos reales.

Se aprovechará la GPU si está disponible y ofrece estabilidad y calidad adecuadas. Si el equipo no puede sostener la combinación prevista, se ajustarán las variantes y se mostrará la limitación. No se prometerán tres calidades en cualquier ordenador.

Conservar la versión original dentro de una escalera adaptativa solo se hará si los códecs y la alineación permiten cambios correctos. No se mezclará sin comprobar una variante copiada con otras recodificadas. Las versiones recodificadas pueden introducir pérdida de calidad.

La salida tendrá una lista maestra HLS y variantes con segmentos y fotogramas clave alineados. Se ajustará la duración de los fragmentos y el búfer buscando estabilidad y un retardo moderado. Los fragmentos obsoletos se eliminarán y el espacio temporal tendrá un límite.

Cada variante se generará una vez para todos los espectadores. El coste de codificación no crecerá por cada cliente, aunque sí aumentarán el tráfico de red y el trabajo de servir datos.

## 9. Reproductor de espectadores

La URL fija abrirá una página sencilla con el reproductor, nombre del contenido y estado de la emisión. Incluirá selección automática y manual de calidad y mensajes de preparación, cambio, reconexión y fin.

Se utilizará hls.js cuando sea compatible y reproducción HLS nativa donde corresponda. Se activará adaptación de ancho de banda y, cuando proceda, límites relacionados con tamaño de reproducción y pérdida de fotogramas. Se comprobará la compatibilidad del códec antes de ofrecer una variante.

La selección automática mejorará la continuidad dentro de las capacidades disponibles; no garantiza que cualquier dispositivo pueda reproducir cualquier fuente. Se probará en los navegadores y dispositivos del usuario.

El navegador puede exigir una pulsación inicial para reproducir con sonido. La interfaz mostrará un botón de reproducción cuando sea necesario.

Los clientes seguirán los cambios del administrador mediante eventos enviados por el servidor y volverán a consultar el estado tras una reconexión. Compartirán el contenido, pero el búfer de cada dispositivo puede producir diferencias de varios segundos; no se implementará sincronización exacta entre pantallas.

## 10. Organización propuesta del proyecto

```text
apps/
  server/          API local, acceso de espectadores y coordinación
  web/             Panel y reproductor
packages/
  catalog/         Importación M3U, SQLite y búsquedas
  streaming/       FFprobe, FFmpeg, variantes y temporales
  shared/          Tipos y mensajes entre componentes
windows/
  launcher/        Inicio normal y acceso directo
  firewall/        Auxiliar elevado y protocolo restringido
data/              Base de datos y configuración local
runtime/           Fragmentos y registros con rotación
docs/              Instalación, uso y resolución de problemas
```

El M3U, la base de datos, las credenciales locales, los registros y los fragmentos no se incluirán en los recursos públicos ni se añadirán al control de versiones. La aplicación utilizará rutas absolutas resueltas desde su instalación para funcionar aunque el acceso directo se abra desde otra carpeta.

## 11. Fases de implementación y entregables

| Fase                      | Trabajo                                                             | Condición para darla por terminada                                          |
| ------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1. Base del proyecto      | Configuración, dependencias, estructura y comprobaciones de entorno | Compilación correcta y panel accesible solo por loopback                    |
| 2. Catálogo               | Importador, SQLite, búsqueda, grupos y favoritos                    | Lista importada sin abrir fuentes y navegación fluida                       |
| 3. Emisión básica         | Sondeo, FFmpeg, temporales y estados                                | Una selección produce una salida local y se detiene limpiamente             |
| 4. Lanzador y firewall    | UAC por apertura, auxiliar, comunicación y limpieza                 | Arranque único con permisos separados y ciclo de la regla validado          |
| 5. Acceso de espectadores | Servidor en la interfaz privada y página de reproducción            | Dos dispositivos reciben la misma ingesta y siguen los cambios              |
| 6. Calidad adaptativa     | Perfil según hardware, variantes y configuración del reproductor    | Varias calidades sostenibles y cambio automático comprobado                 |
| 7. Fallos y aislamiento   | Recuperación limitada, terminación cruzada y protección de rutas    | Fallos críticos detienen el acceso; administración inaccesible desde la LAN |
| 8. Entrega local          | Acceso directo, compilación de uso y documentación                  | Inicio y cierre repetibles sin herramientas de desarrollo abiertas          |

Durante las primeras pruebas la salida permanecerá en loopback. El acceso desde otros dispositivos se habilitará cuando el auxiliar y sus restricciones estén verificados. La calidad adaptativa forma parte de la entrega prevista, aunque se construirá después de validar la emisión básica.

## 12. Validación de aceptación

Se harán pruebas automatizadas donde aporten valor: lectura de M3U con entradas irregulares, búsqueda, cambios concurrentes de selección, transiciones de estado y validación del protocolo restringido del auxiliar.

La validación en Windows comprobará además:

- Inicio con usuario normal y elevación exclusiva del auxiliar.
- Rechazo de UAC sin iniciar emisión ni abrir el acceso de espectadores.
- Regla limitada al perfil, puerto, interfaz y subred seleccionados.
- Ausencia de cambios en reglas ajenas y detección de permisos existentes más amplios.
- Regla retirada y conexiones terminadas al detener, finalizar el contenido o salir.
- Limpieza después de un fallo del servidor y detención al perder el auxiliar.
- Recuperación de una regla pendiente después de un cierre forzado.
- Denegación de la emisión cuando el perfil seleccionado deja de ser Privado.
- Dos o más espectadores sin nuevas ingestas del origen por cliente.
- Cambios de contenido sin fragmentos antiguos mezclados ni procesos huérfanos.
- Adaptación de calidad al limitar la conexión de un cliente.
- Uso sostenido de CPU/GPU, memoria y espacio temporal dentro de los límites configurados.
- Imposibilidad de obtener enlaces originales o ejecutar acciones de administración desde el acceso de espectadores.

Se distinguirá la restricción configurada de la restricción comprobada: no se afirmará haber probado el bloqueo desde otra red si no se dispone de un dispositivo o entorno desde el que realizar esa prueba.

## 13. Resultado esperado

Una aplicación local con un acceso directo. Al abrirla, Windows solicita permisos para el auxiliar y el panel se abre con permisos normales. Seleccionar contenido inicia una emisión compartida; cambiar la selección cambia lo que ven todos. Cada espectador puede utilizar calidad automática o manual. Al detener o finalizar se cierra el acceso y se retira la regla propia del firewall.

Este documento conserva el diseño de referencia. La implementación local y su estado de verificación se describen en `README.md` y `docs/VALIDACION.md`.
