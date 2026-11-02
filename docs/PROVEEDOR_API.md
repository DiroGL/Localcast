# API del proveedor y Catch up

Comprobado el **2 de noviembre de 2026** mediante consultas de metadatos de la lista DiroG. Este documento describe las respuestas observadas y la integración de Localcast; **no es un manual oficial publicado por el proveedor**. No se ha identificado una documentación oficial propia del servicio. Los ejemplos contienen únicamente datos ficticios.

## Qué ofrece esta lista

El M3U descargado no incluye atributos `catchup`, `catchup-source`, `catchup-days` ni `timeshift`. Sin embargo, su servidor responde a una API compatible con Xtream mediante `player_api.php`. Esta API anuncia **19 canales con archivo de 3 días** y facilita una guía con marcas de disponibilidad por programa. La zona horaria indicada por el servidor es **Europe/Madrid**.

Canales anunciados, todos en su variante HD 1080:

- La 1, Antena 3, Cuatro, Telecinco, La Sexta, M+ y Mega.
- One Toro, M. La Liga TV, DAZN La Liga, DAZN La Liga 2, M. Liga de Campeones, M. DAZN 1, DAZN MotoGP, DAZN Baloncesto, M. Deportes, M. #Vamos, Eurosport y DAZN F1.

La disponibilidad efectiva depende del proveedor. Una marca de archivo no garantiza que todas las grabaciones estén completas. One Toro no tenía identificador EPG en la consulta inicial; Localcast permite seleccionar fecha/hora sin depender de la guía. La comprobación contra el proveedor se ha limitado a JSON; las pruebas de vídeo utilizan un proveedor simulado local.

## Autenticación y dirección base

La lista guardada procede de un enlace con esta estructura:

```text
https://proveedor.example/get.php?username=USUARIO&password=CLAVE&type=m3u_plus&output=ts
```

Sus directos tienen este formato:

```text
https://proveedor.example/live/USUARIO/CLAVE/157.ts
```

Localcast deduce el servidor y la cuenta de los enlaces `/live/…` del catálogo activo. Funciona también al importar el M3U desde un archivo, aunque no se haya guardado el enlace de descarga. No solicita credenciales nuevas. Si existen varias cuentas o servidores, consulta sus metadatos por separado y vincula los resultados a los canales presentes en la lista activa.

Los datos de acceso viajan exclusivamente desde el servidor Localcast al proveedor. Las rutas de Catch up, los programas, el estado de reproducción y los enlaces para espectadores no contienen la URL original ni la contraseña. No hay credenciales en este documento ni en el ejecutable distribuible. Los archivos M3U personales siguen conteniendo sus propios enlaces privados.

## Canales con archivo

```http
GET /player_api.php?username=USUARIO&password=CLAVE&action=get_live_streams
```

En este servidor, la respuesta es un array JSON. Campos relevantes:

```json
[
  {
    "name": "Canal de ejemplo",
    "stream_id": 157,
    "tv_archive": 1,
    "tv_archive_duration": 3,
    "epg_channel_id": "canal.ejemplo"
  }
]
```

`tv_archive = 1` anuncia archivo. `tv_archive_duration` indica los días de retención en la respuesta observada. Se aceptan números y cadenas numéricas. Solo se incluyen canales que además figuren en el catálogo activo y pasen el filtro de contenido +18.

## Reloj y zona horaria

```http
GET /player_api.php?username=USUARIO&password=CLAVE
```

```json
{
  "server_info": {
    "timezone": "Europe/Madrid",
    "timestamp_now": 1793617795
  }
}
```

La respuesta completa puede contener información de la cuenta; Localcast solo utiliza la zona horaria. Una zona desconocida utiliza UTC. El intervalo se valida contra el reloj del ordenador servidor, que debe estar correctamente ajustado. Los tiempos EPG se interpretan como segundos Unix; el enlace de reproducción se construye con la hora local del proveedor, incluyendo el cambio de horario de verano.

## Guía de programas

```http
GET /player_api.php?username=USUARIO&password=CLAVE&action=get_simple_data_table&stream_id=157
```

