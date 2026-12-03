import { describe, expect, it } from 'vitest';
import { FISICA_JS } from '../src/shared/physics3dSource';
// @ts-expect-error plain .mjs script without types
import { fisicaJs } from '../scripts/gen-fisica.mjs';

describe('physics3dSource', () => {
  it('matches physics3d.ts (run node apps/desktop/scripts/gen-fisica.mjs after editing it)', () => {
    expect(FISICA_JS).toBe(fisicaJs());
  });

  it('is a working ES module without imports', async () => {
    expect(FISICA_JS).not.toMatch(/^\s*import\s/m);
    const url = `data:text/javascript;base64,${Buffer.from(FISICA_JS).toString('base64')}`;
    const m = (await import(/* @vite-ignore */ url)) as typeof import('../src/shared/physics3d');
    const w = new m.World();
    w.addGround();
    const b = w.add({ shape: { kind: 'box', hx: 0.5, hy: 0.5, hz: 0.5 }, position: { y: 2 } });
    for (let i = 0; i < 240; i++) w.update(1 / 60);
    expect(b.pos.y).toBeCloseTo(0.5, 1);
  });
});
