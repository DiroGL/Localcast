# Actualizaciones desde GitHub

Localcast comprueba **una sola vez, al iniciarse**, si hay una versión más nueva publicada en las [Releases de GitHub](https://github.com/DiroGL/Localcast/releases). No consulta nada más ni repite la comprobación mientras está abierto.

## Qué ve el usuario

1. Unos segundos después de arrancar (para no retrasar el catálogo), el servidor pregunta a GitHub por la última Release.
2. Si su número es mayor que el de la versión instalada, el panel muestra el aviso **«Hay una versión nueva de Localcast»** con **Descargar** y **Más tarde**. Con «Más tarde» no vuelve a avisar hasta el siguiente inicio.
3. **Descargar** trae `Localcast.exe` de la Release, con barra de progreso, y lo guarda en `runtime\updates\`.
4. Cuando está lista, **Instalar y reiniciar** cierra Localcast y abre el instalador nuevo. Las listas, los favoritos y los ajustes se conservan, porque viven fuera de la compilación (`%LOCALAPPDATA%\Localcast\data`). La ventana del instalador muestra el progreso y el tiempo que falta, y al terminar elimina las carpetas de componentes de las versiones anteriores (`app\<compilación>`), no los datos.

Sin conexión, sin Releases publicadas o con la versión al día, no se muestra nada.

## Garantías

- **Nunca instala solo.** Cada paso lo pulsa el usuario.
- **No interrumpe una emisión.** Si hay emisión, reproducción local o un televisor reproduciendo, «Instalar» se niega y pide detenerla antes.
- **Solo GitHub.** El instalador debe venir de `github.com` o `githubusercontent.com` por HTTPS, también tras las redirecciones.
- **Verificado.** GitHub publica el SHA-256 de cada archivo adjunto. Si el archivo descargado no coincide con él, o con el tamaño publicado, o no es un programa de Windows, se descarta. Una Release sin ese SHA-256 no se ofrece.
- **Solo Releases normales.** Se ignoran borradores, pre-releases y etiquetas que no sean `vX.Y.Z`.
- **Solo en la versión instalada.** Al ejecutar desde el código del proyecto (`Iniciar.cmd`, `npm run dev`) o en pruebas no se comprueba ni se reemplaza nada. `LOCALCAST_UPDATE=0` lo desactiva también en la versión instalada.

## Cómo se reinicia

«Instalar y reiniciar» crea, antes de cerrar el servidor, un ayudante oculto que espera a que el servidor termine y entonces abre el instalador nuevo, que vuelve a abrir Localcast. El ayudante se crea a través de WMI (`Win32_Process.Create`) y no como proceso hijo: el lanzador mete el servidor y todo lo que este arranque en un *job* de Windows que se cierra al salir el lanzador, y un ayudante normal moría con él antes de abrir nada (Localcast se cerraba y no volvía). Si el ayudante no se puede preparar, Localcast **no se cierra**: avisa y la descarga sigue lista.

## Publicar una versión nueva

1. Sube `version` en `package.json` y en `package-lock.json` (por ejemplo `1.1.0` → `1.2.0`).
2. Confirma y sube tu rama a GitHub. **No hace falta tocar `main`**: la Release no depende de ella.
3. Ejecuta:

```powershell
node scripts/publish-release.mjs --dry-run
npm run release -- --notes "Qué cambia en esta versión"
```

El script construye el EXE con **Crear-EXE.cmd**, comprueba que su versión coincide con `package.json`, y crea la Release `vX.Y.Z` con `Localcast.exe` adjunto. Se niega si:

- la Release ya existe;
- el commit actual no está en GitHub (no hace `push` por ti);
- hay cambios sin confirmar (se puede forzar con `--allow-dirty`);
- el EXE no es de la versión indicada.

Necesitas la CLI `gh` con sesión iniciada en una cuenta con permiso de escritura en `DiroGL/Localcast`. El script no hace merge ni push, y nunca toca `main`.

Las copias que ya estén instaladas verán la nueva Release la próxima vez que se inicien. La primera versión con este sistema (1.1.0) se instala a mano; a partir de ahí se actualiza sola.

## Implementación

- `apps/server/src/updater.ts`: comprobación, descarga verificada e instalación.
- `/api/update` (GET), `/api/update/download` y `/api/update/install` (POST, con el token del panel).
- `apps/web/src/components/UpdateNotice.tsx`: el aviso del panel.
- `scripts/publish-release.mjs`: publicación de la Release.
- `tests/updater.test.ts`: versiones, ofertas rechazadas, descarga, hash incorrecto, origen no GitHub e instalación bloqueada.