```json
{
  "epg_listings": [
    {
      "id": "42",
      "title": "UHJvZ3JhbWEgZGUgZWplbXBsbw==",
      "description": "RGVzY3JpcGNpw7Nu",
      "start_timestamp": "1793620800",
      "stop_timestamp": "1793624400",
      "start": "2026-11-02 13:00:00",
      "end": "2026-11-02 14:00:00",
      "has_archive": 1
    }
  ]
}
```

Los títulos y descripciones pueden venir codificados en Base64 UTF-8. Localcast los decodifica y muestra como texto, sin interpretar HTML. Prioriza `start_timestamp` y `stop_timestamp` (también admite `end_timestamp`); no intenta adivinar fechas ambiguas a partir de cadenas sin zona horaria.

La interfaz muestra programas **ya terminados**, dentro de la retención del canal y con `has_archive = 1` cuando ese campo exista. Omite duplicados y fechas inválidas. Filtrar por fecha usa la zona horaria del proveedor. Si la guía está vacía o falla, sigue disponible la selección manual.

## Reproducción del archivo

Formato Xtream utilizado:

```text
https://proveedor.example/timeshift/USUARIO/CLAVE/DURACION_MINUTOS/AAAA-MM-DD:HH-mm/STREAM_ID.ts
```

Ejemplo ficticio:

```text
https://proveedor.example/timeshift/USUARIO/CLAVE/60/2026-11-02:13-00/157.ts
```

El usuario selecciona el programa, o una fecha/hora y una duración de **1 a 720 minutos**. La selección debe terminar antes de ahora y comenzar dentro de los días disponibles. El servidor valida de nuevo estos límites al pulsar Emitir o Ver yo.

Los enlaces tienen precisión de minutos. Localcast redondea el inicio hacia abajo, solicita minutos suficientes y recorta los segundos sobrantes al reproducir. Para adelantar o continuar desde un punto guardado, cambia el inicio solicitado al proveedor y solo ajusta los segundos dentro de ese minuto; así evita recibir todo el vídeo anterior. La duración del programa se conserva aunque FFprobe no la detecte en MPEG-TS.

La reproducción reutiliza los controles existentes: pausa, posición, pistas de audio/subtítulos y progreso independiente por modo. **Ver yo** conserva la calidad Fuente; **Emitir** aplica la calidad de emisión guardada y usa el acceso LAN/VPN habitual. No hay descarga previa completa ni grabación permanente.

## API local de Localcast

Solo accesible en la interfaz de administración por loopback:

- `GET /api/catchup/channels`: canales públicos con `days`; caché de cinco minutos.
- `GET /api/catchup/channels?refresh=1`: vuelve a consultar los metadatos.
- `GET /api/catchup/guide?channel=ID_LOCAL`: guía del canal; caché de un minuto.
- `POST /api/local/start` o `POST /api/start`, con `{ "id": "catchup:ID_LOCAL:INICIO_UNIX:FIN_UNIX", "position": 0 }`: reproducción privada o compartida. Requieren `X-Localcast-Token`.

Cada programa tiene un ID estable derivado del canal y su intervalo. La importación de otra lista invalida las cachés. Las peticiones al proveedor tienen un máximo de 15 segundos y 32 MiB por respuesta. Los errores se devuelven sin copiar URLs ni credenciales del proveedor.

## Referencias públicas

Estas fuentes documentan el protocolo compatible; **no pertenecen necesariamente al proveedor de tu lista**:

- [Kodi IPTV Simple: funcionamiento y configuración de catch-up](https://github.com/kodi-pvr/pvr.iptvsimple#catchup). Implementación pública del reproductor, incluyendo compatibilidad con Xtream Codes y diferencias entre catch-up y timeshift local.
- [Referencia de Player API publicada por FlyPlayer Pro, PDF](https://flyplayerpro.com/docs/Player_API_Reference.pdf). Describe `player_api.php`, acciones de canales/EPG y redirección `timeshift`. Sus ejemplos de estructura JSON no son idénticos a todos los servidores; la integración se basa en la respuesta real observada.

Para obtener el manual oficial particular del servicio haría falta que el proveedor facilitase su portal de soporte o documentación.
