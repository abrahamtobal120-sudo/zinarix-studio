# packages/server

Vacío por ahora: no tiene `package.json` y no se compila. Es el lugar previsto para el servidor de la versión web y de los agentes en la nube (fases 8 y 9 de [docs/README-LO-QUE-FALTA.md](../../docs/README-LO-QUE-FALTA.md)).

Lo que ya existe y no vive aquí:

- **Cuentas y licencias:** las funciones de `website/api/` (Vercel) con la base de datos de Supabase.
- **Control desde el teléfono:** el servidor local que levanta la app de escritorio (`apps/desktop/src/main/phone/`).
- **Zinarix como servidor MCP:** `omni mcp` en la CLI (servidor MCP por stdio).

El núcleo de IA está en `packages/core`; cuando este servidor exista, solo debe consumirlo.
