# Probar Varen con hardware de verdad

Esta guía es para comprobar, con un dispositivo real conectado, lo que hacen el panel
**Más → Hardware** (Arduino / PlatformIO), el panel **Más → Celular** (Android) y las
**impresoras 3D** (panel **CAD 3D → Impresoras**). Las pruebas normales del repo usan
servicios simulados; estas hablan con el aparato de verdad.

Hay dos partes:

1. **Un script** que corre solo las comprobaciones y deja un informe
   (`apps/desktop/scripts/hw-check.mjs`). Usa los mismos servicios y las mismas
   herramientas de la IA que la app (`pio_upload`, `serial_monitor`, `mobile_input`,
   `printer`…).
2. **Una lista corta para hacer a mano en la app**, para ver que los botones hacen lo mismo.

Todo se corre desde la raíz del repo, con las dependencias instaladas (`pnpm install`).

---

## 0. ¿Qué hay conectado?

```sh
node apps/desktop/scripts/hw-check.mjs
```

Sin opciones solo mira: dice si está PlatformIO y qué puertos serie ve, y si está `adb` y qué
celulares o emuladores ve. No cambia nada.

---

## 1. Arduino / PlatformIO (placa por USB)

**Necesitas**

- PlatformIO Core (`pip install platformio`, o la extensión de VS Code; Varen usa
  `~/.platformio/penv`).
- Un cable USB **de datos** (muchos cables de carga no sirven).
- El driver del chip USB si tu placa es un clon: **CH340** o **CP210x** (Windows y macOS).
- Cerrar el Arduino IDE u otro monitor serie que tenga el puerto abierto.

**Correr la prueba**

```sh
node apps/desktop/scripts/hw-check.mjs --board COM5 --env uno
```

- `--board`: el puerto que dio el paso 0 (`COM5`, `/dev/ttyUSB0`, `/dev/cu.usbserial-…`).
- `--env`: el tipo de placa. Hay entornos para `uno`, `nano`, `nano_old`, `mega`,
  `esp32dev`, `esp32s3`, `esp8266`, `pico` y `bluepill`
  (en `apps/desktop/test/fixtures/hw-echo/platformio.ini`; agrega el tuyo si no está).
- `--monitor COM7`: solo si la placa cambia de puerto al subir (Pico, ESP32-S3, Leonardo).

**Qué comprueba** (sube un sketch de prueba que saluda, imprime números y contesta "pong"):

1. PlatformIO está y ve la placa en la lista de puertos.
2. Compila el sketch (la primera vez descarga la plataforma: puede tardar varios minutos).
3. Lo sube con `pio_upload`.
4. El monitor serie recibe `ZINARIX-HW-OK <entorno>` del sketch recién subido.
5. Enviar `ping …` y recibir `pong …`.
6. `serial_monitor values` lee los números `n` y `t` (los mismos que dibuja la gráfica).
7. Subir otra vez con el monitor abierto: el monitor suelta el puerto y vuelve a abrirse.

**Problemas comunes**

| Lo que ves                                               | Qué hacer                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| El puerto no aparece                                     | Otro cable (de datos), otro USB, instalar CH340 / CP210x.                                                                                                                                                                                          |
| "Access denied" / puerto ocupado                         | Cierra el Arduino IDE, PuTTY u otro monitor. En Linux: `sudo usermod -aG dialout $USER` y vuelve a entrar.                                                                                                                                         |
| ESP32 se queda en "Connecting…"                          | Mantén el botón **BOOT** al empezar a subir.                                                                                                                                                                                                       |
| Nano: "not in sync"                                      | Usa `--env nano_old` (cargador antiguo).                                                                                                                                                                                                           |
| Pico: no sube la primera vez                             | Desconéctala, mantén **BOOTSEL**, conéctala y suéltalo. Luego usa `--monitor` con el puerto nuevo.                                                                                                                                                 |
| Blue Pill                                                | Necesita un ST-Link (el USB de la placa no sube programas).                                                                                                                                                                                        |
| ESP32: "Failed to install Python dependencies into penv" | La primera compilación instala paquetes de Python. Si tu red revisa los certificados HTTPS (antivirus o red de empresa), falla: compila una vez con internet sin ese filtro, o con `PLATFORMIO_OFFLINE=1` cuando los paquetes ya están instalados. |

**A mano en la app** (panel **Más → Hardware**, con el proyecto `test/fixtures/hw-echo`
copiado a tu carpeta):

- [ ] Compilar muestra RAM y Flash; un error de C++ abre el archivo en su línea.
- [ ] Subir con el monitor abierto: se cierra solo y vuelve a abrirse.
- [ ] El monitor muestra los saludos; **Gráfica** dibuja `n` y `t`; enviar `ping hola`
      responde `pong hola`.
