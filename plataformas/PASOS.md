# Pasos para cada dispositivo

Una sección por dispositivo: **qué app es**, **cómo instalarla**, **cómo conectarla a tu compu** y **cómo compilarla y publicarla**. Los detalles largos (firmas, tiendas) están en el `LEEME.md` de cada carpeta.

| Dispositivo                   | App            | Tipo                                               | Carpeta                                      |
| ----------------------------- | -------------- | -------------------------------------------------- | -------------------------------------------- |
| PC con Windows                | Zinarix Studio | Programa de escritorio                             | [`windows/`](windows/LEEME.md)               |
| Mac                           | Zinarix Studio | Programa de escritorio                             | [`mac/`](mac/LEEME.md)                       |
| iPad                          | Zinarix Studio | **App nativa**: trabaja sola y se ve como la compu | [`ipad/`](ipad/LEEME.md)                     |
| Tablet Android (Samsung Tab…) | Zinarix Studio | **App nativa**: trabaja sola y se ve como la compu | [`android-tablet/`](android-tablet/LEEME.md) |
| iPhone                        | Zinarix Remote | App nativa: control a distancia de tu compu        | [`iphone/`](iphone/LEEME.md)                 |
| Celular Android (Samsung…)    | Zinarix Remote | App nativa: control a distancia de tu compu        | [`android/`](android/LEEME.md)               |

> **iPad y tablet** son la app completa: chats con IA, modo Agente, explorador y editor, sin necesitar la compu. **iPhone y celular Samsung** son la opción ligera: manejan el Zinarix de tu compu (chats, agentes, aprobaciones, archivos y terminal).

---

## Antes de todo: la compu (para conectar cualquier dispositivo)

1. Abre **Zinarix Studio** en tu PC o Mac.
2. Ve a **Configuración → Celular** y enciende el **control a distancia**.
3. Ahí aparece un **código QR** y un enlace. Lo vas a escanear desde el iPad, la tablet, el iPhone o el celular.
4. Deja la compu prendida y Zinarix abierto mientras la usas desde el otro dispositivo.

---

## 1. PC con Windows

**Instalar**

1. Abre la página de _Releases_ del proyecto en GitHub.
2. Baja el instalador de Windows (`Zinarix-Studio-Setup-….exe`) y ábrelo.
3. Si Windows muestra "Windows protegió su PC", toca **Más información → Ejecutar de todas formas** (sale porque todavía no está firmado).

**Compilar en esta PC**

```sh
node plataformas/compilar-todo.mjs windows
```

Queda en `plataformas/windows/salida/`. Para firmarlo: [`windows/LEEME.md`](windows/LEEME.md).

---

## 2. Mac

**Instalar**

1. En _Releases_ baja el `.dmg` (Apple Silicon o Intel, según tu Mac).
2. Ábrelo y arrastra **Zinarix Studio** a **Aplicaciones**.
3. Si macOS no lo deja abrir: clic derecho en la app → **Abrir** → **Abrir** (hasta que esté firmado y notarizado).

**Compilar** (lo hace GitHub, no necesitas una Mac)

```sh
node plataformas/compilar-todo.mjs mac --nube
```

Queda en `plataformas/mac/salida/`. Firma y notarización: [`mac/LEEME.md`](mac/LEEME.md).

---

## 3. iPad: Zinarix Studio (nativa, como la compu)

**Qué hace**

- Trabaja **sola**: chats con IA, modo Agente, explorador y editor de archivos.
- Con el iPad **horizontal** se ve como la compu: barra de actividad, chats, explorador y editor al centro, el chat a la derecha y la barra de estado abajo.
- **También se conecta a tu compu** para usar terminal, Git y todo lo demás.

**Instalar** (necesita la cuenta de Apple Developer, 99 USD al año)

1. Haz una sola vez los pasos 1 a 6 de [`ipad/LEEME.md`](ipad/LEEME.md): cuenta de Apple, Team ID, llave para GitHub, secretos y ficha de la app.
2. Publica una versión (etiqueta `v…`, mira [`LEEME.md`](LEEME.md)). GitHub la compila y la sube a **TestFlight**.
3. En el iPad instala **TestFlight** desde la App Store, abre la invitación y toca **Instalar**.
4. Cuando esté lista, mándala a la App Store (paso 9 de [`ipad/LEEME.md`](ipad/LEEME.md)).

**Usarla sola**

1. Abre la app. Entras a **Zinarix en este iPad**.
2. Toca **Modelos y llaves**, pega tu llave de API (OpenAI, Anthropic, Gemini…) o la dirección de tu Ollama, y elige el modelo.
3. Escribe en el chat. Activa **🤖 Agente** para que la IA cree y cambie archivos; cada cambio te pide permiso.
4. Tus archivos también se ven en **Archivos → En mi iPad → Zinarix Studio**.

**Conectarla a la compu**

