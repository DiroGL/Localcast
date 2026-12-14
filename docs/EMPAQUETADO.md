# Crear y actualizar Localcast.exe

Ejecuta **Crear-EXE.cmd** desde la carpeta del proyecto. Al terminar, el archivo que debes compartir es **release/Localcast.exe**. Incluye el servidor, la interfaz, Node.js, FFmpeg, FFprobe, el supervisor multimedia, el auxiliar del firewall y los avisos de sus dependencias.

## En el ordenador que genera el EXE

- Windows x64, Node.js x64 22.13 o posterior y npm; se recomienda una versión LTS.
- El compilador de .NET Framework de Windows (`Framework64/v4.0.30319/csc.exe`). No requiere instalar Visual Studio, Electron, NSIS, 7-Zip ni un SDK de .NET moderno.
- Las herramientas multimedia locales. El comando las prepara si faltan, como `Preparar.cmd`.
- Conexión para las dependencias que no estén en caché, la primera descarga de las herramientas y la primera obtención de la licencia/comprobaciones oficiales de la versión de Node utilizada.

El comando instala las dependencias con el lockfile, comprueba tipos, compila el proyecto y crea el paquete. No importa listas ni arranca la sesión de uso habitual. Antes de publicar `release/Localcast.exe`, ejecuta ese mismo EXE en modo de prueba dentro de `.cache/windows-package/`: extrae y verifica todos los archivos, utiliza su propio Node, comprueba SQLite y las herramientas multimedia, abre dos conexiones de panel simuladas y verifica el apagado al cerrar la última. No muestra el navegador ni UAC y nunca modifica el firewall real.

La versión anterior del EXE se conserva si una fase anterior falla. `release/package-manifest.json` permite revisar el contenido y los SHA-256; el destinatario solo necesita el EXE. Las carpetas de trabajo de esa ejecución se retiran al finalizar y las descargas pequeñas de Node quedan en caché.

También puedes ejecutar:

```powershell
.\Crear-EXE.cmd --no-pause
npm.cmd run package:windows
```

La segunda opción presupone que las dependencias npm ya están instaladas. El modificador `--no-pause` evita la pausa final del `.cmd`, para uso automatizado.

## En el ordenador del destinatario

El destino previsto es Windows 10/11 x64 con .NET Framework y un navegador predeterminado. El destinatario no necesita Node, npm, FFmpeg, el proyecto ni herramientas de desarrollo.

1. Abre `Localcast.exe` normalmente. Una ventana muestra la operación actual y una barra de progreso: extracción y comprobación con porcentaje, y barra animada mientras guarda la instalación o inicia el servidor. Se oculta al abrir el navegador. Los componentes están incluidos en el EXE; este arranque no necesita descargarlos.
2. Se comprueba y extrae el contenido bajo `%LOCALAPPDATA%\Localcast\app\<compilación>`. Los archivos correctos se reutilizan en aperturas posteriores. Mientras comprueba o extrae, la ventana indica también el tiempo que falta. Una vez instalada, se eliminan las carpetas `app\` de las compilaciones anteriores (solo componentes: `data\` y `runtime\` no se tocan); una que siga en uso se conserva y se quita en la siguiente apertura.
   También se guarda una copia estable en `%LOCALAPPDATA%\Localcast\Localcast.exe` y se crea `Desinstalar Localcast.exe` en esa misma carpeta. Los accesos **Localcast** y **Desinstalar Localcast** aparecen en el menú Inicio del usuario; Localcast se registra en **Aplicaciones instaladas** de Windows mediante una entrada propia en HKCU. No se necesita administrador para estos accesos ni para ese registro.
3. El servidor arranca con permisos normales y el navegador abre `http://127.0.0.1:3000`. Si otro programa ocupa el 3000, se usa el `3050`; si ocupan los dos, se avisa sin arrancar.
4. Importa una lista desde **Ajustes → Seleccionar archivo M3U**.
5. **Emitir** solicita UAC para el auxiliar, igual que en el proyecto. La regla y su registro se identifican por la carpeta estable de datos, para poder limpiar reglas de versiones anteriores.
6. Cerrar el último panel inicia el apagado tras 12 segundos. El lanzador termina con el servidor y supervisa exclusivamente sus procesos; el navegador habitual queda fuera de esa supervisión.

Los datos quedan separados de cada compilación:

```text
%LOCALAPPDATA%\Localcast\
  app\<compilación>\   Componentes extraídos, con sus licencias
  Localcast.exe         Copia estable a la que apunta el acceso de Inicio
  Desinstalar Localcast.exe
  installation.json     Identifica la instalación de este usuario
  data\                Catálogo, favoritos, ajustes y copias de listas
  runtime\             Registros y vídeo temporal
```

