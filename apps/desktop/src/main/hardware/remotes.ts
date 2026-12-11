import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import {
  isIPv4,
  otaHost,
  validHost,
  validOtaPassword,
  validTcpPort,
  type PioRemote,
} from '../../shared/platformio.js';

/**
 * Boards over Wi-Fi (ESP32 / ESP8266 with ArduinoOTA): the saved devices, their OTA password
 * (in the system keychain, never in the JSON), name resolution, a reachability check and the
 * helper header the sketch includes so the board accepts OTA uploads and serves its serial
 * output on a TCP port (telnet) that the monitor opens as socket://host:port.
 */

export interface Secret {
  get(): string | null;
  set(v: string): void;
  delete(): void;
}

interface Saved {
  id: string;
  name: string;
  host: string;
  otaPort: number | null;
  monitorPort: number | null;
}

export interface RemoteInput {
  id?: string;
  name: string;
  host: string;
  otaPort?: number | null;
  monitorPort?: number | null;
  /** undefined = keep the saved one, '' = remove it. */
  password?: string;
}

export class RemoteStore {
  constructor(
    private readonly file: string,
    private readonly secretFor: (id: string) => Secret,
  ) {}

  private read(): Saved[] {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      return [];
    }
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (r): r is Saved =>
          !!r &&
          typeof r === 'object' &&
          typeof r.id === 'string' &&
          typeof r.host === 'string' &&
          validHost(r.host),
      )
      .map((r) => ({
        id: r.id,
        name: String(r.name || r.host).slice(0, 60),
        host: r.host,
        otaPort: validTcpPort(r.otaPort) ? r.otaPort : null,
        monitorPort: validTcpPort(r.monitorPort) ? r.monitorPort : null,
      }));
  }

  list(): PioRemote[] {
    return this.read().map((r) => ({ ...r, hasPassword: !!this.secretFor(r.id).get() }));
  }

  /** By id, or by name / host (what the AI passes), case-insensitive. */
  find(idOrName: string): PioRemote | null {
    const all = this.list();
    const q = idOrName.trim().toLowerCase();
    return (
      all.find((r) => r.id === idOrName) ??
      all.find((r) => r.name.toLowerCase() === q) ??
      all.find((r) => r.host.toLowerCase() === q) ??
      null
    );
  }

  get(idOrName: string): PioRemote {
    const r = this.find(idOrName);
    if (r) return r;
    const all = this.list();
    throw new Error(
      all.length
        ? `No hay un dispositivo Wi-Fi "${idOrName}". Están: ${all.map((x) => x.name).join(', ')}.`
        : 'No hay dispositivos Wi-Fi. Agrega uno en el panel Hardware → Wi-Fi.',
    );
  }

  password(id: string): string | null {
    return this.secretFor(id).get();
  }

  async save(input: RemoteInput): Promise<PioRemote> {
    const host = input.host
      .trim()
      .replace(/^[a-z]+:\/\//i, '')
      .replace(/[:/].*$/, '');
    if (!validHost(host))
      throw new Error('Dirección no válida (IP como 192.168.1.50 o nombre.local).');
    const otaPort = input.otaPort ?? null;
    const monitorPort = input.monitorPort ?? null;
    if (otaPort !== null && !validTcpPort(otaPort)) throw new Error('Puerto OTA no válido.');
    if (monitorPort !== null && !validTcpPort(monitorPort))
      throw new Error('Puerto del monitor no válido.');
    if (input.password && !validOtaPassword(input.password))
      throw new Error('Contraseña OTA no válida: sin espacios, comillas, $, ; ni comas.');
    const list = this.read();
    const id = input.id && list.some((r) => r.id === input.id) ? input.id : randomUUID();
    const saved: Saved = {
      id,
      name: input.name.trim().slice(0, 60) || host,
      host,
      otaPort,
      monitorPort,
    };
    const i = list.findIndex((r) => r.id === id);
    if (i >= 0) list[i] = saved;
    else list.push(saved);
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(list, null, 2));
    if (input.password !== undefined) {
      if (input.password) this.secretFor(id).set(input.password);
      else this.secretFor(id).delete();
    }
    return { ...saved, hasPassword: !!this.secretFor(id).get() };
  }

  async remove(id: string): Promise<void> {
    const list = this.read().filter((r) => r.id !== id);
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(list, null, 2));
    this.secretFor(id).delete();
  }
}

