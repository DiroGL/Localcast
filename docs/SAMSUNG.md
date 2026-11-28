# App para televisores Samsung (Tizen)

`tv/tizen/` es una app pequeña: pide la IP del ordenador una vez, espera a que haya una emisión y abre el visor de televisión (`/ver?tv=1`). El vídeo lo sigue sirviendo Localcast; no cambia el servidor ni el firewall. La IP se escribe con el teclado de la propia app (flechas y OK) o con los números del mando. Atrás cierra la app mientras está en la pantalla de conexión; dentro del visor, usa la tecla Salir del mando.

**Estado (28 de noviembre de 2026):** instalada en un UE50J5500 de 2015 (Tizen 2.3.0). Las versiones 1.0.0 y 1.0.1 se abrían, pero no respondían al mando: una coma final en una llamada (ES2017) hacía que el motor del televisor descartara todo `app.js`; una versión de diagnóstico en pantalla mostró que el JavaScript no se ejecutaba. La 1.0.3 quita esa coma (y la 1.0.1 añadió el manejo de flechas y OK, que faltaba). **En el televisor todavía no se ha comprobado el mando, la conexión ni el vídeo.** Al editar `app.js`, mantén `trailingComma: es5` en Prettier. La lógica solo tiene pruebas automáticas (`tests/tizen-app.test.ts`) sobre una página simulada. La compatibilidad con otros modelos no se ha probado.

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

## Televisores de 2015 (Tizen 2.3) con la extensión de VS Code

En el UE50J5500, con la extensión Tizen para VS Code, fallaron `tz install`, `sdb install` y **Permit to install applications** (intentaba copiar a la raíz del televisor). Esto funcionó, con un certificado **Samsung** para TV cuyo perfil se llama `Localcast`. En el televisor, la **Host PC IP** debe coincidir exactamente con la del ordenador; el cambio no se aplicó hasta reiniciarlo.

1. Crea un `.zip` con `config.xml`, `index.html`, `app.js`, `style.css` e `icon.png` de `tv/tizen/` en la raíz, y renómbralo `unsigned.wgt`.
2. Fírmalo: `tz pack -t wgt -s Localcast -b unsigned.wgt -o Localcast.wgt .`
3. Copia el permiso y el paquete, e instala. `tz` y `sdb` están en `.tizen-extension-platform/server/sdktools/data/tools/`; `PERFIL` es la carpeta del certificado y `TELEVISOR` lo muestra `sdb devices`. El permiso cambia qué apps firmadas admite el televisor.

```powershell
sdb -s TELEVISOR push PERFIL\device-profile.xml /home/developer/device-profile.xml
sdb -s TELEVISOR push Localcast.wgt /opt/usr/apps/tmp/Localcast.wgt
sdb -s TELEVISOR shell 0 vd_appinstall LclCast001.Localcast /opt/usr/apps/tmp/Localcast.wgt
```
