import { describe, expect, it } from 'vitest';
import {
  World,
  eulerFromQuat,
  quatFromEuler,
  seeded,
  type ShapeDesc,
} from '../src/shared/physics3d';

const run = (w: World, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) w.update(1 / 60);
};

describe('physics3d', () => {
  it('a box falls and rests on the ground', () => {
    const w = new World();
    w.addGround();
    const b = w.add({ shape: { kind: 'box', hx: 0.5, hy: 0.5, hz: 0.5 }, position: { y: 3 } });
    run(w, 4);
    expect(b.pos.y).toBeGreaterThan(0.45);
    expect(b.pos.y).toBeLessThan(0.55);
    expect(b.sleeping).toBe(true);
  });

  it('every shape comes to rest above the ground', () => {
    const shapes: ShapeDesc[] = [
      { kind: 'sphere', r: 0.5 },
      { kind: 'box', hx: 1, hy: 0.2, hz: 0.4 },
      { kind: 'cylinder', r: 0.5, h: 1 },
      { kind: 'cone', r: 0.5, h: 1 },
      { kind: 'tet', s: 0.4 },
    ];
    for (const shape of shapes) {
      const w = new World();
      w.addGround();
      const b = w.add({ shape, position: { y: 2 }, rotation: [20, 10, 30] });
      run(w, 8);
      expect(b.pos.y, shape.kind).toBeGreaterThan(0.1);
      expect(b.pos.y, shape.kind).toBeLessThan(1.2);
      expect(Math.hypot(b.vel.x, b.vel.y, b.vel.z), shape.kind).toBeLessThan(0.3);
    }
  });

  it('stacks three boxes into a stable tower', () => {
    const w = new World();
    w.addGround();
    const boxes = [0, 1, 2].map((i) =>
      w.add({ shape: { kind: 'box', hx: 0.5, hy: 0.5, hz: 0.5 }, position: { y: 0.5 + i * 1.01 } }),
    );
    run(w, 5);
    boxes.forEach((b, i) => {
      expect(b.pos.y).toBeCloseTo(0.5 + i, 1);
      expect(Math.abs(b.pos.x)).toBeLessThan(0.05);
    });
    expect(w.settled()).toBe(true);
  });

  it('static bodies never move and a ramp makes a ball roll sideways', () => {
    const w = new World();
    w.addGround();
    const ramp = w.add({
      shape: { kind: 'box', hx: 3, hy: 0.1, hz: 1 },
      position: { y: 1 },
      rotation: [0, 0, -20],
      mass: 0,
    });
    const ball = w.add({ shape: { kind: 'sphere', r: 0.3 }, position: { x: -1.5, y: 2.2 } });
    run(w, 2);
    expect(ramp.pos.y).toBe(1);
    expect(ball.pos.x).toBeGreaterThan(-1);
  });

  it('is deterministic', () => {
    const sim = () => {
      const w = new World();
      w.addGround();
      const r = seeded(3);
      for (let i = 0; i < 12; i++)
        w.add({
          shape: i % 2 ? { kind: 'sphere', r: 0.4 } : { kind: 'box', hx: 0.4, hy: 0.4, hz: 0.4 },
          position: { x: r() * 2 - 1, y: 1 + i, z: r() * 2 - 1 },
          rotation: [r() * 90, r() * 90, r() * 90],
        });
      run(w, 3);
      return w.bodies.map((b) => [b.pos.x, b.pos.y, b.pos.z]);
    };
    expect(sim()).toEqual(sim());
  });

  it('planar mode keeps bodies on z = 0', () => {
    const w = new World({ planar: true });
    w.addGround();
    const b = w.add({
      shape: { kind: 'box', hx: 0.5, hy: 0.3, hz: 0.5 },
      position: { y: 2 },
      rotation: [0, 0, 35],
    });
    run(w, 4);
    expect(Math.abs(b.pos.z)).toBeLessThan(1e-9);
    expect(b.pos.y).toBeGreaterThan(0.2);
  });

  it('removes bodies that fall below killY', () => {
    const w = new World({ killY: -5 });
    let gone = 0;
    w.onRemove = () => gone++;
    w.add({ shape: { kind: 'sphere', r: 0.5 }, position: { y: 0 } });
    run(w, 2);
    expect(w.bodies.length).toBe(0);
    expect(gone).toBe(1);
  });

  it('converts Euler angles and quaternions both ways', () => {
    for (const e of [
      [0, 0, 0],
      [30, -40, 70],
      [-120, 10, 5],
      [90, 0, 0],
    ] as [number, number, number][]) {
      const back = eulerFromQuat(quatFromEuler(...e));
      const q1 = quatFromEuler(...e);
      const q2 = quatFromEuler(...back);
      // same rotation (q and -q are equal rotations)
      expect(Math.abs(q1.w * q2.w + q1.x * q2.x + q1.y * q2.y + q1.z * q2.z)).toBeCloseTo(1, 6);
    }
  });
});
