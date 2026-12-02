/**
 * "Simular física" of the 3D studio: runs Zinarix Física (physics3d.ts) on the scene and bakes
 * the motion into position / rotation keyframes, so the result plays in the editor, renders
 * with the viewer or Blender and can be edited (or undone) like any animation.
 *
 * Shapes are approximated by what the engine knows: boxes, spheres, cylinders and cones are
 * exact (spheres take the mean scale), a torus, a 3D text and an imported model become their
 * bounding box, a plane is a thin static board.
 */
import { World, eulerFromQuat, type Body, type ShapeDesc } from './physics3d.js';
import {
  LIMITS,
  poseAt,
  type Keyframe,
  type Node3D,
  type NodeProp,
  type Scene3D,
  type Vec3,
} from './scene3d.js';

export interface PhysicsBakeOptions {
  /** Nodes that move (ids). Default: every visible shape and model except planes. */
  ids?: string[];
  /** Add a ground at y = 0 (default true). */
  ground?: boolean;
  /** Scene second the fall starts (default 0). */
  start?: number;
  /** Seconds to simulate (default: until the end of the scene). */
  duration?: number;
  /** Bounciness 0-1 (default 0.25). */
  restitution?: number;
  /** Friction 0-1.5 (default 0.5). */
  friction?: number;
  /** Gravity in m/s², pointing down (default 9.81). */
  gravity?: number;
  /** Starting velocity per moving node id, m/s. */
  velocities?: Record<string, Vec3>;
}

export interface PhysicsBakeResult {
  scene: Scene3D;
  /** Ids of the nodes that got keyframes. */
  moved: string[];
  /** Ids that were meant to move but barely did (already resting): left without keys. */
  still: string[];
  /** Ids used as fixed obstacles. */
  obstacles: string[];
  /** Scene second when everything came to rest, or null if it was still moving at the end. */
  settledAt: number | null;
}

const abs3 = (v: Vec3): Vec3 => [
  Math.abs(v[0]) || 1e-3,
  Math.abs(v[1]) || 1e-3,
  Math.abs(v[2]) || 1e-3,
];

/** The physics shape of a node with its scale applied (null: it takes no part). */
export function nodeShape(n: Node3D): ShapeDesc | null {
  if (n.kind === 'light' || !n.visible) return null;
  const [sx, sy, sz] = abs3(n.scale);
  if (n.kind === 'model') return { kind: 'box', hx: sx, hy: sy, hz: sz };
  switch (n.shape) {
    case 'sphere':
      return { kind: 'sphere', r: (0.5 * (sx + sy + sz)) / 3 };
    case 'cylinder':
      return { kind: 'cylinder', r: 0.5 * Math.max(sx, sz), h: sy };
    case 'cone':
      return { kind: 'cone', r: 0.5 * Math.max(sx, sz), h: sy };
    case 'torus':
      return { kind: 'box', hx: 0.68 * sx, hy: 0.68 * sy, hz: 0.18 * sz };
    case 'plane':
      return { kind: 'box', hx: 0.5 * sx, hy: 0.5 * sy, hz: 0.01 };
    case 'text': {
      const chars = Math.max(1, (n.text ?? '').length);
      return { kind: 'box', hx: 0.31 * chars * sx, hy: 0.4 * sy, hz: ((n.depth ?? 0.25) / 2) * sz };
    }
    default:
      return { kind: 'box', hx: 0.5 * sx, hy: 0.5 * sy, hz: 0.5 * sz };
  }
}

/** Nodes that move by default: visible shapes and models, not planes. */
export const defaultDynamic = (s: Scene3D): string[] =>
  s.nodes.filter((n) => n.kind !== 'light' && n.visible && n.shape !== 'plane').map((n) => n.id);

/**
 * Keeps the samples needed to redraw the curve within `tol` (Ramer-Douglas-Peucker), raising
 * the tolerance until it fits in `max` keys.
 */
