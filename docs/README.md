# Documentación de Localcast

Índice de todo lo que hay en esta carpeta, agrupado por lo que quieres hacer. Si es la primera vez, empieza por el [README principal](../README.md); si vas a **continuar el desarrollo** con otro agente o persona, empieza por [CONTEXTO_AGENTE.md](CONTEXTO_AGENTE.md).

## Usarlo

| Documento                                | Qué responde                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| [REPRODUCCION.md](REPRODUCCION.md)       | Diferencia entre **Ver yo** y **Emitir**, pistas, posición, pausa y saltos   |
| [BIBLIOTECA.md](BIBLIOTECA.md)           | Cómo se organizan TV, series y películas, la búsqueda global y los favoritos |
| [ASISTENTE.md](ASISTENTE.md)             | El chat de búsqueda, su configuración y sus límites                          |
| [CHROMECAST.md](CHROMECAST.md)           | Enviar la emisión a Chromecast y Fire TV                                     |
| [SAMSUNG.md](SAMSUNG.md)                 | App nativa para televisores Samsung (Tizen)                                  |
| [COMPATIBILIDAD.md](COMPATIBILIDAD.md)   | Visor simplificado para LG, televisores y navegadores antiguos               |
| [REDES.md](REDES.md)                     | Puertos, perfiles de red de Windows, LAN y Hamachi                           |
| [ACTUALIZACIONES.md](ACTUALIZACIONES.md) | Cómo avisa de versiones nuevas y cómo se descargan                           |
| [ERRORES.md](ERRORES.md)                 | Significado de los códigos `E001…` que muestra el panel                      |

## Rendimiento y calidad de reproducción

| Documento                        | Qué responde                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [BUFFER.md](BUFFER.md)           | **Margen de reproducción**: qué hace cada perfil, el modo automático, muchos dispositivos y mala conexión |
| [RENDIMIENTO.md](RENDIMIENTO.md) | Cuántas conexiones y cuánto tráfico genera, imágenes, y las mediciones por calidad y tipo de dispositivo  |

## Desarrollar y comprobar

| Documento                                            | Qué responde                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [ESTRUCTURA.md](ESTRUCTURA.md)                       | Carpetas del proyecto y los archivos clave de cada módulo                              |
| [CONTEXTO_AGENTE.md](CONTEXTO_AGENTE.md)             | Decisiones del usuario, comportamiento esperado y trampas conocidas                    |
| [VALIDACION.md](VALIDACION.md)                       | Qué se ha comprobado, qué falta y cómo repetirlo, incluidas las pruebas de rendimiento |
| [VALIDACION_RED_ACTUAL.md](VALIDACION_RED_ACTUAL.md) | Comprobaciones de LAN y Hamachi                                                        |
| [EMPAQUETADO.md](EMPAQUETADO.md)                     | Crear el EXE y publicar una Release                                                    |
| [PROVEEDOR_API.md](PROVEEDOR_API.md)                 | API del proveedor y Catch up, tal como se observó                                      |
| [IA_LOCAL.md](IA_LOCAL.md)                           | Diseño histórico del asistente con IA local                                            |
| [branding/LOGO.md](branding/LOGO.md)                 | Logotipo y carátulas                                                                   |

## Reglas que conviene no olvidar

- **Nada se fusiona en `main` sin que el usuario lo pida**, y cada commit, versión, EXE o Release necesita su visto bueno expreso.
- **Sin precarga prolongada.** Ninguna reserva de reproducción puede volver a los 600 s o 2 GiB anteriores, ni seguir llenándose durante una pausa. El margen de [BUFFER.md](BUFFER.md) es acotado a propósito.
- Las pruebas de navegador nunca tocan el firewall real ni los ajustes de uso normal: usan `LOCALCAST_TEST=1` y su propia carpeta `runtime/test-3110/`.