- [ ] En el chat (modo Agente): "sube el sketch a la placa y dime qué imprime" pide permiso
      para `pio_upload` y para abrir el monitor.

---

### Chat con un ESP32 por Wi-Fi

El chat usa TCP y envía una línea por comando. Este ejemplo para Arduino ESP32 reconoce
`ping` y `estado`. Puedes cargarlo por USB en un proyecto de prueba o incorporar el
servidor y el manejo de comandos al firmware que ya usa la placa.

```cpp
#include <Arduino.h>
#include <WiFi.h>

WiFiServer server(23);
WiFiClient client;
String command;
bool discardLine = false;

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin("MI_WIFI", "MI_CLAVE");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.println(WiFi.localIP());
  server.begin();
}

void loop() {
  if (!client.connected()) {
    client.stop();
    client = server.accept();
    if (!client) {
      delay(1);
      return;
    }
    command = "";
    discardLine = false;
    client.println("ESP32 listo");
  }

  for (int i = 0; i < 128 && client.available(); ++i) {
    const char byte = client.read();
    if (byte == '\n') {
      if (discardLine) client.println("Comando demasiado largo");
      else if (command == "ping") client.println("pong");
      else if (command == "estado") client.println(WiFi.localIP());
      else client.println("Comandos: ping, estado");
      command = "";
      discardLine = false;
    } else if (byte != '\r' && !discardLine) {
      if (command.length() < 64) command += byte;
      else discardLine = true;
    }
  }
  delay(1);
}
```

En **Hardware → Chat con el ESP32**, escribe la IP que aparece en el monitor USB,
deja el puerto `23`, abre la conexión y envía `ping`. El historial debe mostrar
`Tú ping` y `ESP32 pong`. El chat necesita PlatformIO con pySerial. Usa una red
privada de confianza o una VPN y mantén el puerto TCP fuera de Internet.

## 2. Celular Android (o emulador)

**Necesitas**

- Las **Platform-Tools** del Android SDK (`adb`). Varen las busca en `ANDROID_HOME`,
  `ANDROID_SDK_ROOT` o el lugar donde las deja Android Studio, y si no, en el PATH.
- En el celular: **Opciones de desarrollador → Depuración USB** activada, y aceptar el aviso
  "¿Permitir depuración USB?" la primera vez.
- La pantalla desbloqueada durante la prueba.
- Si la captura de pantalla falla por tiempo: pasa con emuladores de pantalla grande cuando la PC
  está ocupada (otra compilación, otras pruebas). Vuelve a correr la prueba con la PC libre.

**Correr la prueba**

```sh
node apps/desktop/scripts/hw-check.mjs --android auto
node apps/desktop/scripts/hw-check.mjs --android R58N12ABCDE --apk mi-app.apk --pkg com.mi.app
```

- `auto` usa el primer dispositivo listo; o pon su número de serie (paso 0).
- `--apk` / `--pkg`: una app para instalar, abrir y cerrar. Sin `--apk` usa la de Varen
  Remote si está compilada (`apps/remote-android`); si no hay ninguna, se salta ese paso.
- **La app de prueba solo se desinstala al final si no estaba instalada antes.** Si ya era
  tuya, no se toca.

**Qué comprueba**

1. `adb` está y el dispositivo está autorizado.
2. Captura de pantalla (un PNG del tamaño de la pantalla) y `mobile_screenshot`.
3. Teclas, toque y deslizar con `mobile_input`.
4. Instala el `.apk`, lo abre, lee su logcat y lo cierra.
5. Abre y cierra Ajustes con `mobile_app`.
6. Desinstala la app de prueba (si no estaba antes).

**A mano en la app** (panel **Más → Celular**):

- [ ] El celular aparece con su modelo.
- [ ] **Pantalla**: se ve y se actualiza; un clic toca, arrastrar desliza, escribir en el
      teclado escribe en el campo que tiene el foco (solo letras sin acentos).
- [ ] Botones Atrás, Inicio y Recientes.
- [ ] **Apps**: la lista, abrir y cerrar una app.
- [ ] **Logcat** con filtro de nivel y de texto.
- [ ] **Conectar por Wi-Fi** (Android 11+): código de 6 números y luego conectar.
- [ ] **Ventana** abre scrcpy si está instalado.

---

## 3. Impresora 3D (OctoPrint o Klipper / Moonraker)

**Necesitas**

- La dirección de la impresora en tu red (`http://octopi.local`, `http://192.168.1.50:7125`).
- **OctoPrint**: una clave de API (Ajustes de OctoPrint → **Application Keys** → generar).
- **Moonraker**: una clave de API si la pediste en `moonraker.conf`; si tu PC está en
  `trusted_clients` no hace falta. Para pausar, reanudar y cancelar, Klipper necesita las
  macros `PAUSE`, `RESUME` y `CANCEL_PRINT` (Mainsail y Fluidd ya las traen).

