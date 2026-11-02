# Validación de LAN y Hamachi

El requisito vigente admite perfiles Público, Privado y Dominio y varias interfaces de espectadores simultáneas. Sustituye el diseño inicial limitado al perfil Privado.

## Comprobaciones automáticas

- Comprobación de tipos y compilación de producción correctas.
- 14 pruebas Node/TypeScript correctas, incluidas selección de todas las interfaces, aislamiento de una selección individual y admisión de pares Hamachi con su máscara real /8.
- Pruebas PowerShell correctas con firewall simulado: regla temporal con perfil Any, LAN y Hamachi simultáneas, retirada del bloqueo público antiguo, conservación de reglas ajenas y limpieza tras errores.
- Tres pruebas de navegador correctas. La misma emisión se sirve en `127.0.0.1:3111` y `127.0.0.2:3111`; ambas dejan de aceptar conexiones al detener. También se comprueban reproducción, calidad manual y automática, dos espectadores y aislamiento de la administración.

Las pruebas automáticas usan una carta de ajuste y no abren URLs del M3U.

## Direcciones detectadas en este ordenador

| Interfaz   | IPv4          | Enlace mientras se emite        |
| ---------- | ------------- | ------------------------------- |
| Ethernet   | 192.168.1.140 | `http://192.168.1.140:3001/ver` |
| Hamachi    | 25.27.183.33  | `http://25.27.183.33:3001/ver`  |
| Ethernet 5 | 192.168.56.1  | `http://192.168.56.1:3001/ver`  |

Las direcciones pueden cambiar. El panel muestra las URLs correspondientes a las interfaces que realmente se han abierto.

La administración continúa exclusivamente en `127.0.0.1:3000`. El puerto 3001 se abre al iniciar una emisión y se cierra al detenerla.

La comprobación real desde el ordenador servidor, si se completa tras autorizar UAC, se registra en `artifacts/network-live-check.json`. Ese informe distingue señal sintética y respuestas HTTP de cada interfaz. Comprobar una URL desde el propio servidor no sustituye la prueba desde un móvil u otro miembro de la red Hamachi.

## Comprobación real completada

Tras autorizar el auxiliar se verificó una carta de ajuste codificada con NVIDIA NVENC. La página de espectadores y la lista HLS devolvieron HTTP 200 tanto en Ethernet (`192.168.1.140:3001`) como en Ethernet 5 (`192.168.56.1:3001`).

Windows confirmó una regla activa **Allow / Any / TCP / 3001**, limitada a esas IP y sus subredes. Se detuvo la emisión y se comprobó la retirada de la regla y el cierre de ambos servidores. Después se volvió a iniciar la carta de ajuste y quedó activa para probar desde otros dispositivos.

La escritura de reglas con el proveedor CIM de PowerShell devolvió errores de referencias/identificadores en este equipo. El auxiliar utiliza ahora `netsh advfirewall` para crear y retirar su regla y la verifica mediante consultas de solo lectura. Las reglas anteriores de Localcast se limpian por compatibilidad y las reglas ajenas se conservan.

En esta comprobación **el adaptador Hamachi estaba deshabilitado en Windows** y no tenía una IPv4 activa. No se cambió ese estado ni se afirmó haber probado un par remoto de Hamachi. Una vez activado Hamachi, detener e iniciar la emisión permite incorporarlo a la selección Todas mis redes y mostrar su enlace.

Evidencias: `artifacts/network-live-check.json`, `artifacts/network-stop-check.json` y `artifacts/firewall-live-check.json`.

## Uso desde otro dispositivo

Para LAN, el espectador debe estar en la red de Ethernet/Wi-Fi y utilizar su enlace. Para Hamachi, ambos equipos deben estar conectados a la misma red de Hamachi y en línea; se utiliza la URL que empieza por `25.`.

El perfil de Windows ya no tiene que ser Privado. La aplicación no cambia perfiles ni reglas ajenas y no configura el router. Si se modifica la instalación, hay que salir de Localcast y volver a abrir `Iniciar.cmd` para renovar el servidor y el auxiliar.
