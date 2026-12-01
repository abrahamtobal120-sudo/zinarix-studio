// Zinarix Studio — sketch de prueba para hardware real.
// - Cada 2 s:   "ZINARIX-HW-OK <entorno> <n>"  (la prueba sabe que subió ESTE sketch)
// - Cada 0,5 s: "n:<n>,t:<segundos>"           (números para la gráfica y serial_monitor values)
// - Si recibe una línea "ping <texto>", responde "pong <texto>" (prueba de enviar).
#include <Arduino.h>

#define ZX_STR2(x) #x
#define ZX_STR(x) ZX_STR2(x)
#ifndef ZX_ENV
#define ZX_ENV unknown
#endif

static unsigned long lastHello = 0, lastValue = 0, n = 0;
static char line[64];
static unsigned int len = 0;

void setup() {
  Serial.begin(115200);
#ifdef LED_BUILTIN
  pinMode(LED_BUILTIN, OUTPUT);
#endif
}

void loop() {
  unsigned long now = millis();
  if (now - lastValue >= 500) {
    lastValue = now;
    n++;
    Serial.print("n:");
    Serial.print(n);
    Serial.print(",t:");
    Serial.println(now / 1000.0, 1);
#ifdef LED_BUILTIN
    digitalWrite(LED_BUILTIN, (n & 1) ? HIGH : LOW);
#endif
  }
  if (now - lastHello >= 2000 || lastHello == 0) {
    lastHello = now == 0 ? 1 : now;
    Serial.print("ZINARIX-HW-OK ");
    Serial.print(ZX_STR(ZX_ENV));
    Serial.print(' ');
    Serial.println(n);
  }
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      line[len] = 0;
      if (strncmp(line, "ping ", 5) == 0) {
        Serial.print("pong ");
        Serial.println(line + 5);
      }
      len = 0;
    } else if (len < sizeof(line) - 1) {
      line[len++] = c;
    }
  }
}
