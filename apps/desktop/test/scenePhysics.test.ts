import { describe, expect, it } from 'vitest';
import { makeMesh, newScene, poseAt, sanitizeScene, LIMITS } from '../src/shared/scene3d';
import { bakePhysics, simplifyKeys } from '../src/shared/scenePhysics';
import { applyScene3dOps } from '../src/shared/scene3dAgent';

const scene = () =>
  newScene({
    duration: 4,
    fps: 30,
    nodes: [
      makeMesh('box', { id: 'caja', position: [0, 3, 0], rotation: [10, 0, 25] }),
      makeMesh('sphere', { id: 'bola', position: [2, 5, 0] }),
      makeMesh('plane', { id: 'piso', scale: [10, 10, 1] }),
    ],
  });

describe('scenePhysics', () => {
  it('bakes a fall onto the ground into keys that end at rest', () => {
    const r = bakePhysics(scene());
    expect(r.moved.sort()).toEqual(['bola', 'caja']);
    expect(r.obstacles).toEqual(['piso']);
    const caja = r.scene.nodes.find((n) => n.id === 'caja')!;
    expect(caja.keys?.py?.length).toBeGreaterThan(3);
    expect(caja.keys!.py!.length).toBeLessThanOrEqual(LIMITS.keys);
    const start = poseAt(caja, 0);
    expect(start.position[1]).toBeCloseTo(3, 3);
    const end = poseAt(caja, 4);
    expect(end.position[1]).toBeGreaterThan(0.45);
    expect(end.position[1]).toBeLessThan(0.6);
    const bola = r.scene.nodes.find((n) => n.id === 'bola')!;
    expect(poseAt(bola, 4).position[1]).toBeCloseTo(0.5, 1);
    // the plane got no keys and the scene stays valid
    expect(r.scene.nodes.find((n) => n.id === 'piso')!.keys).toBeUndefined();
    expect(sanitizeScene(r.scene).nodes.find((n) => n.id === 'caja')!.keys?.py?.length).toBe(
      caja.keys!.py!.length,
    );
  });

  it('only moves the given ids; the others are obstacles', () => {
    const s = scene();
    s.nodes.push(makeMesh('box', { id: 'mesa', position: [0, 0.5, 0], scale: [3, 1, 3] }));
    const r = bakePhysics(s, { ids: ['caja'] });
    expect(r.moved).toEqual(['caja']);
    const caja = r.scene.nodes.find((n) => n.id === 'caja')!;
    // it lands on the table (top at y = 1), not on the ground
    expect(poseAt(caja, 4).position[1]).toBeGreaterThan(1.4);
    expect(r.scene.nodes.find((n) => n.id === 'bola')!.keys).toBeUndefined();
  });

  it('without ground things keep falling', () => {
    const r = bakePhysics(scene(), { ids: ['bola'], ground: false, duration: 1 });
    expect(
      poseAt(
        r.scene.nodes.find((n) => n.id === 'bola')!,
        1,
      ).position[1],
    ).toBeLessThan(1);
    expect(r.settledAt).toBeNull();
  });

  it('simplifies curves to at most the key limit', () => {
    const samples = Array.from({ length: 600 }, (_, i) => ({ t: i / 60, v: Math.sin(i / 7) }));
    const k = simplifyKeys(samples, 0.001, 100);
    expect(k.length).toBeLessThanOrEqual(100);
    expect(k[0]).toEqual(samples[0]);
    expect(
      simplifyKeys(
        samples.map((x) => ({ ...x, v: 2 })),
        0.01,
      ),
    ).toHaveLength(1);
  });

  it('is an agent op that names nodes and gives a throw velocity', () => {
    const r = applyScene3dOps(scene(), [
      { op: 'physics', ids: ['caja'], velocity: { caja: [3, 0, 0] }, bounce: 0.1 },
    ]);
    expect(r.log[0]).toMatch(/physics baked for caja/);
    expect(r.summary).toContain('física');
    const caja = r.scene.nodes.find((n) => n.id === 'caja')!;
    expect(poseAt(caja, 4).position[0]).toBeGreaterThan(0.5);
    expect(() => applyScene3dOps(scene(), [{ op: 'physics', ids: ['nada'] }])).toThrow(/no node/);
  });
});

describe('scenePhysics at rest', () => {
  it('leaves an object that is already resting without keys', () => {
    const s = newScene({ nodes: [makeMesh('box', { id: 'quieto', position: [0, 0.5, 0] })] });
    const r = bakePhysics(s);
    expect(r.moved).toEqual([]);
    expect(r.still).toEqual(['quieto']);
    expect(r.scene.nodes[0]!.keys).toBeUndefined();
  });
});
