# Zinarix Studio para Windows

La app de escritorio completa para Windows (x64). **Ya se compila sola**; lo que falta es firmarla para que Windows no muestre el aviso de SmartScreen ("Windows protegió tu PC").

- **Identificador:** `dev.zinarix.studio`
- **Funciona en:** Windows 10 y 11 de 64 bits
- **Archivos que salen:** `Zinarix-Studio-<versión>-x64.exe` (instalador) y el `.zip` (portátil y para las actualizaciones)
- **Código:** [`apps/desktop`](../../apps/desktop) (el mismo de Mac y Linux)
- **Compilación automática:** `.github/workflows/release.yml` (con cada versión) y `.github/workflows/plataformas.yml` (todas las plataformas a la vez)

## Compilar

En esta PC (deja el instalador en `plataformas/windows/salida/`):

```sh
node plataformas/compilar-todo.mjs windows
```

En GitHub: **Actions → Todas las plataformas → Run workflow** (escribe `windows` o déjalo con todas). El instalador queda en el artefacto `zinarix-windows`.

## Estado

| Cosa                            | Estado                   |
| ------------------------------- | ------------------------ |
| Instalador x64 (NSIS) y .zip    | Listo, en cada versión   |
| Firma de la descarga (minisign) | Lista (secretos puestos) |
| Firma de código (Authenticode)  | Falta: pasos de abajo    |

Sin firma de código la app funciona, pero al instalarla SmartScreen dice "Windows protegió tu PC" → **Más información → Ejecutar de todas formas**. En las PC con **Control inteligente de aplicaciones** (Smart App Control) encendido, Windows no deja abrir apps sin firma.

## Firmar, paso a paso (una de las dos opciones)

### Opción 1. Azure Trusted Signing (la más barata, unos 10 USD al mes)

1. Crea una cuenta de Azure y un recurso **Trusted Signing Account** (<https://portal.azure.com>).
2. Haz la **validación de identidad** (persona u organización). Tarda unos días.
3. Crea un **Certificate profile** de tipo _Public Trust_.
4. Crea una **App registration** (service principal) con el rol **Trusted Signing Certificate Profile Signer** en la cuenta.
5. Pon los secretos en GitHub:

   ```sh
   gh secret set AZURE_TENANT_ID --body "..."
   gh secret set AZURE_CLIENT_ID --body "..."
   gh secret set AZURE_CLIENT_SECRET --body "..."
   gh secret set AZURE_SIGNING_ENDPOINT --body "https://wus2.codesigning.azure.net"
   gh secret set AZURE_SIGNING_ACCOUNT --body "nombre-de-la-cuenta"
   gh secret set AZURE_SIGNING_PROFILE --body "nombre-del-perfil"
   gh secret set AZURE_SIGNING_PUBLISHER --body "CN=Tu Nombre, O=Tu Nombre, L=Ciudad, C=MX"
   ```

### Opción 2. Un certificado de firma de código (.pfx)

1. Cómpralo a una autoridad (Certum, Sectigo, SSL.com…). Desde 2023 vienen en llave USB o en la nube; pide el que se pueda usar desde GitHub.
2. Pon los secretos:

   ```sh
   base64 -w0 certificado.pfx | gh secret set WIN_CSC_LINK
   gh secret set WIN_CSC_KEY_PASSWORD --body "la contraseña del .pfx"
   ```

Con cualquiera de las dos, la siguiente versión (etiqueta `v…`, mira [`../LEEME.md`](../LEEME.md)) sale firmada.

## Problemas comunes

| Mensaje                                        | Solución                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| "Windows protegió tu PC"                       | Falta la firma de código. Mientras: **Más información → Ejecutar de todas formas**.             |
| Control inteligente de aplicaciones la bloquea | Solo se quita firmándola. Para probar en tu PC: `pnpm desktop` (corre la app sin instalarla).   |
| `unable to get local issuer certificate`       | Un antivirus revisa el HTTPS: `dist.mjs` ya usa los certificados de Windows; vuelve a correrlo. |