export function simplifyKeys(samples: Keyframe[], tol: number, max = LIMITS.keys): Keyframe[] {
  if (samples.length <= 2) return samples;
  for (let t = tol; ; t *= 1.6) {
    const keep = new Uint8Array(samples.length);
    keep[0] = keep[samples.length - 1] = 1;
    const stack: [number, number][] = [[0, samples.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      const A = samples[a]!,
        B = samples[b]!;
      let worst = -1,
        far = 0;
      for (let i = a + 1; i < b; i++) {
        const k = samples[i]!;
        const v = A.v + ((B.v - A.v) * (k.t - A.t)) / (B.t - A.t || 1);
        const d = Math.abs(k.v - v);
        if (d > far) {
          far = d;
          worst = i;
        }
      }
      if (worst >= 0 && far > t) {
        keep[worst] = 1;
        stack.push([a, worst], [worst, b]);
      }
    }
    const out = samples.filter((_, i) => keep[i]);
    // a flat curve is one key
    if (out.length === 2 && Math.abs(out[0]!.v - out[1]!.v) <= t) return [out[0]!];
    if (out.length <= max) return out;
  }
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Brings an angle (degrees) to within 180° of the previous one, so curves don't jump ±360. */
const unwrap = (prev: number, a: number) => a + 360 * Math.round((prev - a) / 360);

export function bakePhysics(s: Scene3D, o: PhysicsBakeOptions = {}): PhysicsBakeResult {
  const start = Math.min(Math.max(o.start ?? 0, 0), s.duration);
  const span = Math.min(Math.max(o.duration ?? s.duration - start, 0), s.duration - start);
  const dynamic = new Set(
    (o.ids ?? defaultDynamic(s)).filter((id) => s.nodes.some((n) => n.id === id)),
  );
  const restitution = Math.min(Math.max(o.restitution ?? 0.25, 0), 1);
  const friction = Math.min(Math.max(o.friction ?? 0.5, 0), 1.5);
  const world = new World({ gravity: -Math.abs(o.gravity ?? 9.81), killY: -1000 });
  if (o.ground !== false) world.addGround({ half: 500, restitution, friction });

  const bodies = new Map<string, Body>();
  const obstacles: string[] = [];
  for (const n of s.nodes) {
    const shape = nodeShape(n);
    if (!shape) continue;
    const moves = dynamic.has(n.id) && n.shape !== 'plane';
    const pose = poseAt(n, start);
    // a plane lies in its local XY: its board must turn with it
    const v = o.velocities?.[n.id];
    const b = world.add({
      shape,
      position: { x: pose.position[0], y: pose.position[1], z: pose.position[2] },
      rotation: pose.rotation,
      mass: moves ? undefined : 0,
      velocity: moves && v ? { x: v[0], y: v[1], z: v[2] } : undefined,
      restitution,
      friction,
    });
    if (moves) bodies.set(n.id, b);
    else obstacles.push(n.id);
  }

  const props: NodeProp[] = ['px', 'py', 'pz', 'rx', 'ry', 'rz'];
  const samples = new Map<string, Record<string, Keyframe[]>>();
  for (const id of bodies.keys())
    samples.set(id, Object.fromEntries(props.map((p) => [p, [] as Keyframe[]])));
  const record = (t: number) => {
    for (const [id, b] of bodies) {
      const rec = samples.get(id)!;
      const e = eulerFromQuat(b.q);
      const vals = [b.pos.x, b.pos.y, b.pos.z, e[0], e[1], e[2]];
      props.forEach((p, i) => {
        const list = rec[p]!;
        let v = vals[i]!;
        if (i >= 3 && list.length) v = unwrap(list[list.length - 1]!.v, v);
        list.push({ t: round4(t), v: round4(v) });
      });
    }
  };

  const frames = Math.max(1, Math.round(span * s.fps));
  let settledAt: number | null = null;
  record(start);
  for (let f = 1; f <= frames; f++) {
    world.update(1 / s.fps);
    const t = start + f / s.fps;
    if (settledAt === null && bodies.size && [...bodies.values()].every((b) => b.sleeping)) {
      settledAt = round4(t);
      record(t);
      break;
    }
    record(Math.min(t, s.duration));
  }

  // a body that only settled by millimetres (it was already resting) keeps its pose, no keys
  const still = new Set<string>();
  for (const [id, rec] of samples) {
    const range = (p: NodeProp) => {
      const v = rec[p]!.map((k) => k.v);
      return Math.max(...v) - Math.min(...v);
    };
    if (props.every((p) => range(p) < (p.startsWith('r') ? 1 : 0.02))) still.add(id);
  }
  for (const id of still) samples.delete(id);

  const nodes = s.nodes.map((n) => {
    const rec = samples.get(n.id);
    if (!rec) return n;
    const keys = { ...(n.keys ?? {}) };
    for (const p of props) {
      const k = simplifyKeys(rec[p]!, p.startsWith('r') ? 0.25 : 0.002);
      // one key = a constant: keep it as the base value instead
      if (k.length > 1) keys[p] = k;
      else delete keys[p];
    }
    const first = (p: NodeProp) => rec[p]![0]!.v;
    return {
      ...n,
      position: [first('px'), first('py'), first('pz')] as Vec3,
      rotation: [first('rx'), first('ry'), first('rz')] as Vec3,
      ...(Object.keys(keys).length ? { keys } : { keys: undefined }),
    };
  });
  return {
    scene: { ...s, nodes: nodes.map((n) => (n.keys ? n : stripKeys(n))) },
    moved: [...bodies.keys()].filter((id) => !still.has(id)),
    still: [...still],
    obstacles,
    settledAt,
  };
}

function stripKeys(n: Node3D): Node3D {
  const c = { ...n };
  delete c.keys;
  return c;
}
