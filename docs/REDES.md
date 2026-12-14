# Redes y puertos de Localcast

El requisito actual permite perfiles Público, Privado y Dominio. Sustituye la restricción inicial a redes privadas.

El arranque no solicita permisos de administrador. **Emitir / Emitir prueba** solicitan UAC para el auxiliar cuando aún no está conectado. Cancelar permite reintentar sin reiniciar; **Ver yo** funciona sin auxiliar. El permiso se reutiliza durante la sesión, pero el puerto de espectadores y la regla solo están activos durante la emisión. Detener mientras se espera el permiso impide que una aceptación tardía inicie la emisión.

| Uso                      | Dirección                             | Puerto                                         |
| ------------------------ | ------------------------------------- | ---------------------------------------------- |
| Administración           | Solo `127.0.0.1`                      | TCP 3000 (3050 si otro programa ocupa el 3000) |
| Espectadores por LAN     | IPv4 de Ethernet o Wi-Fi seleccionada | TCP 3001                                       |
| Espectadores por Hamachi | IPv4 de la interfaz Hamachi           | TCP 3001                                       |

En Ajustes se puede elegir una interfaz o **Todas mis redes**. Cada interfaz seleccionada tiene un servidor de espectadores y su propio enlace `/ver`, pero todos reciben una única ingesta y las mismas calidades generadas una vez.

La regla temporal tiene perfil Any y restringe el programa, el puerto, las IP locales y las subredes de origen. Se crea con la herramienta nativa `netsh advfirewall`, evitando los errores de identificadores y referencias que devolvió el proveedor CIM al escribir la regla en este equipo. La selección de interfaces se aplica al escuchar exclusivamente en sus IP y al comprobar cada dirección remota frente a la máscara de su interfaz. Para Hamachi se utiliza la máscara real del adaptador: en el equipo observado es `25.0.0.0/8`.

No se cambia el perfil de las redes ni se modifican reglas ajenas. Se elimina el bloqueo público/de dominio de las versiones anteriores de Localcast al abrir el auxiliar actualizado. Ese bloqueo sería incompatible con emitir por interfaces que Windows clasifica como Públicas.

Los espectadores deben usar el enlace correspondiente a la red que comparten con el servidor. Un usuario remoto conectado mediante Hamachi necesita el enlace de Hamachi. El panel permanece inaccesible desde ambas redes.

Detener la emisión cierra las conexiones y todos los servidores del puerto 3001, además de retirar la regla temporal. Si cambia o desaparece una interfaz durante la emisión, puede ser necesario detener e iniciar de nuevo para renovar las direcciones y la regla.

No se publicará una URL de Internet ni se configurará el router. El acceso remoto por Hamachi utiliza la red VPN que el usuario ya tiene configurada. La aplicación sigue requiriendo acceso a Internet para recibir las fuentes originales.