/** The IPv4 of a host (name.local through the OS mDNS resolver), within a few seconds. */
export async function resolveHost(host: string, timeoutMs = 5000): Promise<string> {
  if (isIPv4(host)) return host;
  const found = await Promise.race([
    lookup(host, { family: 4 })
      .then((r) => r.address)
      .catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
  ]);
  if (found) return found;
  throw new Error(
    `No encontré "${host}" en la red. ¿El ESP32 está encendido y en el mismo Wi-Fi? Prueba con su IP.`,
  );
}

/** The address PlatformIO gets as --upload-port: an IP when it resolves, else name.local. */
export async function otaAddress(host: string): Promise<string> {
  try {
    return await resolveHost(host);
  } catch (e) {
    if (otaHost(host)) return host; // espota resolves it itself
    throw e;
  }
}

/** A TCP connection to host:port (the board's monitor bridge) within the timeout. */
export function tcpCheck(host: string, port: number, timeoutMs = 4000): Promise<number> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const s = connect({ host, port });
    const done = (err: Error | null) => {
      clearTimeout(timer);
      s.destroy();
      if (err) reject(err);
      else resolve(Date.now() - t0);
    };
    const timer = setTimeout(() => done(new Error('no respondió')), timeoutMs);
    s.once('connect', () => done(null));
    s.once('error', (e: NodeJS.ErrnoException) =>
      done(new Error(e.code === 'ECONNREFUSED' ? 'rechazó la conexión' : e.message)),
    );
  });
}

export interface RemoteCheck {
  ip: string | null;
  monitor: 'ok' | 'fail' | 'none';
  ms: number | null;
  error: string | null;
}

/** Resolves the host and, when it has one, opens its monitor port once. */
export async function checkRemote(r: {
  host: string;
  monitorPort: number | null;
}): Promise<RemoteCheck> {
  let ip: string;
  try {
    ip = await resolveHost(r.host);
  } catch (e) {
    return { ip: null, monitor: 'none', ms: null, error: (e as Error).message };
  }
  if (!r.monitorPort) return { ip, monitor: 'none', ms: null, error: null };
  try {
    const ms = await tcpCheck(ip, r.monitorPort);
    return { ip, monitor: 'ok', ms, error: null };
  } catch (e) {
    return {
      ip,
      monitor: 'fail',
      ms: null,
      error: `El monitor (puerto ${r.monitorPort}) ${(e as Error).message}.`,
    };
  }
}

export const REMOTE_HEADER = 'VarenRemote.h';

/** include/VarenRemote.h of a project (kept when it already exists). Returns its path. */
export async function writeRemoteHeader(
  projectAbs: string,
): Promise<{ path: string; created: boolean }> {
  const path = join(projectAbs, 'include', REMOTE_HEADER);
  if (existsSync(path)) return { path, created: false };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, REMOTE_HEADER_TEXT, 'utf8');
  return { path, created: true };
}

/** Usage shown to the user and given to the AI. */
export const REMOTE_USAGE = `#include <Arduino.h>
#include "VarenRemote.h"

void setup() {
  Serial.begin(115200);
  // Wi-Fi, nombre en la red (esp32-sala.local) y contraseña OTA (opcional)
  VarenRemote.begin("MiWiFi", "clave-del-wifi", "esp32-sala", "clave-ota");
}

void loop() {
  VarenRemote.handle();           // siempre: atiende OTA y el monitor por red
  VarenRemote.println("hola");    // sale por USB y por Wi-Fi
  delay(1000);
}`;

