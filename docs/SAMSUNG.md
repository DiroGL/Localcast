# App para televisores Samsung (Tizen)

`tv/tizen/` es una app pequeña: pide la IP del ordenador una vez, espera a que haya una emisión y abre el visor de televisión (`/ver?tv=1`). El vídeo lo sigue sirviendo Localcast; no cambia el servidor ni el firewall. Atrás cierra la app mientras está en la pantalla de conexión; dentro del visor, usa la tecla Salir del mando.

**Estado:** probada solo con pruebas automáticas (`tests/tizen-app.test.ts`) sobre una página simulada. No se ha empaquetado, firmado ni probado en un televisor. Sin confirmar en un aparato: que la consulta a `/view-api/status` y la navegación al ordenador funcionen desde la app, que el visor reproduzca el vídeo y que las teclas respondan.

Antes de instalarla, comprueba en el navegador del televisor que `http://IP_DEL_PC:3001/ver?tv=1` reproduce una emisión.

## Instalación

Los nombres de menús y herramientas pueden variar según la versión. Consulta la documentación de Samsung sobre [dispositivos de TV](https://developer.samsung.com/tv/develop/getting-started/using-sdk/tv-device) y [certificados](https://developer.samsung.com/tv/develop/getting-started/setting-up-sdk/creating-certificates).

1. En el ordenador, instala Tizen Studio con las extensiones de TV y de certificados de Samsung.
2. En el televisor, abre **Apps** y teclea **12345**. Activa **Developer mode**, escribe la IP del ordenador y reinicia el televisor.
3. En **Device Manager**, añade la IP del televisor y conéctalo.
4. En **Certificate Manager**, crea un certificado **Samsung** para **TV** con tu cuenta Samsung. El certificado de distribución debe incluir el DUID de tu televisor. Guarda el certificado de autor: las actualizaciones deben usar el mismo.
5. Desde la carpeta del repositorio, en PowerShell, sustituyendo `PERFIL` y `TELEVISOR` (lo muestra `sdb devices`):

```powershell
tizen build-web -- tv/tizen
tizen package -t wgt -s PERFIL -- tv/tizen/.buildResult
tizen install -n Localcast.wgt -t TELEVISOR -- tv/tizen/.buildResult
```

6. Abre **Localcast** en el televisor y escribe la IP del ordenador, la del enlace para espectadores. Conviene reservarla en el router.

No se publica en la tienda de Samsung.