Posiciones y vistos conservan el almacenamiento del navegador para `http://127.0.0.1:3000`. El navegador los guarda por dirección: lo guardado mientras el panel estaba en el `3050` no aparece en el `3000`, y al revés. Cada puerto distinto del 3000 que se haya usado deja un archivo `panel-port-<puerto>` en `%LOCALAPPDATA%\Localcast` para que el desinstalador limpie también esa dirección. No se copian automáticamente los datos de desarrollo del proyecto a este perfil independiente. El EXE distribuido empieza sin listas, credenciales, catálogo, registros ni configuración personal.

Si ya hay otra compilación de Localcast utilizando el puerto 3000 o el 3050, se indica que debe cerrarse antes de abrir la nueva; no se interrumpe una emisión existente. Abrir otra vez el mismo EXE reutiliza la sesión de su misma compilación.

## Desinstalar

Utiliza **Inicio → Localcast → Desinstalar Localcast**, la entrada de Localcast en **Aplicaciones instaladas** o el desinstalador guardado junto a la copia instalada.

Antes de eliminar nada, el desinstalador pide confirmación indicando que se borrarán las listas importadas, favoritos, ajustes y registros. Cierra únicamente los servidores Node situados bajo el perfil instalado de Localcast, sin terminar los de otros proyectos. Intenta abrir una página local de limpieza en el navegador predeterminado, con una solicitud preparada y autenticada, para eliminar solo claves de almacenamiento de Localcast. Si la aplicación estaba cerrada, arranca brevemente su servidor instalado para servir esa página. Si el navegador no confirma la limpieza, permite cancelar o continuar indicando qué datos podrían quedar.

Tras cerrar el servidor, comprueba las dos reglas propias del firewall. Solo si quedan reglas pendientes o no puede verificarlas solicita UAC para retirarlas. Si esa limpieza falla o se cancela, conserva los archivos para permitir un nuevo intento. No modifica reglas de otras aplicaciones.

La eliminación se completa desde una copia temporal del propio desinstalador: retira el perfil `%LOCALAPPDATA%\Localcast`, sus dos accesos de Inicio y su entrada de Aplicaciones instaladas. Valida la ruta y el usuario antes de borrar, y no recorre enlaces hacia otras carpetas. El auxiliar temporal se retira después de terminar.

El archivo original que se descargó o copió para instalar puede permanecer en su carpeta de origen. La limpieza del navegador alcanza el navegador/perfil predeterminado que la confirma; no promete eliminar otros perfiles, historiales del navegador ni registros que Windows mantenga por su cuenta.

## Después de actualizar el proyecto

1. Guarda los cambios y, si quieres cambiar la versión visible, actualiza `version` en `package.json` y su lockfile.
2. Ejecuta **Crear-EXE.cmd** de nuevo.
3. Comparte el nuevo **release/Localcast.exe**, o publícalo como Release de GitHub para que las copias instaladas lo ofrezcan al iniciarse: consulta [Actualizaciones desde GitHub](ACTUALIZACIONES.md).

El identificador de compilación depende del contenido, del lanzador y de las herramientas incluidas: un cambio de código genera una compilación nueva aunque no se cambie el número de versión. La nueva compilación reutiliza la carpeta de datos y conserva las versiones extraídas anteriores; nunca borra el catálogo al actualizar.

El logo aprobado es el barco azul/turquesa con bandera dorada. Su PNG de producción está en `apps/web/src/assets/localcast-logo.png`; el generador crea automáticamente los siete tamaños del ICO y lo incrusta en el lanzador y el desinstalador. La marca de la web, los favicons y el visor TV utilizan el mismo diseño. Maestro y prompt de generación: [branding/LOGO.md](branding/LOGO.md).

## Implementación

- `scripts/package-windows.mjs`: lista explícita de archivos, comprobación oficial del Node instalado, licencias, hashes, compresión, compilación, prueba y publicación.
- `windows/package/Compress-Payload.ps1`: ZIP mediante componentes de Windows/.NET.
- `windows/package/LocalcastLauncher.cs`: recursos incrustados, extracción validada, caché por compilación, apertura del navegador y supervisión del servidor mediante un trabajo de Windows.
- `windows/package/WindowsIntegration.cs`: copia instalada, accesos de Inicio, registro por usuario y comprobaciones de las rutas que se eliminan.
- `windows/package/LocalcastUninstaller.cs`: confirmación, limpieza del navegador, cierre limitado a procesos propios y eliminación del perfil instalado.
- `windows/package/Remove-Firewall.ps1` y `Finish-Uninstall.ps1`: limpieza de reglas exactas y retirada del desinstalador temporal.
- `windows/package/Make-Icon.ps1`: conversión del PNG de marca elegido en un ICO con varios tamaños, utilizado en ambos ejecutables.
- `windows/package/Localcast.manifest`: ejecución `asInvoker`, sin pedir elevación al arrancar.

El empaquetador selecciona únicamente archivos compilados, herramientas y licencias. No recorre `data/`, `runtime/` ni las listas del proyecto para incorporarlos a la distribución. El soporte de `localcast.package.json` permite reconocer la raíz del paquete sin incluir documentos internos de desarrollo.
