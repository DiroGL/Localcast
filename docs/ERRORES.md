# Códigos públicos de error

Los avisos usan E y tres cifras, con una explicación breve y genérica. No atribuyen un fallo desconocido al wifi ni muestran información de FFmpeg, enlaces o credenciales. Tabla común: `packages/shared/src/errors.ts`. La traducción de códigos LC antiguos solo mantiene compatibilidad.

| Código                    | Significado interno                                                                |
| ------------------------- | ---------------------------------------------------------------------------------- |
| E001                      | Fallo sin clasificación específica.                                                |
| E101                      | Falta de avance durante 25 s, sin margen utilizable. No demuestra un fallo de red. |
| E102                      | FFmpeg no se pudo iniciar o faltan herramientas.                                   |
| E103                      | Proceso multimedia interrumpido o finalizado antes de iniciar.                     |
| E104                      | Formato, decodificador o contenido no compatible.                                  |
| E106                      | Recuperación automática agotada; permite reintento manual.                         |
| E201                      | Acceso rechazado por el servicio (401/403).                                        |
| E202                      | Límite del servicio o cuota (incluido 429).                                        |
| E203                      | Tiempo de espera agotado.                                                          |
| E204                      | Error HTTP 5xx de la fuente.                                                       |
| E301 / E302 / E303        | Permiso de firewall perdido / red sin elegir / fallo explícito de conexión.        |
| E304                      | Descarga de vídeo fallida en el navegador.                                         |
| E401 / E402 / E403 / E404 | Límite interno de temporales / disco lleno / permisos / limpieza.                  |
| E501 / E502 / E503 / E504 | Sin selección / control no admitido / pista no disponible / preparación.           |
| E505                      | Recuperación solicitada para una generación antigua.                               |
| E601 / E701               | Autorización del panel / solicitud inválida.                                       |
| E801                      | Chromecast: dirección o calidad no válida, o fuera de las redes de la emisión.     |
| E802                      | Chromecast: no hay una emisión en directo que enviar.                              |
| E803                      | Chromecast: no responde o se perdió la conexión.                                   |
| E804                      | Chromecast: rechazó o no pudo reproducir la emisión.                               |
| E805 / E806               | Fire TV: sin conexión ADB / falta aceptar la depuración en el televisor.           |
| E807                      | Fire TV: apagado o en reposo; no se le envía ni se le enciende.                    |
| E711 / E712               | Descarga de lista fallida / enlace o contenido M3U no válido. |
| E713 / E714 / E715        | Lista demasiado grande / archivo bloqueado / importación en curso. |
| E901 / E902 / E903        | Acceso al modelo / catálogo modificado / respuesta de IA no válida. |

## Recuperación

FFmpeg reintenta TCP/TLS y HTTP 5xx/408 hasta tres veces, con un máximo de ocho segundos de espera acumulada. No reintenta automáticamente 401/403/429. El coordinador puede volver a abrir una fuente interrumpida hasta tres veces, con esperas de 1, 3 y 8 s, reutilizando análisis, codificador, posición reproducida, audio, subtítulos, pausa y modo compatible. El mismo vídeo conserva volumen y pantalla completa; la conexión original y el decodificador pueden renovarse. Existe una interrupción durante la recuperación; no se promete continuidad sin cortes.

Tras 60 s estables se permite otro grupo de intentos. Detener, cerrar o cambiar contenido cancela intentos pendientes. Formato, cuenta, cuota, almacenamiento y firewall no desencadenan el ciclo. No se vuelve automáticamente al principio de un VOD sin posición recuperable. E106 ofrece Reintentar dentro del reproductor; un intento manual explícito restablece el límite. POST /api/local/retry y /api/retry requieren el token habitual; un intento automático exige la generación actual.

Por petición del usuario no se añadió grabación de telemetría, exportación de diagnósticos ni nuevas consultas periódicas. Solo se mantienen avisos puntuales del servidor con código y medidas numéricas básicas, sin stderr bruto ni URLs. Los controles de espera usan reloj monotónico para evitar cortes falsos por ajustes de hora del sistema.
