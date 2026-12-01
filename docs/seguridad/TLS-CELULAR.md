# Cifrado del servidor del celular (D1): diseño

**Estado:** diseño decidido el 2026-11-30 (Fase 3.4); la implementación va después de publicar la 0.7.0.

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
