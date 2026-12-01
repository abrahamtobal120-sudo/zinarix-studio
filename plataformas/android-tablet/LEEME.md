# Zinarix Studio para tablets Android

Zinarix Studio en una tablet Android, **igual que en el iPad**: trabaja sola (sin computadora) y también se conecta al Zinarix de tu PC o Mac. En pantallas anchas se ve **como en la compu**: barra de actividad a la izquierda, chats, explorador y editor al centro, el chat a la derecha y la barra de estado abajo.

- **Nombre:** Zinarix Studio
- **Identificador (package):** `com.zinarix.studio.tablet` (otra app distinta de Zinarix Remote del celular; se pueden tener las dos)
- **Funciona en:** tablets con Android 8 o más nuevo (ancho mínimo de 600 dp; Google Play no la ofrece a celulares)
- **Código:** esta carpeta, completa (es una copia de `apps/remote-android` más la parte independiente)
- **Compilación automática:** `.github/workflows/release.yml` (con cada versión: `Zinarix-Studio-Tablet.apk` en _Releases_) y `.github/workflows/plataformas.yml`

## Qué hace

**Zinarix en esta tablet** (lo que abre la app):

- Chats con la IA que conectes (OpenAI, Anthropic, Gemini, OpenRouter, Groq, DeepSeek, Mistral, xAI, Together, o tu propio Ollama / LM Studio en tu red). **Modelos y llaves** → pega tu llave.
- **Modo Agente**: la IA lee, busca, crea y cambia archivos de la carpeta del proyecto. Cada escritura te pide permiso.
- **Explorador y editor** de archivos.
- **Varias ventanas** (botón de ventanas): dos Zinarix lado a lado con la pantalla dividida.
- Las llaves se guardan **cifradas con el Keystore de Android** y solo se mandan a su proveedor. Los chats y archivos se quedan en la tablet.
- Archivos del proyecto: `Android/data/com.zinarix.studio.tablet/files/Proyecto` (se ven conectando la tablet a la compu por USB).

**Mis computadoras** (botón 🖥 de la barra de actividad): escanea o pega el enlace de Configuración → Celular de Zinarix Studio y manejas el Zinarix de tu PC o Mac (terminal, Git y todo lo demás). Con **Atrás** o **Zinarix en esta tablet** vuelves.

## Límites

Los mismos que el iPad: no hay terminal en la tablet (la IA escribe el código pero no lo corre; para eso conéctate a la compu), ni "Controlar la compu", navegador integrado, Git o los estudios de video/3D. Los chats de la tablet y los de la computadora están separados.

## Cómo está hecha

| Archivo                                               | Qué hace                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `app/src/main/java/.../LocalActivity.java`            | Zinarix sin computadora: muestra la página y le da llaves, archivos y red (como Swift)    |
| `app/src/main/java/.../LocalData.java`                | Llaves (Keystore), chats y la carpeta del proyecto                                        |
| `app/src/main/java/.../MainActivity.java` y los demás | El panel de la computadora (igual que Zinarix Remote del celular)                         |
| `app/src/main/assets/web/`                            | **Copia** de la interfaz del iPad (`plataformas/ipad/Web`) + `android.js`                 |
| `web-android/android.js`                              | El puente: la página habla igual que en el iPad y aquí la respuesta viene de Java         |
| `copiar-web.mjs`                                      | Vuelve a copiar la interfaz del iPad (córrelo cada vez que cambie `plataformas/ipad/Web`) |

La interfaz es **la misma** que la del iPad: cuando cambies `plataformas/ipad/Web`, corre

```sh
node plataformas/android-tablet/copiar-web.mjs
```

(GitHub revisa con `--check` que la copia esté al día y falla si no.)

---

## Compilar

En esta PC (deja el APK en `plataformas/android-tablet/salida/`):

```sh
node plataformas/compilar-todo.mjs android-tablet
```

Usa Java 17 y el SDK de Android instalados, o la copia portátil de `%TEMP%\zs-android`. Se firma con **la misma llave** que Zinarix Remote (`C:\Users\<tú>\.zinarix-android\zinarix-remote.jks`); sin la llave sale una versión de prueba (`-debug.apk`).

## Publicar

### A. El APK (gratis, ya funciona)

Con cada versión (etiqueta `v…`, mira [`../LEEME.md`](../LEEME.md)) queda en _Releases_:
`https://github.com/abrahamtobal120-sudo/zinarix-studio/releases/latest/download/Zinarix-Studio-Tablet.apk`

### B. Google Play

Los mismos pasos que [`../android/LEEME.md`](../android/LEEME.md#b-publicar-en-google-play-paso-a-paso) (la misma cuenta de 25 USD sirve), con estos cambios:

1. **Crear app** → nombre `Zinarix Studio` (o `Zinarix Studio para tablets`).
2. El `.aab`: en esta carpeta, `.\gradlew.bat bundleRelease -PzxVersion=0.6.6` (con `ZX_KEYSTORE` y `ZX_KEYSTORE_PASSWORD` puestos) → `app/build/outputs/bundle/release/app-release.aab`.
3. **Capturas de tablet** de 7" y 10" (Play las pide para apps de tablet).
4. **Seguridad de los datos**: la app no recoge datos (las llaves y los mensajes van directo de la tablet al proveedor de IA que el usuario eligió).
5. **Acceso a la app**: explica que funciona sola con una llave de API propia y deja una llave de prueba con poco saldo para el revisor.