**Correr la prueba**

La clave va en una variable, para que no quede en el historial de la terminal:

```sh
# Windows (PowerShell)
$env:ZINARIX_HW_PRINTER_KEY = "tu-clave"
node apps/desktop/scripts/hw-check.mjs --printer http://octopi.local --kind octoprint

# macOS / Linux
ZINARIX_HW_PRINTER_KEY=tu-clave node apps/desktop/scripts/hw-check.mjs --printer http://192.168.1.50:7125 --kind moonraker
```

Sin `--print`, la prueba **no imprime**: se conecta, lee el estado y las temperaturas, sube
un archivo `zinarix-prueba.gcode` (que puedes borrar después) y prueba que una clave
equivocada se rechaza.

Con `--print` también **lo imprime**, lo pausa, lo reanuda y lo cancela. Ese G-code **no
calienta ni mueve nada**: solo muestra un mensaje en la pantalla y espera unos 40 segundos
(`M117` y `G4`). Aun así, quédate junto a la impresora y empieza con ella sin piezas encima.
Si tu G-code de inicio está en la impresora (no en el archivo), revisa que no haga nada al
empezar un trabajo.

**Qué comprueba**

1. Conecta y la clave sirve (dice la versión de OctoPrint o Moonraker).
2. Estado en línea con la temperatura de la boquilla; la herramienta `printer` lo lee.
3. Sube un G-code sin imprimirlo.
4. _(con `--print`)_ Imprime, no deja empezar otra impresión encima, pausa, reanuda y cancela.
5. Una clave equivocada se rechaza con un mensaje claro.

**A mano en la app** (panel **CAD 3D → Impresoras**):

- [ ] **Agregar impresora** → **Probar** dice "Conectado: …".
- [ ] El estado y las temperaturas se actualizan solos.
- [ ] Rebanar un modelo y **Enviar** (sin imprimir); luego enviar e imprimir, pausar,
      reanudar y cancelar con los botones (cancelar pide confirmación).

---

## 4. El informe

Cada corrida deja un informe en `docs/hardware/informes/<fecha>.md` con lo que se probó,
cada comprobación (✅ bien, ❌ mal, con el primer renglón del error) y el resumen. La clave de
la impresora nunca se escribe ahí. Si algo sale mal, ese archivo es lo que hay que mandar.

El primer informe (`2026-11-30-0222.md`) es del emulador Android y de OctoPrint con su
impresora virtual, no de aparatos físicos.

Al terminar, marca en `docs/PLAN-FASES-FUNCIONES.md` (fases 5A, 5B y 7) lo que quedó
comprobado y con qué aparato.

---

## 5. Sin hardware: emulador e impresora virtual

Para probar el script y la app sin aparatos:

- **Android**: un emulador del Android SDK (`emulator -avd <nombre>`) cuenta como
  dispositivo: `--android emulator-5554`.
- **OctoPrint**: se puede correr en la PC con su impresora virtual:

  ```sh
  python -m venv octo && octo/Scripts/pip install octoprint      # (bin/ en macOS / Linux)
  octo/Scripts/octoprint --basedir octo-base user add --password <una> --admin yo
  octo/Scripts/octoprint --basedir octo-base config set --bool plugins.virtual_printer.enabled true
  octo/Scripts/octoprint --basedir octo-base serve --port 5099
  ```

  Entra a `http://127.0.0.1:5099`, conecta al puerto **VIRTUAL** y genera una clave en
  **Application Keys**.

- **Placa**: no hay forma de simularla; el monitor serie se puede probar con el puerto
  `loop://` (lo hacen las pruebas normales, `test/platformio.test.ts`).

---

## Estado (2026-11-30)

| Qué                                                                                             | Con qué se comprobó                                                                           | Resultado                                                                    |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Android: dispositivos, captura, toques, deslizar, escribir, apps, instalar, logcat, desinstalar | Emulador Android 15 (API 35) real con adb, desde el script y desde el panel Celular de la app | ✅                                                                           |
| OctoPrint: conectar, estado, subir, imprimir, pausar, reanudar, cancelar, clave mala            | OctoPrint 2.0.2 real con su impresora virtual, desde el script y desde el panel Impresoras    | ✅ (encontró un error que ya está arreglado: "Pausing" contaba como pausada) |
| Sketch de prueba compila                                                                        | PlatformIO real: Uno, ESP32 DevKit y Blue Pill                                                | ✅                                                                           |
| Subir a una placa, monitor serie con placa                                                      | —                                                                                             | Falta una placa conectada                                                    |
| Celular físico por USB y por Wi-Fi                                                              | —                                                                                             | Falta un celular                                                             |
| Klipper / Moonraker                                                                             | —                                                                                             | Falta una impresora con Klipper                                              |
| Impresora física con OctoPrint                                                                  | —                                                                                             | Falta una impresora                                                          |
