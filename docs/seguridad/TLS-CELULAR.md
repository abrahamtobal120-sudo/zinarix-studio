# Cifrado del servidor del celular (D1): diseño

**Estado:** diseño decidido el 2026-11-30 (Fase 3.4) e **implementado** el mismo día (ver "Lo que se hizo" al final).

## El problema

La app de escritorio abre un servidor en la red local (`apps/desktop/src/main/phone/phone.ts`, puerto 47390, en `0.0.0.0`) para que el celular controle Zinarix: chats, aprobaciones del agente y, si se activa, la terminal. Hoy va por **HTTP sin cifrar**. Quien esté en la misma red (un café, la red de una oficina) puede:

- leer lo que se escribe y lo que responde la IA;
- copiar el token del celular emparejado y usarlo (caduca a los 30 días sin uso, la terminal viene apagada y el celular no puede activar "acceso total", pero puede aprobar acciones);
- cambiar la página que recibe el navegador del celular e inyectar código.

Lo que ya hay: el emparejamiento con PIN (`pairing.ts`) y un túnel opcional con `cloudflared` (`tunnel.ts`, binario con SHA-256 fijo) que da una dirección `https://` pública.

## Lo que se descartó

- **Cifrar solo el contenido de la API** con una llave sacada del token: protege la app Android, pero la página que abre el navegador sigue llegando por HTTP y alguien en la red puede cambiarla para robar el token. No cierra el problema para el navegador.
- **Un certificado de una autoridad pública para la IP local:** no se puede (las autoridades no firman direcciones privadas).
- **HTTPS con certificado propio para el navegador:** el navegador muestra un aviso de "no es seguro" que hay que aceptar a mano en cada celular; enseña a la gente a ignorar ese aviso.

## La decisión

1. **App Android (Zinarix Remote): HTTPS con certificado propio fijado al emparejar.**
   - La primera vez que se activa el control desde el celular, el escritorio crea un par de llaves y un certificado propio (ECDSA P-256, válido 10 años) y los guarda en la carpeta de datos, con permisos solo para el usuario. Para crearlo sin dependencias nuevas se usa `crypto.generateKeyPairSync` y un certificado X.509 armado a mano en DER (unas 150 líneas, con pruebas contra `crypto.X509Certificate`).
   - El servidor escucha en **HTTPS** en el mismo puerto.
   - El código QR de emparejamiento lleva, además de la dirección y el PIN, la **huella SHA-256 del certificado**. La app Android solo acepta ese certificado (fijado), nunca el sistema de confianza del teléfono. Si la huella no coincide, no envía nada y pide volver a emparejar.
   - Volver a crear el certificado (botón en Ajustes → Celular) obliga a emparejar de nuevo todos los teléfonos.
2. **Navegador del celular: solo por el túnel.** La página web para navegador se sirve únicamente por la dirección `https://` del túnel. En la red local, el servidor deja de servir la página por HTTP y muestra en su lugar un aviso con el enlace al túnel y a la app Android.
3. **Transición:** una opción "Permitir navegador en la red local sin cifrar (no recomendado)" mantiene el comportamiento de hoy, apagada por defecto y con un aviso visible mientras esté encendida.

## Pruebas que tendrá

- El certificado generado lo lee `crypto.X509Certificate`, su huella coincide con la del QR y caduca en la fecha esperada.
- Con el emulador de Android (`%TEMP%\zs-android`): la app empareja con el certificado bueno, y con un certificado distinto en el mismo puerto **se niega** a conectar.
- Una petición HTTP sin cifrar a la API en la red local responde con el aviso, nunca con datos.

## Archivos que tocará

`apps/desktop/src/main/phone/phone.ts` (servidor HTTPS), un `phoneCert.ts` nuevo (certificado), `pairing.ts` (huella en el QR), `phonePage.ts` (aviso para el navegador), `apps/remote-android/` (fijado del certificado con un `X509TrustManager` propio) y Ajustes → Celular.

## Lo que se hizo (2026-11-30)

