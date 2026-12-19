# Televisor 1.8.0: menú tipo Netflix/Movistar+ y guía de programación

Aprobado por el usuario el 29 de noviembre de 2026.

## Intención

Que la app del televisor se parezca a Netflix o Movistar+, orientada al deporte, y que cada canal diga qué se está emitiendo («de 13:00 a 14:00, el telediario»).

## Decisiones

- Menú en píldoras: **Fútbol**, **Calendario deportivo**, **Baloncesto**, **Deportes**, **Series**, **Cine** y **Más** (todos los canales, Favoritos, Mi PC, Cerrar sesión). Se abre en Fútbol.
- Fondo oscuro neutro; lo elegido, en píldora gris; el cursor, blanco con marco azul.
- Fútbol y Baloncesto combinan carpetas filtradas por nombre de la carpeta española de deportes con las carpetas propias del proveedor.
- **Guía** (`get_short_epg`): en el reproductor en directo (ahora, horario, avance, después) y bajo el título para el canal en el que se detiene el cursor. Como mucho dos consultas a la vez, con caché de 10 minutos.
- **Calendario:** agenda de hasta 24 canales deportivos principales (En directo, Hoy, Mañana, Próximos días); OK abre el canal.
- **Imágenes:** no se incluyen logotipos en la app. Un canal sin imagen usa la de un canal equivalente de la lista del proveedor; si no hay, se muestra su nombre.

## Enfoques descartados

La carpeta «EVENTOS» no lleva horas en los nombres. Un servicio deportivo externo añadiría una dependencia y habría que casar cada partido con un canal.

## Sin comprobar

Qué guía devuelve realmente el proveedor y por qué algunos logotipos no aparecen en el televisor de 2015.
