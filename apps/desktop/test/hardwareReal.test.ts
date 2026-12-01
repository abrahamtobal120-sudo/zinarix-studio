import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PlatformioService } from '../src/main/hardware/platformio.js';
import { runPioTool } from '../src/main/hardware/platformioTools.js';
import { MobileService } from '../src/main/mobile/mobile.js';
import { runMobileTool } from '../src/main/mobile/mobileTools.js';
import { PrinterClient, PrinterStore, type PrinterKind } from '../src/main/cad/printers.js';
import { runCadTool } from '../src/main/cad/cadTools.js';

/**
 * Subfase 0C.4: pruebas con hardware DE VERDAD (docs/hardware/PRUEBAS-HARDWARE-REAL.md).
 * Usan los mismos servicios y herramientas de la IA que la app, contra una placa, un
 * celular / emulador y una impresora reales. Cada bloque se salta solo si no se dice qué
 * dispositivo usar (variables ZINARIX_HW_*), así que en CI y en una PC sin nada no corre.
 * La forma cómoda de lanzarlas es `node apps/desktop/scripts/hw-check.mjs`.
 */

const E = process.env;
const tmp = mkdtempSync(join(tmpdir(), 'zx-hw-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const signal = new AbortController().signal;

// ---------------------------------------------------------------- placa (5A)

const BOARD_PORT = E.ZINARIX_HW_BOARD ?? '';
const BOARD_ENV = E.ZINARIX_HW_BOARD_ENV ?? 'uno';
// Las placas con USB nativo (Pico, ESP32-S3, Leonardo) pueden cambiar de puerto al subir.
const MONITOR_PORT = E.ZINARIX_HW_BOARD_MONITOR ?? BOARD_PORT;

describe.skipIf(!BOARD_PORT)(`Placa (${BOARD_ENV} en ${BOARD_PORT || '—'})`, () => {
  const pio = new PlatformioService();
  afterAll(() => pio.dispose());
  cpSync(join(__dirname, 'fixtures', 'hw-echo'), join(tmp, 'hw-echo'), { recursive: true });

  it('PlatformIO está instalado y ve la placa en la lista de puertos', async () => {
    const st = await pio.status();
    expect(st.state, 'Instala PlatformIO: pip install platformio').toBe('ready');
    const devs = await pio.devices();
    expect(
      devs.map((d) => d.port),
      `El puerto ${BOARD_PORT} no aparece. ¿Cable de datos? ¿Driver CH340 / CP210x?`,
    ).toContain(BOARD_PORT);
    const info = await runPioTool(pio, 'pio_info', { what: 'devices' }, tmp);
    expect(info.ok, info.content).toBe(true);
    expect(info.content).toContain(BOARD_PORT);
  }, 60_000);

  it(
    'compila el sketch de prueba',
    async () => {
      const r = await runPioTool(pio, 'pio_build', { project: 'hw-echo', env: BOARD_ENV }, tmp);
      expect(r.ok, r.content).toBe(true);
      expect(r.content).toMatch(/RAM .* Flash /);
    },
    15 * 60_000,
  ); // la primera vez descarga la plataforma

  it(
    'lo sube a la placa (pio_upload)',
    async () => {
      const r = await runPioTool(
        pio,
        'pio_upload',
        { project: 'hw-echo', env: BOARD_ENV, port: BOARD_PORT },
        tmp,
      );
      expect(r.ok, r.content).toBe(true);
    },
    5 * 60_000,
  );

  it('el monitor serie recibe el saludo del sketch recién subido', async () => {
    await sleep(1500); // que la placa termine de reiniciar
    const open = await runPioTool(
      pio,
      'serial_monitor',
      { action: 'open', port: MONITOR_PORT, baud: 115200, seconds: 0 },
      tmp,
    );
    expect(open.ok, open.content).toBe(true);
    let text = '';
    for (let i = 0; i < 20 && !text.includes(`ZINARIX-HW-OK ${BOARD_ENV}`); i++) {
      await sleep(500);
      text = pio.serialText(MONITOR_PORT) ?? '';
    }
    expect(text, 'No llegó el saludo: ¿velocidad 115200? ¿se subió de verdad?').toContain(
      `ZINARIX-HW-OK ${BOARD_ENV}`,
    );
  }, 30_000);

  it('enviar: la placa contesta "pong" a un "ping"', async () => {
    const token = `zx${Date.now() % 100000}`;
    const r = await runPioTool(
      pio,
      'serial_monitor',
      { action: 'send', port: MONITOR_PORT, text: `ping ${token}`, seconds: 2 },
      tmp,
    );
    expect(r.ok, r.content).toBe(true);
    expect(pio.serialText(MONITOR_PORT)).toContain(`pong ${token}`);
  }, 30_000);

  it('serial_monitor values lee los números (n y t) como la gráfica', async () => {
    await sleep(1500);
    const r = await runPioTool(
      pio,
      'serial_monitor',
      { action: 'values', port: MONITOR_PORT },
      tmp,
    );
    expect(r.ok, r.content).toBe(true);
    expect(r.content).toMatch(/\bn\b/);
    expect(r.content).toMatch(/\bt\b/);
  }, 30_000);

  it(
    'subir otra vez con el monitor abierto: lo suelta y lo vuelve a abrir',
    async () => {
      const r = await runPioTool(
        pio,
        'pio_upload',
        { project: 'hw-echo', env: BOARD_ENV, port: BOARD_PORT },
        tmp,
      );
      expect(r.ok, r.content).toBe(true);
      let back = false;
      for (let i = 0; i < 30 && !back; i++) {
        await sleep(500);
        back = pio.openPorts().some((p) => p.port === MONITOR_PORT);
      }
      expect(back, 'El monitor no se volvió a abrir después de subir.').toBe(true);
      await runPioTool(pio, 'serial_monitor', { action: 'close', port: MONITOR_PORT }, tmp);
    },
    5 * 60_000,
  );
});

// ---------------------------------------------------------------- celular (5B)

const ANDROID = E.ZINARIX_HW_ANDROID ?? '';
const DEFAULT_APK = resolve(
  __dirname,
  '..',
  '..',
  'remote-android',
  'app',
  'build',
  'outputs',
  'apk',
  'debug',
  'app-debug.apk',
);
const APK = E.ZINARIX_HW_ANDROID_APK ?? (existsSync(DEFAULT_APK) ? DEFAULT_APK : '');
const APK_PKG = E.ZINARIX_HW_ANDROID_PKG ?? 'com.zinarix.remote';

describe.skipIf(!ANDROID)(`Celular o emulador Android (${ANDROID || '—'})`, () => {
  const m = new MobileService();
  afterAll(() => m.dispose());
  let serial = ANDROID;
  let hadApp = true;

  it('encuentra adb y el dispositivo está listo (autorizado)', async () => {
    const t = await m.tools(true);
    expect(t.adb, 'Instala las Platform-Tools del Android SDK').toBeTruthy();
    const devs = await m.devices();
    if (serial === 'auto') serial = devs.find((d) => d.state === 'device')?.serial ?? '';
    const d = devs.find((x) => x.serial === serial);
    expect(d, `No se ve ${serial}. Dispositivos: ${JSON.stringify(devs)}`).toBeTruthy();
    expect(d!.state, 'Acepta "¿Permitir depuración USB?" en el celular').toBe('device');
    const info = await runMobileTool(m, 'mobile_info', { what: 'devices' }, tmp);
    expect(info.content).toContain(serial);
  }, 60_000);

  it('captura la pantalla (PNG del tamaño de la pantalla)', async () => {
    const png = await m.screenshot(serial);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    const w = png.readUInt32BE(16);
    const h = png.readUInt32BE(20);
    const size = await m.screenSize(serial);
    expect(size).toBeTruthy();
    expect([size!.width, size!.height].sort()).toEqual([w, h].sort());
    const shot = await runMobileTool(m, 'mobile_screenshot', { serial }, tmp);
    expect(shot.ok, shot.content).toBe(true);
    expect(shot.image?.data.length).toBeGreaterThan(1000);
  }, 60_000);

  it('teclas, toques y deslizar (mobile_input)', async () => {
    const size = (await m.screenSize(serial))!;
    for (const a of [
      { action: 'key', key: 'wakeup' },
      { action: 'key', key: 'home' },
      {
        action: 'swipe',
        x: size.width / 2,
        y: size.height * 0.8,
        x2: size.width / 2,
        y2: size.height * 0.3,
      },
      { action: 'key', key: 'home' },
      { action: 'tap', x: size.width / 2, y: size.height / 2 },
      { action: 'key', key: 'home' },
    ]) {
      const r = await runMobileTool(m, 'mobile_input', { serial, screenshot: false, ...a }, tmp);
      expect(r.ok, `${a.action}: ${r.content}`).toBe(true);
    }
  }, 60_000);

  it.skipIf(!APK)(
    'instala un .apk, la abre, lee su logcat y la cierra',
    async () => {
      hadApp = (await m.packages(serial)).includes(APK_PKG);
      await m.install(serial, APK);
      expect(await m.packages(serial)).toContain(APK_PKG);
      await m.app(serial, APK_PKG, 'launch');
      let pid: number | null = null;
      for (let i = 0; i < 20 && !pid; i++) {
        await sleep(500);
        pid = await m.pidOf(serial, APK_PKG);
      }
      expect(pid, 'La app no arrancó').toBeTruthy();
      const log = await runMobileTool(
        m,
        'mobile_logcat',
        { serial, package: APK_PKG, level: 'V', lines: 200 },
        tmp,
      );
      expect(log.ok, log.content).toBe(true);
      await m.app(serial, APK_PKG, 'stop');
      await sleep(800);
      expect(await m.pidOf(serial, APK_PKG)).toBeNull();
    },
    5 * 60_000,
  );

  it('abre y cierra una app del sistema (Ajustes)', async () => {
    const r = await runMobileTool(
      m,
      'mobile_app',
      { serial, action: 'launch', package: 'com.android.settings' },
      tmp,
    );
    expect(r.ok, r.content).toBe(true);
    await sleep(1500);
    expect(await m.pidOf(serial, 'com.android.settings')).toBeTruthy();
    await m.app(serial, 'com.android.settings', 'stop');
    await m.input(serial, { kind: 'key', key: 'home' });
  }, 60_000);

  it.skipIf(!APK)(
    'desinstala la app de prueba (solo si no estaba antes)',
    async (ctx) => {
      if (hadApp) ctx.skip(); // ya estaba instalada: es del usuario, no se toca
      await m.app(serial, APK_PKG, 'uninstall');
      expect(await m.packages(serial)).not.toContain(APK_PKG);
    },
    2 * 60_000,
  );
});

// ---------------------------------------------------------------- impresora 3D

const PRINTER_URL = E.ZINARIX_HW_PRINTER ?? '';
const PRINTER_KIND = (E.ZINARIX_HW_PRINTER_KIND ?? 'octoprint') as PrinterKind;
const PRINTER_KEY = E.ZINARIX_HW_PRINTER_KEY ?? null;
// Imprimir "de verdad" (un G-code que solo espera: no calienta ni mueve nada).
const PRINTER_RUN = E.ZINARIX_HW_PRINTER_RUN === '1';

/** No heaters, no moves: only messages and waits (≈ 40 s), so it is safe on a real machine. */
const SAFE_GCODE = [
  '; Zinarix Studio: prueba de impresora sin calentar ni mover',
  'M117 Zinarix: prueba',
  ...Array.from({ length: 40 }, (_, i) => `G4 S1 ; espera ${i + 1}`),
  'M117 Zinarix: fin',
  '',
].join('\n');

describe.skipIf(!PRINTER_URL)(`Impresora 3D (${PRINTER_KIND} en ${PRINTER_URL || '—'})`, () => {
  const secrets = new Map<string, string>();
  const store = new PrinterStore(join(tmp, 'printers.json'), (id) => ({
    get: () => secrets.get(id) ?? null,
    set: (v) => void secrets.set(id, v),
    delete: () => void secrets.delete(id),
  }));
  const tool = (a: Record<string, unknown>) =>
    runCadTool(undefined, undefined, 'printer', a, tmp, signal, { printers: store });
  const client = () => store.client('Prueba');

  it('conecta, la clave sirve y dice qué software es', async () => {
    await store.save({
      name: 'Prueba',
      kind: PRINTER_KIND,
      url: PRINTER_URL,
      ...(PRINTER_KEY ? { key: PRINTER_KEY } : {}),
    });
    const v = await client().test();
    expect(v).toMatch(PRINTER_KIND === 'octoprint' ? /OctoPrint/ : /Moonraker/);
  }, 30_000);

  it('lee el estado (en línea, temperaturas) y la herramienta printer lo muestra', async () => {
    const st = await client().status();
    expect(st.online, st.error ?? st.state).toBe(true);
    expect(st.nozzle, 'No llegó la temperatura de la boquilla').toBeTruthy();
    const r = await tool({ action: 'status', printer: 'Prueba' });
    expect(r.ok, r.content).toBe(true);
    const list = await tool({ action: 'list' });
    expect(list.content).toContain('Prueba');
  }, 30_000);

  it(
    'envía un G-code sin imprimirlo',
    async () => {
      writeFileSync(join(tmp, 'zinarix-prueba.gcode'), SAFE_GCODE);
      const r = await tool({ action: 'send', printer: 'Prueba', path: 'zinarix-prueba.gcode' });
      expect(r.ok, r.content).toBe(true);
      expect((await client().status()).printing).toBe(false);
    },
    2 * 60_000,
  );

  it.skipIf(!PRINTER_RUN)(
    'imprime el G-code seguro, lo pausa, lo reanuda y lo cancela',
    async () => {
      const until = async (ok: (s: Awaited<ReturnType<PrinterClient['status']>>) => boolean) => {
        for (let i = 0; i < 40; i++) {
          const s = await client().status();
          if (ok(s)) return s;
          await sleep(500);
        }
        return client().status();
      };
      const sent = await tool({
        action: 'send',
        printer: 'Prueba',
        path: 'zinarix-prueba.gcode',
        start: true,
      });
      expect(sent.ok, sent.content).toBe(true);
      expect((await until((s) => s.printing)).printing).toBe(true);
      const busy = await tool({
        action: 'send',
        printer: 'Prueba',
        path: 'zinarix-prueba.gcode',
        start: true,
      });
      expect(busy.ok, 'No debe empezar otra impresión con una en curso').toBe(false);
      expect((await tool({ action: 'pause', printer: 'Prueba' })).ok).toBe(true);
      expect((await until((s) => s.paused)).paused).toBe(true);
      expect((await tool({ action: 'resume', printer: 'Prueba' })).ok).toBe(true);
      expect((await until((s) => !s.paused && s.printing)).printing).toBe(true);
      expect((await tool({ action: 'cancel', printer: 'Prueba' })).ok).toBe(true);
      const end = await until((s) => !s.printing && !s.paused);
      expect(end.printing).toBe(false);
    },
    3 * 60_000,
  );

  it('una clave equivocada se rechaza con un mensaje claro', async (ctx) => {
    if (!PRINTER_KEY) ctx.skip(); // Moonraker sin clave: nada que probar
    const bad = new PrinterClient(
      { id: 'x', name: 'Prueba', kind: PRINTER_KIND, url: PRINTER_URL },
      'clave-equivocada',
    );
    const st = await bad.status();
    expect(st.online).toBe(false);
    expect(st.error).toMatch(/clave de API|401|403/);
  }, 30_000);
});

// Keep the fixture honest: it prints what the board tests wait for.
describe('sketch de prueba', () => {
  it('saluda, imprime números y contesta pong', () => {
    const src = readFileSync(join(__dirname, 'fixtures', 'hw-echo', 'src', 'main.cpp'), 'utf8');
    expect(src).toContain('"ZINARIX-HW-OK "');
    expect(src).toContain('"pong "');
    expect(src).toContain('"n:"');
    const ini = readFileSync(join(__dirname, 'fixtures', 'hw-echo', 'platformio.ini'), 'utf8');
    for (const env of ['uno', 'nano', 'esp32dev', 'esp8266', 'pico', 'bluepill'])
      expect(ini).toContain(`[env:${env}]`);
  });

  it('el G-code de la prueba de impresora no calienta ni mueve', () => {
    expect(SAFE_GCODE).not.toMatch(/^\s*(M10[49]|M1[49]0|G[0-3]\b|G28)/m);
  });
});