- **Certificado** (`apps/desktop/src/main/phone/phoneCert.ts`): llave ECDSA P-256 con `crypto.generateKeyPairSync` y certificado X.509 v3 autofirmado armado a mano en DER (CN "Zinarix Studio", 10 años desde un día antes de crearlo para relojes atrasados, `basicConstraints` sin CA, `keyUsage` firma digital, `extKeyUsage` servidor, `subjectAltName` con `localhost`, `127.0.0.1` y las IP de la red al crearlo; solo informativo, porque la app fija la huella y no la dirección). Se crea la primera vez que se enciende el control desde el celular y se guarda en `phone-cert.json` junto a `phone-remote.json` en la carpeta de datos, escrito con modo `0600` (en Windows la carpeta de datos del usuario ya es solo suya).
- **Servidor** (`phone.ts`): un solo puerto (47390) que mira el primer byte de cada conexión: un saludo TLS (`0x16`) va al servidor HTTPS con ese certificado; lo demás, al de HTTP. Se eligió así (y no un segundo puerto) porque el túnel (`cloudflared --url http://127.0.0.1:47390`, o el túnel propio que el usuario apuntó a `http://localhost:47390`) sigue funcionando sin cambiar nada, los enlaces guardados no cambian de puerto y el modo "sin cifrar" opcional no abre otro puerto en el firewall.
  - HTTP sin cifrar desde la red: `GET` de páginas → aviso estático (sin script ni datos) con el enlace a la app Android y, si el túnel está encendido, a su dirección **sin** la llave; `/api/*` → `426` con un mensaje y nada más, incluido `/api/pair` (el PIN no viaja en claro). La APK tampoco se ofrece por HTTP en la red (alguien en la Wi-Fi podría cambiarla); la tarjeta de la app la descarga por el túnel o, si no hay túnel, de GitHub.
  - HTTPS en la red: la API completa. La página del panel solo para la app (agente `ZinarixRemote/`); un navegador que haya aceptado el aviso de "no es seguro" recibe el mismo aviso.
  - HTTP desde `127.0.0.1` (el túnel): igual que antes.
  - Opción "Permitir navegador en la red local sin cifrar (no recomendado)" (`lanBrowser` en `phone-remote.json`, apagada por defecto): devuelve el comportamiento anterior por HTTP en el mismo puerto; Ajustes → Celular muestra un aviso con la dirección `http://` mientras está encendida. Al apagarla se cortan las conexiones HTTP de la red que siguieran abiertas.
- **Enlace / QR** (Ajustes → Celular → Misma red Wi-Fi): `https://<IP>:<puerto>/#fp=<SHA-256 del certificado en hex>`; debajo se ve el principio de la huella. La huella va después del `#`, así que nunca se envía al servidor.
- **Regenerar certificado** (Ajustes → Celular → Cifrado en la red local; IPC `phone:regenerateCert`): crea uno nuevo, lo pone en el servidor en marcha (`setSecureContext`), corta las conexiones HTTPS abiertas y desempareja todos los celulares (también cambia la llave del enlace de internet).
- **App Android** (`apps/remote-android`): `Link.java` acepta `https://<IP privada>` solo con `#fp=<64 hex>` y guarda la huella con el enlace; `MainActivity.onReceivedSslError` hace `proceed()` solo si la dirección es la del enlace y el SHA-256 del certificado presentado es la huella guardada (comparación en tiempo constante, `Pin.java`); si no, `cancel()` y la pantalla "Volver a emparejar" sin reintentos automáticos. Al cambiar de enlace se borran las decisiones de certificados del WebView. Volver a emparejar la misma computadora reemplaza la entrada vieja de la lista. La app no hace llamadas HTTPS nativas hoy (todo pasa por el WebView); para cuando las haya, `Pin.trustManager(huella)` es un `X509TrustManager` que solo confía en ese certificado. Los enlaces `http://` viejos siguen abriendo y muestran el aviso de la computadora.

### Verificado

- `apps/desktop/test/phone-cert.test.ts`: `crypto.X509Certificate` lo lee (sujeto, emisor, no-CA, curva P-256, SAN, `extKeyUsage`, firma propia y llave correcta), la huella es el SHA-256 del DER, fechas exactas (incluido `GeneralizedTime` desde 2050), uno nuevo cada vez, se guarda y se regenera.
- `apps/desktop/test/phone-remote.test.ts` (ahora todo por HTTPS con un cliente que fija la huella antes de mandar nada): la huella del enlace es la del certificado guardado y no cambia al reiniciar; HTTPS con la huella fijada funciona y un cliente con otra huella no conecta; HTTP sin cifrar desde la red devuelve el aviso (sin `<script>`) y `426` sin datos para `/api/me`, `/api/caps`, `/api/repos`, `/api/events` y `/api/pair`, aunque lleve un token válido; un navegador por el HTTPS de la red recibe el aviso; el túnel sigue entrando por HTTP en `127.0.0.1`; la opción "sin cifrar" devuelve el modo anterior y al apagarla vuelve el `426`; regenerar cambia la huella, el celular con la vieja se niega y su token deja de valer, y tras reiniciar se sirve el nuevo.
- App Android: pruebas JVM (`app/src/test/.../PinTest.java`, `gradle testDebugUnitTest`) con dos certificados hechos por `phoneCert.ts`: huella, aceptar solo el fijado, limpieza del formato y el `X509TrustManager`. `assembleDebug lintDebug` sin avisos nuevos.
- Emulador (Android 15, `%TEMP%\zs-android`, `adb reverse tcp:47390`): con el enlace `https://127.0.0.1:47390/#fp=…` la app abrió el panel por HTTPS, se emparejó con el PIN y recibió los chats. Luego se apagó el servidor y en el mismo puerto se sirvió otro certificado: la app mostró "Volver a emparejar" (también al tocar "Reintentar") y el servidor impostor **no recibió ninguna petición**. Con el enlace nuevo (huella del otro certificado) la app volvió a conectar y la lista de computadoras quedó con una sola entrada.

### Pendiente

- Escanear el QR de la red con la cámara abre el navegador, que muestra el aviso de certificado: el enlace se pega o se comparte con la app (no hay lector de QR propio ni esquema de enlace para abrirla directo).
- La CI de Android compila y pasa lint, pero todavía no corre `testDebugUnitTest`.