1. Toca 🖥 **Mis computadoras**.
2. Escanea el QR de **Configuración → Celular** de la compu (o pega el enlace).
3. Para volver, toca **Zinarix en este iPad**.

**Compilar**

```sh
node plataformas/compilar-todo.mjs ipad --nube
```

---

## 4. Tablet Android (Samsung Galaxy Tab y otras): Zinarix Studio (nativa, como la compu)

**Qué hace**

Lo mismo que el iPad: trabaja **sola**, se ve como la compu en horizontal y se conecta a tu compu. Las llaves de API se guardan cifradas en la tablet.

**Instalar** (gratis, ya funciona)

1. En la tablet abre este enlace:
   `https://github.com/abrahamtobal120-sudo/zinarix-studio/releases/latest/download/Zinarix-Studio-Tablet.apk`
2. Abre el archivo descargado.
3. Si la tablet avisa que no deja instalar apps de esa fuente, toca **Ajustes**, activa **Permitir de esta fuente** y vuelve.
4. Toca **Instalar** y después **Abrir**.

Se puede tener junto con Zinarix Remote: son dos apps distintas.

**Usarla sola**

1. Al abrir entras a **Zinarix en esta tablet**.
2. **Modelos y llaves** → pega tu llave de API y elige el modelo.
3. Chatea, o activa **🤖 Agente** para que trabaje con los archivos.
4. Los archivos están en `Android/data/com.zinarix.studio.tablet/files/Proyecto` (los ves conectando la tablet a la compu por USB).

**Conectarla a la compu**

1. Toca 🖥 **Mis computadoras** en la barra de la izquierda.
2. Escanea el QR de **Configuración → Celular** de la compu.
3. Con **Atrás** regresas a la tablet.

**Compilar en esta PC**

```sh
node plataformas/compilar-todo.mjs android-tablet
```

Queda en `plataformas/android-tablet/salida/`. Para Google Play: [`android-tablet/LEEME.md`](android-tablet/LEEME.md).

---

## 5. iPhone: Zinarix Remote (opción para celular)

**Qué hace**

Maneja el Zinarix de tu compu desde el iPhone: chats, agentes, aprobaciones, archivos y terminal. Se bloquea con Face ID.

**Instalar** (la misma cuenta de Apple que el iPad)

1. Si ya hiciste los pasos de Apple para el iPad, solo crea la ficha de la app de iPhone ([`iphone/LEEME.md`](iphone/LEEME.md)).
2. Publica una versión. GitHub la sube a **TestFlight**.
3. En el iPhone instala **TestFlight**, abre la invitación y toca **Instalar**.

**Conectarlo a la compu**

1. Abre **Zinarix Remote** y toca **Agregar una computadora**.
2. Escanea el QR de **Configuración → Celular** de la compu.
3. Listo. Guarda hasta 10 computadoras; desliza una fila para renombrarla u olvidarla.

**Compilar**

```sh
node plataformas/compilar-todo.mjs iphone --nube
```

---

## 6. Celular Android (Samsung Galaxy y otros): Zinarix Remote (opción para celular)

**Qué hace**

Lo mismo que en el iPhone: maneja el Zinarix de tu compu desde el celular. **Ya está firmada.**

**Instalar** (gratis, ya funciona)

1. En el celular abre este enlace (también sale en **Configuración → Celular** de la compu):
   `https://github.com/abrahamtobal120-sudo/zinarix-studio/releases/latest/download/Zinarix-Remote.apk`
2. Abre el archivo descargado.
3. Si el celular avisa que no deja instalar apps de esa fuente, toca **Ajustes**, activa **Permitir de esta fuente** y vuelve.
4. Toca **Instalar** y después **Abrir**.

**Conectarlo a la compu**

1. Abre **Zinarix Remote** y escanea el QR de **Configuración → Celular**.
2. Listo: ya manejas el Zinarix de tu compu desde el celular.

**Compilar en esta PC**

```sh
node plataformas/compilar-todo.mjs android
```

Queda en `plataformas/android/salida/`. Para Google Play: [`android/LEEME.md`](android/LEEME.md).

---

## Todas de una vez

```sh
node plataformas/compilar-todo.mjs --nube
```

Compila Windows, celular Android y tablet Android en esta PC, y Mac, iPad e iPhone en GitHub. Cada una queda en su carpeta `plataformas/<nombre>/salida/`.

También desde GitHub: **Actions → Todas las plataformas → Run workflow**.

## Qué necesita cada una

| Dispositivo              | Cuenta                     | Costo          |
| ------------------------ | -------------------------- | -------------- |
| iPad, iPhone y Mac       | Apple Developer (una sola) | 99 USD al año  |
| Tablet y celular Android | Ninguna (APK ya firmado)   | Gratis         |
| Android en Google Play   | Google Play Console        | 25 USD una vez |
| Windows firmado          | Firma de código (opcional) | ~10 USD al mes |
