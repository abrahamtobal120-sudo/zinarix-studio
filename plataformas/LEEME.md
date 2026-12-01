# Plataformas de Zinarix

Una carpeta por plataforma. Cada una tiene su `LEEME.md` con **cómo firmar y publicar, paso a paso**.

**Pasos para instalar, conectar y compilar en cada dispositivo (iPad, tablet, iPhone, Samsung, Windows, Mac): [`PASOS.md`](PASOS.md).**

| Carpeta                                      | Qué es                                                    | Dónde está el código                           | Se compila sola en GitHub                      |
| -------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| [`windows/`](windows/LEEME.md)               | **Zinarix Studio para Windows** (.exe)                    | `apps/desktop`                                 | Sí: `release.yml` y `plataformas.yml`          |
| [`mac/`](mac/LEEME.md)                       | **Zinarix Studio para Mac** (.dmg)                        | `apps/desktop`                                 | Sí: `release.yml` y `plataformas.yml`          |
| [`linux/`](linux/LEEME.md)                   | **Zinarix Studio para Linux** (AppImage, .deb, .pacman)   | `apps/desktop`                                 | Sí: `release.yml`                              |
| [`android/`](android/LEEME.md)               | **Zinarix Remote para celulares Android** (APK y Play)    | `apps/remote-android`                          | Sí: `release.yml` y `plataformas.yml`          |
| [`android-tablet/`](android-tablet/LEEME.md) | **Zinarix Studio para tablets Android**, como en la compu | `plataformas/android-tablet` (completa)        | Sí: `release.yml` y `plataformas.yml`          |
| [`ipad/`](ipad/LEEME.md)                     | **Zinarix Studio para iPad**, como en la compu            | `plataformas/ipad` + `plataformas/ios-comun`   | Sí: `ios.yml` (TestFlight) y `plataformas.yml` |
| [`iphone/`](iphone/LEEME.md)                 | **Zinarix Remote para iPhone** (App Store)                | `plataformas/iphone` + `plataformas/ios-comun` | Sí: `ios.yml` (TestFlight) y `plataformas.yml` |

El iPad y la tablet Android usan **la misma interfaz** (`plataformas/ipad/Web`; la tablet tiene su copia en `android-tablet/app/src/main/assets/web`). En pantalla ancha se ven como Zinarix en la compu: barra de actividad, chats, explorador y editor al centro, chat a la derecha y barra de estado. Las dos trabajan solas y también se conectan al Zinarix de tu PC o Mac (botón 🖥 **Mis computadoras**).

## Compilar todo, cada una en su carpeta

```sh
node plataformas/compilar-todo.mjs              # lo que esta PC puede: Windows, Android y tablet Android
node plataformas/compilar-todo.mjs --nube       # + Mac, iPad e iPhone (los compila GitHub y los baja)
node plataformas/compilar-todo.mjs --solo-nube  # todo en GitHub
node plataformas/compilar-todo.mjs ipad iphone  # solo algunas
```

Cada app queda en **su propia carpeta**: `plataformas/windows/salida`, `plataformas/mac/salida`, `plataformas/android/salida`, `plataformas/android-tablet/salida`, `plataformas/ipad/salida` y `plataformas/iphone/salida` (no se guardan en git).

En GitHub: **Actions → Todas las plataformas → Run workflow**. Cada app sale como su propio artefacto (`zinarix-windows`, `zinarix-ipad`…) y además todas juntas en `zinarix-todas-las-plataformas`, una carpeta por app.

La app de escritorio (`apps/desktop`) no se tocó: Windows, Mac y Linux salen del mismo código de siempre.

## Cómo se publica una versión (todas las plataformas a la vez)

1. Sube el número de versión en `package.json` y en `apps/desktop/package.json` (por ejemplo `0.6.6`).
2. Guarda los cambios (commit) y súbelos a GitHub.
3. Crea la etiqueta y súbela:

   ```sh
   git tag v0.6.6
   git push origin v0.6.6
   ```

4. GitHub compila todo solo (pestaña **Actions**):
   - **Release**: Windows, Mac, Linux y los APK de Android (celular y tablet) → quedan en la página de _Releases_.
   - **iOS**: las apps de iPhone y de iPad → se suben a TestFlight (si ya pusiste los secretos de Apple).

Lo que no tenga sus secretos puestos sale **sin firmar** (o no se sube), con un aviso amarillo en Actions. Nada se rompe.

## Qué cuenta necesitas para cada una

| Plataforma     | Cuenta                              | Costo          | Sirve también para |
| -------------- | ----------------------------------- | -------------- | ------------------ |
| iPad y iPhone  | Apple Developer Program             | 99 USD al año  | Mac                |
| Mac            | Apple Developer Program (la misma)  | —              | iPad y iPhone      |
| Android (APK)  | Ninguna (ya está firmado)           | Gratis         | Celular y tablet   |
| Windows        | Firma de código (opcional)          | ~10 USD al mes | —                  |
| Android (Play) | Google Play Console                 | 25 USD una vez | —                  |
| Linux          | Ninguna (firma minisign, ya puesta) | Gratis         | —                  |

Con **una sola cuenta de Apple (99 USD al año)** cubres iPad, iPhone y Mac.

## Secretos de GitHub (Settings → Secrets and variables → Actions)

| Secreto                                                                           | Para qué                                     | Estado     |
| --------------------------------------------------------------------------------- | -------------------------------------------- | ---------- |
| `MINISIGN_SECRET_KEY`, `MINISIGN_PASSWORD`                                        | Firma de las descargas (Linux, Mac, Windows) | Ya puestos |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`                            | Firma del APK de Android                     | Ya puestos |
| `APPLE_TEAM_ID`                                                                   | Mac, iPad y iPhone                           | Falta      |
| `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY`                   | Subir iPad y iPhone a TestFlight             | Faltan     |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` | Firma y notarización de Mac                  | Faltan     |
