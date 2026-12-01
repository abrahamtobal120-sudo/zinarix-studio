# Cómo contribuir a Zinarix Studio

## Antes de abrir un pull request

```bash
pnpm install
pnpm build
pnpm typecheck && pnpm lint && pnpm format:check
pnpm vitest run
```

Para la app de escritorio hay además pruebas con la app compilada (`apps/desktop/scripts/`): `e2e.mjs`, `keyboard-walk.mjs`, `a11y-axe.mjs` y `visual-regression.mjs`. Qué comprueba cada una: [docs/rediseno/ACCESIBILIDAD.md](docs/rediseno/ACCESIBILIDAD.md).

## Ramas

Un cambio, una rama (`rediseno/ui-2`, `arreglo/contraste-video`…) y un pull request hacia `main`. El CI corre en Windows, macOS y Linux y tiene que pasar antes de fusionar.

## Mensajes de commit

El historial sirve para saber qué cambió y para deshacerlo sin tocar lo demás. Por eso cada commit dice qué hace:

- **Título:** de 10 a 100 caracteres, en español, diciendo qué cambia para quien usa la app o para quien lee el código. Si es parte de un plan, empieza con su código: `Fase 3.2: …`, `Rediseño F8.1.2: …`.
- **Línea en blanco** y, si hace falta, un cuerpo con el porqué y lo que conviene saber (qué se probó, qué quedó pendiente).
- **No:** una letra (`t`, `g`), `wip`, `fix`, `cambios`, `varios`.

Ejemplos:

```text
Fase 3.2: FFmpeg con SHA-256 fijo en los instaladores

dist, build-editions y build-especial se niegan a empaquetar un FFmpeg
distinto del de ffmpeg-static b6.1.1. Prueba con un binario alterado.
```

```text
Rediseño F8.1.2: los separadores dicen su posición (aria-valuenow)
```

El CI revisa los commits que agrega cada pull request (`node scripts/check-commits.mjs origin/main..HEAD`); los anteriores al 2026-12-01 no se revisan. Para revisarlo en tu PC antes de cada commit:

```bash
printf '#!/bin/sh\nnode scripts/check-commits.mjs --message "$(cat "$1")"\n' > .git/hooks/commit-msg
chmod +x .git/hooks/commit-msg
```

## Seguridad

Para avisar de una vulnerabilidad, mira [SECURITY.md](SECURITY.md). Nunca subas llaves ni contraseñas: el Centro de seguridad de la app revisa los secretos del repositorio, y los valores falsos de las pruebas llevan `// zinarix-ignore` en la línea de arriba.