const REMOTE_HEADER_TEXT = `#pragma once
// Varen Studio: subir el programa por Wi-Fi (OTA) y monitor serie por red.
//
//   VarenRemote.begin("MiWiFi", "clave", "esp32-sala", "clave-ota");  // en setup()
//   VarenRemote.handle();                                             // en loop(), siempre
//   VarenRemote.println("hola");   // sale por Serial (USB) y por la red
//
// En Varen: panel Hardware → Wi-Fi → agrega "esp32-sala.local" (o su IP). Subir usa OTA
// (puerto 3232 en ESP32, 8266 en ESP8266) y el monitor abre el puerto 23 (telnet).
// La primera vez súbelo por USB; después ya puedes subir por Wi-Fi.
// Mientras VarenRemote.handle() no se llame (un delay() largo, un bucle sin fin), la placa
// no atiende las subidas por Wi-Fi.

#include <Arduino.h>
#if defined(ESP32)
#include <ESPmDNS.h>
#include <WiFi.h>
#elif defined(ESP8266)
#include <ESP8266WiFi.h>
#include <ESP8266mDNS.h>
#else
#error "VarenRemote.h es para ESP32 o ESP8266 (framework arduino)"
#endif
#include <ArduinoOTA.h>

class VarenRemoteClass : public Print {
 public:
  bool begin(const char* ssid, const char* pass, const char* hostname,
             const char* otaPassword = nullptr, uint16_t monitorPort = 23,
             uint32_t waitMs = 20000) {
    _port = monitorPort;
    _name = hostname;
    WiFi.mode(WIFI_STA);
#if defined(ESP32)
    WiFi.setHostname(hostname);
#else
    WiFi.hostname(hostname);
#endif
    WiFi.begin(ssid, pass);
    Serial.printf("[Varen] Conectando a %s", ssid);
    uint32_t t0 = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - t0 < waitMs) {
      delay(250);
      Serial.print('.');
    }
    Serial.println();
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[Varen] Sin Wi-Fi: solo USB por ahora (sigue intentando).");
    } else {
      Serial.printf("[Varen] IP %s  nombre %s.local\\n", WiFi.localIP().toString().c_str(),
                    hostname);
    }
    ArduinoOTA.setHostname(hostname);
    if (otaPassword && *otaPassword) ArduinoOTA.setPassword(otaPassword);
    ArduinoOTA.onStart([this]() {
      println("[Varen] OTA: recibiendo programa nuevo...");
      if (_client) _client.stop();
    });
    ArduinoOTA.onError([](ota_error_t e) { Serial.printf("[Varen] OTA error %u\\n", e); });
    ArduinoOTA.begin();  // also starts mDNS (_arduino._tcp) so Varen finds the board
    _server = new WiFiServer(_port);
    _server->begin();
    _server->setNoDelay(true);
    MDNS.addService("telnet", "tcp", _port);
    _started = true;
    return WiFi.status() == WL_CONNECTED;
  }

  void handle() {
    if (!_started) return;
    ArduinoOTA.handle();
#if defined(ESP8266)
    MDNS.update();
#endif
    if (_server->hasClient()) {
      if (_client && _client.connected()) _client.stop();  // one monitor at a time
      _client = _server->accept();
      _client.setNoDelay(true);
      _client.printf("[Varen] Conectado a %s\\r\\n", WiFi.getHostname());
    }
  }

  /** The monitor on the network is open. */
  bool remoteConnected() { return _client && _client.connected(); }

  // Text sent from Varen's monitor (the "Enviar" box) when connected over the network.
  int available() { return remoteConnected() ? _client.available() : 0; }
  int read() { return remoteConnected() ? _client.read() : -1; }
  String readStringUntil(char end) { return remoteConnected() ? _client.readStringUntil(end) : String(); }

  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* buf, size_t n) override {
    Serial.write(buf, n);
    if (remoteConnected()) _client.write(buf, n);
    return n;
  }
  using Print::write;

 private:
  WiFiServer* _server = nullptr;
  WiFiClient _client;
  uint16_t _port = 23;
  String _name;
  bool _started = false;
};

static VarenRemoteClass VarenRemote;
`;
