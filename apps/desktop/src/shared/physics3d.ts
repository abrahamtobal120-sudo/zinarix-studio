/**
 * Zinarix Física: a small 3D rigid-body engine with no libraries, shared by the "web-physics"
 * game template (copied into the game as lib/fisica.js), the "Torre" offline game and the
 * "Simular física" bake of the 3D studio.
 *
 * Adapted from Fable 5 Physics Sandbox (https://github.com/l2icks0r/Fable5PhysicsSandbox,
 * MIT License, Copyright (c) 2026 l2icks0r!): SAT + reference-face clipping for convex
 * polyhedra, analytic spheres, sequential impulses with Coulomb friction, sleeping bodies.
 * Zinarix changes: a full inertia tensor (boxes of any proportion, cylinders, cones, not only
 * shapes with isotropic inertia), static bodies, the ground as a static box, per-body
 * materials, a planar (2D) mode, a sweep-and-prune broad phase, and no randomness (the same
 * input always gives the same motion, so a bake is reproducible).
 *
 * This file must stay self-contained (no imports): scripts/gen-fisica.mjs turns it into the
 * plain JavaScript of the template (shared/physics3dSource.ts).
 */

export interface V3 {
  x: number;
  y: number;
  z: number;
}
export interface Quat {
  w: number;
  x: number;
  y: number;
  z: number;
}

// ───────────────────────── math ─────────────────────────

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
const add = (a: V3, b: V3): V3 => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: V3, b: V3): V3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: V3, s: number): V3 => v3(a.x * s, a.y * s, a.z * s);
const neg = (a: V3): V3 => v3(-a.x, -a.y, -a.z);
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 =>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len2 = (a: V3): number => dot(a, a);
const norm = (a: V3): V3 => mul(a, 1 / (Math.sqrt(len2(a)) || 1));
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

function qMul(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}
function qNormalize(q: Quat): Quat {
  const l = Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z) || 1;
  q.w /= l;
  q.x /= l;
  q.y /= l;
  q.z /= l;
  return q;
}
/** Columns of the rotation matrix: the body's local axes in world space. */
function quatAxes(q: Quat): [V3, V3, V3] {
  const { w, x, y, z } = q;
  return [
    v3(1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)),
    v3(2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)),
    v3(2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)),
  ];
}
function qIntegrate(q: Quat, w: V3, h: number): void {
  const dq = qMul({ w: 0, x: w.x, y: w.y, z: w.z }, q);
  q.w += 0.5 * dq.w * h;
  q.x += 0.5 * dq.x * h;
  q.y += 0.5 * dq.y * h;
  q.z += 0.5 * dq.z * h;
  qNormalize(q);
}

/** Quaternion of Euler angles in degrees, XYZ order (the order three.js and the 3D studio use). */
export function quatFromEuler(xDeg: number, yDeg: number, zDeg: number): Quat {
  const r = Math.PI / 360;
  const c1 = Math.cos(xDeg * r),
    c2 = Math.cos(yDeg * r),
    c3 = Math.cos(zDeg * r);
  const s1 = Math.sin(xDeg * r),
    s2 = Math.sin(yDeg * r),
    s3 = Math.sin(zDeg * r);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

/** Euler angles in degrees, XYZ order, of a quaternion. */
export function eulerFromQuat(q: Quat): [number, number, number] {
  const { w, x, y, z } = q;
  const m11 = 1 - 2 * (y * y + z * z),
    m12 = 2 * (x * y - w * z),
    m13 = 2 * (x * z + w * y);
  const m22 = 1 - 2 * (x * x + z * z),
    m23 = 2 * (y * z - w * x),
    m32 = 2 * (y * z + w * x),
    m33 = 1 - 2 * (x * x + y * y);
  const d = 180 / Math.PI;
  const ry = Math.asin(clamp(m13, -1, 1));
  if (Math.abs(m13) < 0.9999999)
    return [Math.atan2(-m23, m33) * d, ry * d, Math.atan2(-m12, m11) * d];
  return [Math.atan2(m32, m22) * d, ry * d, 0];
}

// ───────────────────────── shapes ─────────────────────────

/** What a body is made of, in its own (local) frame, centred on its centre. */
export type ShapeDesc =
  | { kind: 'sphere'; r: number }
  | { kind: 'box'; hx: number; hy: number; hz: number }
  /** Axis along local Y. `sides` (6-32, default 16) of the polygon that stands for the circle. */
  | { kind: 'cylinder'; r: number; h: number; sides?: number }
  /** Axis along local Y, apex up; the shape is centred on its bounding box like three.js'. */
  | { kind: 'cone'; r: number; h: number; sides?: number }
  /** Regular tetrahedron, vertices at (±s, ±s, ±s). */
  | { kind: 'tet'; s: number };

interface Face {
  v: number[];
  n: V3;
}
interface Convex {
  kind: 'convex';
  verts: V3[];
  faces: Face[];
  edges: { i: number; j: number }[];
  edgeDirs: V3[];
  radius: number;
  /** Principal moments of inertia per unit mass (local axes). */
  inertia: V3;
  volume: number;
}
interface Sphere {
  kind: 'sphere';
  r: number;
  radius: number;
  inertia: V3;
  volume: number;
}
type Shape = Convex | Sphere;

function convex(verts: V3[], loops: number[][], inertia: V3, volume: number): Convex {
  const faces = loops.map((loop) => {
    let n = norm(
      cross(sub(verts[loop[1]!]!, verts[loop[0]!]!), sub(verts[loop[2]!]!, verts[loop[0]!]!)),
    );
    // shapes are centred: flip inward windings so every loop reads counter-clockwise outside
    if (dot(n, verts[loop[0]!]!) < 0) {
      loop = loop.slice().reverse();
      n = neg(n);
    }
    return { v: loop, n };
  });
  const edges: { i: number; j: number }[] = [];
  const edgeDirs: V3[] = [];
  const seen = new Set<string>();
  for (const f of faces)
    for (let k = 0; k < f.v.length; k++) {
      const i = f.v[k]!,
        j = f.v[(k + 1) % f.v.length]!;
      const key = Math.min(i, j) + '_' + Math.max(i, j);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ i, j });
      const d = norm(sub(verts[j]!, verts[i]!));
      if (!edgeDirs.some((e) => len2(cross(e, d)) < 1e-6)) edgeDirs.push(d);
    }
  let radius = 0;
  for (const v of verts) radius = Math.max(radius, Math.sqrt(len2(v)));
  return { kind: 'convex', verts, faces, edges, edgeDirs, radius, inertia, volume };
}

const pos = (n: number, lo: number, hi: number) =>
  Number.isFinite(n) ? clamp(Math.abs(n), lo, hi) : lo;

function prism(r: number, h: number, sides: number, cone: boolean): Convex {
  const verts: V3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    verts.push(v3(Math.cos(a) * r, -h / 2, Math.sin(a) * r));
  }
  const ring = [...Array(sides).keys()];
  if (cone) {
    verts.push(v3(0, h / 2, 0));
    const loops = [ring, ...ring.map((i) => [i, (i + 1) % sides, sides])];
    return convex(
      verts,
      loops,
      v3(
        (3 / 20) * r * r + (3 / 80) * h * h,
        (3 / 10) * r * r,
        (3 / 20) * r * r + (3 / 80) * h * h,
      ),
      (Math.PI * r * r * h) / 3,
    );
  }
  for (let i = 0; i < sides; i++) verts.push(v3(verts[i]!.x, h / 2, verts[i]!.z));
  const loops = [
    ring,
    ring.map((i) => i + sides),
    ...ring.map((i) => [i, (i + 1) % sides, ((i + 1) % sides) + sides, i + sides]),
  ];
  const side = (3 * r * r + h * h) / 12;
  return convex(verts, loops, v3(side, (r * r) / 2, side), Math.PI * r * r * h);
}

function makeShape(d: ShapeDesc): Shape {
  switch (d.kind) {
    case 'sphere': {
      const r = pos(d.r, 0.005, 1e4);
      const i = 0.4 * r * r;
      return {
        kind: 'sphere',
        r,
        radius: r,
        inertia: v3(i, i, i),
        volume: (4 / 3) * Math.PI * r ** 3,
      };
    }
    case 'cylinder':
    case 'cone': {
      const sides = Math.round(clamp(d.sides ?? 16, 6, 32));
      return prism(pos(d.r, 0.005, 1e4), pos(d.h, 0.005, 1e4), sides, d.kind === 'cone');
    }
    case 'tet': {
      const s = pos(d.s, 0.005, 1e4);
      const verts = [v3(s, s, s), v3(s, -s, -s), v3(-s, s, -s), v3(-s, -s, s)];
      const i = 0.4 * s * s;
      return convex(
        verts,
        [
          [0, 1, 2],
          [0, 3, 1],
          [0, 2, 3],
          [1, 3, 2],
        ],
        v3(i, i, i),
        (8 * s ** 3) / 3,
      );
    }
    default: {
      const hx = pos(d.hx, 0.005, 1e4),
        hy = pos(d.hy, 0.005, 1e4),
        hz = pos(d.hz, 0.005, 1e4);
      const verts: V3[] = [];
      // vertex i: bit0 → +x, bit1 → +y, bit2 → +z
      for (let i = 0; i < 8; i++)
        verts.push(v3(i & 1 ? hx : -hx, i & 2 ? hy : -hy, i & 4 ? hz : -hz));
      return convex(
        verts,
        [
          [1, 3, 7, 5],
          [0, 2, 6, 4],
          [2, 3, 7, 6],
          [0, 1, 5, 4],
          [4, 5, 7, 6],
          [0, 1, 3, 2],
        ],
        v3((hy * hy + hz * hz) / 3, (hx * hx + hz * hz) / 3, (hx * hx + hy * hy) / 3),
        8 * hx * hy * hz,
      );
    }
  }
}

// ───────────────────────── bodies ─────────────────────────

export interface BodyOptions {
  shape: ShapeDesc;
  position?: Partial<V3>;
  /** Orientation; or `rotation` in degrees (XYZ). */
  quaternion?: Quat;
  rotation?: [number, number, number];
  velocity?: Partial<V3>;
  angularVelocity?: Partial<V3>;
  /** kg; 0 makes the body static (it never moves). Default: density × volume. */
  mass?: number;
  /** kg/m³-like factor for the default mass (default 1). */
  density?: number;
  /** Bounciness 0-1 (default 0.2). */
  restitution?: number;
  /** Friction coefficient 0-2 (default 0.5). */
  friction?: number;
  /** Anything the caller wants to keep with the body (an id, a mesh…). */
  data?: unknown;
}

export interface Body {
  readonly id: number;
  readonly shape: Shape;
  readonly desc: ShapeDesc;
  pos: V3;
  vel: V3;
  q: Quat;
  angVel: V3;
  readonly isStatic: boolean;
  mass: number;
  invMass: number;
  restitution: number;
  friction: number;
  sleeping: boolean;
  data: unknown;
  /** Bounding-sphere radius. */
  readonly radius: number;
  /** @internal */ axes: [V3, V3, V3];
  /** @internal world inverse inertia, row-major 3×3. */ iw: number[];
  /** @internal */ invInertia: V3;
  /** @internal */ sleepTimer: number;
  /** @internal */ touch: boolean;
  /** @internal world vertices of a convex body (cached per step). */ wv: V3[] | null;
}

const ZERO9 = [0, 0, 0, 0, 0, 0, 0, 0, 0];

/** I⁻¹ in world space: R · diag(invInertia) · Rᵀ. */
function updateInertia(b: Body): void {
  if (b.isStatic || b.invMass === 0) {
    b.iw = ZERO9;
    return;
  }
  const [c0, c1, c2] = b.axes;
  const d = b.invInertia;
  const m = new Array<number>(9);
  const col = (k: 0 | 1 | 2) => (k === 0 ? c0 : k === 1 ? c1 : c2);
  const comp = (v: V3, i: number) => (i === 0 ? v.x : i === 1 ? v.y : v.z);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      m[r * 3 + c] =
        comp(col(0), r) * d.x * comp(col(0), c) +
        comp(col(1), r) * d.y * comp(col(1), c) +
        comp(col(2), r) * d.z * comp(col(2), c);
  b.iw = m;
}
const mat = (m: number[], v: V3): V3 =>
  v3(
    m[0]! * v.x + m[1]! * v.y + m[2]! * v.z,
    m[3]! * v.x + m[4]! * v.y + m[5]! * v.z,
    m[6]! * v.x + m[7]! * v.y + m[8]! * v.z,
  );

const rotateLocal = (b: Body, v: V3): V3 =>
  add(mul(b.axes[0], v.x), add(mul(b.axes[1], v.y), mul(b.axes[2], v.z)));

function worldVerts(b: Body): V3[] {
  if (b.wv) return b.wv;
  const s = b.shape as Convex;
  b.wv = s.verts.map((v) => add(b.pos, rotateLocal(b, v)));
  return b.wv;
}

// ───────────────────────── collision ─────────────────────────

interface Contact {
  a: Body;
  b: Body;
  p: V3;
  /** From a to b. */
  n: V3;
  pen: number;
  e: number;
  mu: number;
  ra: V3;
  rb: V3;
  t1: V3;
  t2: V3;
  imA: number;
  imB: number;
  iA: number[];
  iB: number[];
  massN: number;
  massT1: number;
  massT2: number;
  target: number;
  accN: number;
  accT1: number;
  accT2: number;
}

const ZV = v3();
function contact(a: Body, b: Body, p: V3, n: V3, pen: number): Contact {
  return {
    a,
    b,
    p,
    n,
    pen,
    e: Math.max(a.restitution, b.restitution),
    mu: Math.sqrt(a.friction * b.friction),
    ra: ZV,
    rb: ZV,
    t1: ZV,
    t2: ZV,
    imA: 0,
    imB: 0,
    iA: ZERO9,
    iB: ZERO9,
    massN: 0,
    massT1: 0,
    massT2: 0,
    target: 0,
    accN: 0,
    accT1: 0,
    accT2: 0,
  };
}

function clipPoly(poly: V3[], n: V3, d: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!,
      q = poly[(i + 1) % poly.length]!;
    const dp = dot(p, n) - d,
      dq = dot(q, n) - d;
    if (dp <= 0) out.push(p);
    if (dp * dq < 0) out.push(add(p, mul(sub(q, p), dp / (dp - dq))));
  }
  return out;
}

function closestSegSeg(p1: V3, q1: V3, p2: V3, q2: V3): [V3, V3] {
  const d1 = sub(q1, p1),
    d2 = sub(q2, p2),
    r = sub(p1, p2);
  const a = dot(d1, d1),
    e = dot(d2, d2),
    f = dot(d2, r);
  const c = dot(d1, r),
    b = dot(d1, d2);
  const denom = a * e - b * b;
  let s = denom > 1e-8 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
  let t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = clamp(-c / a, 0, 1);
  } else if (t > 1) {
    t = 1;
    s = clamp((b - c) / a, 0, 1);
  }
  return [add(p1, mul(d1, s)), add(p2, mul(d2, t))];
}

/** Convex vs convex: SAT over face normals and edge crosses, then a contact manifold. */
function convexConvex(A: Body, B: Body): Contact[] {
  const sA = A.shape as Convex,
    sB = B.shape as Convex;
  const vertsA = worldVerts(A),
    vertsB = worldVerts(B);
  const d = sub(B.pos, A.pos);

  let best = {
    sep: -Infinity,
    n: ZV,
    face: null as Face | null,
    ref: A,
    refVerts: vertsA,
    isA: true,
  };
  const faceAxes = (body: Body, s: Convex, verts: V3[], other: V3[], isA: boolean) => {
    for (const f of s.faces) {
      const n = rotateLocal(body, f.n);
      const fd = dot(n, verts[f.v[0]!]!);
      let min = Infinity;
      for (const v of other) min = Math.min(min, dot(n, v));
      const sep = min - fd;
      if (sep > best.sep) best = { sep, n, face: f, ref: body, refVerts: verts, isA };
    }
  };
  faceAxes(A, sA, vertsA, vertsB, true);
  if (best.sep > 0) return [];
  faceAxes(B, sB, vertsB, vertsA, false);
  if (best.sep > 0) return [];

  let edge = { sep: -Infinity, L: ZV, ea: ZV, eb: ZV };
  for (const da of sA.edgeDirs) {
    const ea = rotateLocal(A, da);
    for (const db of sB.edgeDirs) {
      const eb = rotateLocal(B, db);
      let L = cross(ea, eb);
      const l2 = len2(L);
      if (l2 < 1e-8) continue;
      L = mul(L, 1 / Math.sqrt(l2));
      if (dot(L, d) < 0) L = neg(L);
      let maxA = -Infinity,
        minB = Infinity;
      for (const v of vertsA) maxA = Math.max(maxA, dot(L, v));
      for (const v of vertsB) minB = Math.min(minB, dot(L, v));
      const sep = minB - maxA;
      if (sep > 0) return [];
      if (sep > edge.sep) edge = { sep, L, ea, eb };
    }
  }

  // prefer face contacts; take the edge case only when clearly shallower
  if (-edge.sep < -best.sep * 0.95 - 1e-3) {
    const supportEdge = (s: Convex, verts: V3[], dirW: V3, sign: number) => {
      let pick: { i: number; j: number } | null = null,
        top = -Infinity;
      for (const e of s.edges) {
        const ev = sub(verts[e.j]!, verts[e.i]!);
        if (len2(cross(ev, dirW)) > 1e-6 * len2(ev)) continue;
        const proj = sign * (dot(edge.L, verts[e.i]!) + dot(edge.L, verts[e.j]!));
        if (proj > top) {
          top = proj;
          pick = e;
        }
      }
      return pick;
    };
    const eA = supportEdge(sA, vertsA, edge.ea, 1);
    const eB = supportEdge(sB, vertsB, edge.eb, -1);
    if (eA && eB) {
      const [c1, c2] = closestSegSeg(vertsA[eA.i]!, vertsA[eA.j]!, vertsB[eB.i]!, vertsB[eB.j]!);
      return [contact(A, B, mul(add(c1, c2), 0.5), edge.L, -edge.sep)];
    }
  }

  const ref = best.ref;
  const inc = ref === A ? B : A;
  const incS = inc.shape as Convex;
  const incVerts = ref === A ? vertsB : vertsA;
  const refN = best.n;
  const n = best.isA ? refN : neg(refN);
  let incFace = incS.faces[0]!,
    most = Infinity;
  for (const f of incS.faces) {
    const facing = dot(rotateLocal(inc, f.n), refN);
    if (facing < most) {
      most = facing;
      incFace = f;
    }
  }
  let poly = incFace.v.map((i) => incVerts[i]!);
  const loop = best.face!.v;
  const rv = best.refVerts;
  for (let k = 0; k < loop.length && poly.length; k++) {
    const p = rv[loop[k]!]!,
      q = rv[loop[(k + 1) % loop.length]!]!;
    const side = norm(cross(sub(q, p), refN));
    poly = clipPoly(poly, side, dot(side, p));
  }
  const fd = dot(refN, rv[loop[0]!]!);
  const out: Contact[] = [];
  for (const pt of poly) {
    const sep = dot(refN, pt) - fd;
    if (sep < 0) out.push(contact(A, B, pt, n, -sep));
  }
  // keep at most 4 contacts (the deepest and the ones furthest apart): enough for a stable rest
  if (out.length > 4) {
    out.sort((x, y) => y.pen - x.pen);
    const keep = [out[0]!];
    while (keep.length < 4) {
      let far: Contact | null = null,
        fd2 = -1;
      for (const c of out) {
        if (keep.includes(c)) continue;
        let m = Infinity;
        for (const k of keep) m = Math.min(m, len2(sub(c.p, k.p)));
        if (m > fd2) {
          fd2 = m;
          far = c;
        }
      }
      if (!far) break;
      keep.push(far);
    }
    return keep;
  }
  if (!out.length) out.push(contact(A, B, mul(add(A.pos, B.pos), 0.5), n, -best.sep));
  return out;
}

function sphereSphere(A: Body, B: Body): Contact[] {
  const ra = (A.shape as Sphere).r,
    rb = (B.shape as Sphere).r;
  const d = sub(B.pos, A.pos);
  const rs = ra + rb;
  const d2 = len2(d);
  if (d2 >= rs * rs) return [];
  const dist = Math.sqrt(d2) || 1e-9;
  const n = d2 > 1e-18 ? mul(d, 1 / dist) : v3(0, 1, 0);
  return [contact(A, B, add(A.pos, mul(n, ra - (rs - dist) / 2)), n, rs - dist)];
}

/** Sphere S vs convex C; the normal points from S to C. */
function sphereConvex(S: Body, C: Body): Contact[] {
  const s = C.shape as Convex;
  const verts = worldVerts(C);
  const P = S.pos,
    r = (S.shape as Sphere).r;
  let inside = true,
    deepSep = -Infinity,
    deepN = v3(0, 1, 0);
  const front: { f: Face; n: V3; sep: number }[] = [];
  for (const f of s.faces) {
    const n = rotateLocal(C, f.n);
    const sep = dot(n, P) - dot(n, verts[f.v[0]!]!);
    if (sep >= r) return [];
    if (sep > 0) {
      inside = false;
      front.push({ f, n, sep });
    } else if (sep > deepSep) {
      deepSep = sep;
      deepN = n;
    }
  }
  if (inside) return [contact(S, C, sub(P, mul(deepN, deepSep)), neg(deepN), r - deepSep)];
  let bestQ: V3 | null = null,
    bestD2 = Infinity;
  for (const { f, n, sep } of front) {
    const q = sub(P, mul(n, sep));
    let inPoly = true;
    for (let k = 0; k < f.v.length; k++) {
      const p1 = verts[f.v[k]!]!,
        p2 = verts[f.v[(k + 1) % f.v.length]!]!;
      if (dot(sub(q, p1), cross(sub(p2, p1), n)) > 0) {
        inPoly = false;
        break;
      }
    }
    if (inPoly) {
      if (sep * sep < bestD2) {
        bestD2 = sep * sep;
        bestQ = q;
      }
      continue;
    }
    for (let k = 0; k < f.v.length; k++) {
      const p1 = verts[f.v[k]!]!,
        p2 = verts[f.v[(k + 1) % f.v.length]!]!;
      const ev = sub(p2, p1);
      const cand = add(p1, mul(ev, clamp(dot(sub(P, p1), ev) / len2(ev), 0, 1)));
      const d2c = len2(sub(P, cand));
      if (d2c < bestD2) {
        bestD2 = d2c;
        bestQ = cand;
      }
    }
  }
  if (!bestQ || bestD2 >= r * r) return [];
  const dist = Math.sqrt(bestD2) || 1e-9;
  return [contact(S, C, bestQ, mul(sub(bestQ, P), 1 / dist), r - dist)];
}

function collide(A: Body, B: Body): Contact[] {
  const aS = A.shape.kind === 'sphere',
    bS = B.shape.kind === 'sphere';
  if (aS && bS) return sphereSphere(A, B);
  if (aS) return sphereConvex(A, B);
  if (bS)
    return sphereConvex(B, A).map((c) => {
      c.a = A;
      c.b = B;
      c.n = neg(c.n);
      return c;
    });
  return convexConvex(A, B);
}

// ───────────────────────── solver ─────────────────────────

const relVel = (c: Contact): V3 =>
  sub(add(c.b.vel, cross(c.b.angVel, c.rb)), add(c.a.vel, cross(c.a.angVel, c.ra)));

function applyImpulse(c: Contact, P: V3): void {
  if (c.imB) {
    c.b.vel = add(c.b.vel, mul(P, c.imB));
    c.b.angVel = add(c.b.angVel, mat(c.iB, cross(c.rb, P)));
  }
  if (c.imA) {
    c.a.vel = sub(c.a.vel, mul(P, c.imA));
    c.a.angVel = sub(c.a.angVel, mat(c.iA, cross(c.ra, P)));
  }
}

function effMass(c: Contact, dir: V3): number {
  const rnB = cross(c.rb, dir),
    rnA = cross(c.ra, dir);
  const k = c.imB + dot(rnB, mat(c.iB, rnB)) + c.imA + dot(rnA, mat(c.iA, rnA));
  return k > 1e-12 ? 1 / k : 0;
}

export interface WorldOptions {
  /** m/s² along Y (default -9.81). */
  gravity?: number;
  /** Fixed step (default 1/120 s). */
  step?: number;
  /** Solver iterations (default 10). */
  iterations?: number;
  /** Keep everything in the XY plane (2D games): no Z motion, spin only around Z. */
  planar?: boolean;
  /** Bodies that fall below this are removed (default -100). */
  killY?: number;
}

const BAUMGARTE = 0.2;
const MAX_BIAS = 4;
const PEN_SLOP = 0.01;
const REST_THRESHOLD = 0.8;
const LIN_DAMP = 0.01;
const ANG_DAMP = 0.05;
const ROLL_RESIST = 1.2;
const SLEEP_LIN2 = 0.02;
const SLEEP_ANG2 = 0.04;
const SLEEP_STEPS = 60;
const WAKE_SPEED2 = 1;
const WAKE_IMPULSE = 1;

export class World {
  readonly bodies: Body[] = [];
  gravity: number;
  readonly dt: number;
  iterations: number;
  planar: boolean;
  killY: number;
  /** Called when a body falls below killY and is removed. */
  onRemove: ((b: Body) => void) | null = null;
  /** Simulated seconds so far. */
  time = 0;
  private acc = 0;
  private nextId = 1;

  constructor(o: WorldOptions = {}) {
    this.gravity = o.gravity ?? -9.81;
    this.dt = clamp(o.step ?? 1 / 120, 1 / 1000, 1 / 30);
    this.iterations = Math.round(clamp(o.iterations ?? 10, 1, 50));
    this.planar = !!o.planar;
    this.killY = o.killY ?? -100;
  }

  add(o: BodyOptions): Body {
    const shape = makeShape(o.shape);
    const isStatic = o.mass === 0;
    const mass = isStatic
      ? 0
      : o.mass !== undefined && o.mass > 0
        ? o.mass
        : Math.max(1e-3, shape.volume * (o.density ?? 1));
    const q = o.quaternion
      ? qNormalize({ ...o.quaternion })
      : o.rotation
        ? quatFromEuler(o.rotation[0], o.rotation[1], o.rotation[2])
        : { w: 1, x: 0, y: 0, z: 0 };
    const p = o.position ?? {},
      v = o.velocity ?? {},
      w = o.angularVelocity ?? {};
    const inv = (i: number) => (isStatic ? 0 : 1 / (mass * Math.max(i, 1e-9)));
    const b: Body = {
      id: this.nextId++,
      shape,
      desc: o.shape,
      pos: v3(p.x ?? 0, p.y ?? 0, p.z ?? 0),
      vel: v3(v.x ?? 0, v.y ?? 0, v.z ?? 0),
      q,
      angVel: v3(w.x ?? 0, w.y ?? 0, w.z ?? 0),
      isStatic,
      mass,
      invMass: isStatic ? 0 : 1 / mass,
      restitution: clamp(o.restitution ?? 0.2, 0, 1),
      friction: clamp(o.friction ?? 0.5, 0, 2),
      sleeping: isStatic,
      data: o.data,
      radius: shape.radius,
      axes: quatAxes(q),
      iw: ZERO9,
      invInertia: v3(inv(shape.inertia.x), inv(shape.inertia.y), inv(shape.inertia.z)),
      sleepTimer: 0,
      touch: false,
      wv: null,
    };
    updateInertia(b);
    this.bodies.push(b);
    if (!isStatic) this.wakeNear(b);
    return b;
  }

  /** A static box whose top face is at height y (the ground). `half`: half its width. */
  addGround(o: { y?: number; half?: number; restitution?: number; friction?: number } = {}): Body {
    const half = o.half ?? 200;
    return this.add({
      shape: { kind: 'box', hx: half, hy: 0.5, hz: half },
      position: { x: 0, y: (o.y ?? 0) - 0.5, z: 0 },
      mass: 0,
      restitution: o.restitution ?? 0.2,
      friction: o.friction ?? 0.6,
    });
  }

  remove(b: Body): void {
    const i = this.bodies.indexOf(b);
    if (i < 0) return;
    this.bodies.splice(i, 1);
    this.wakeNear(b);
  }

  clear(): void {
    this.bodies.length = 0;
    this.acc = 0;
  }

  wake(b: Body): void {
    if (b.isStatic) return;
    b.sleeping = false;
    b.sleepTimer = 0;
  }

  /** Moves a body to a new pose (and wakes it and what touches it). */
  setPose(b: Body, p: Partial<V3>, q?: Quat): void {
    b.pos = v3(p.x ?? b.pos.x, p.y ?? b.pos.y, p.z ?? b.pos.z);
    if (q) b.q = qNormalize({ ...q });
    b.axes = quatAxes(b.q);
    b.wv = null;
    updateInertia(b);
    this.wake(b);
    this.wakeNear(b);
  }

  /** Every moving body jumps (a little different each, from `rand`, default a fixed pattern). */
  bounce(strength = 6, rand: () => number = seeded(7)): void {
    for (const b of this.bodies) {
      if (b.isStatic) continue;
      this.wake(b);
      b.vel = add(b.vel, v3(0, strength + rand() * 2.5, 0));
      if (!this.planar)
        b.angVel = add(
          b.angVel,
          v3((rand() * 2 - 1) * 1.5, (rand() * 2 - 1) * 1.5, (rand() * 2 - 1) * 1.5),
        );
      else b.angVel = add(b.angVel, v3(0, 0, (rand() * 2 - 1) * 1.5));
    }
  }

  /** True when every moving body is asleep (the scene settled). */
  settled(): boolean {
    return this.bodies.every((b) => b.sleeping);
  }

  /** Advances by `seconds` of real time in fixed steps (at most 1/4 s per call). */
  update(seconds: number): void {
    this.acc += clamp(seconds, 0, 0.25);
    while (this.acc >= this.dt) {
      this.stepOnce();
      this.acc -= this.dt;
    }
  }

  private wakeNear(b: Body): void {
    for (const o of this.bodies)
      if (
        o !== b &&
        o.sleeping &&
        !o.isStatic &&
        len2(sub(o.pos, b.pos)) < (o.radius + b.radius + 0.05) ** 2
      )
        this.wake(o);
  }

  /** One fixed step. */
  stepOnce(): void {
    const h = this.dt;
    this.time += h;
    let awake = false;
    for (const b of this.bodies) {
      b.touch = false;
      if (b.sleeping) continue;
      awake = true;
      b.vel.y += this.gravity * h;
      b.vel = mul(b.vel, 1 - LIN_DAMP * h);
      b.angVel = mul(b.angVel, 1 - ANG_DAMP * h);
    }
    if (!awake) return;

    // broad phase: sweep and prune along X over bounding spheres
    const list = this.bodies.slice().sort((p, q) => p.pos.x - p.radius - (q.pos.x - q.radius));
    const contacts: Contact[] = [];
    for (let i = 0; i < list.length; i++) {
      const A = list[i]!;
      const maxX = A.pos.x + A.radius;
      for (let j = i + 1; j < list.length; j++) {
        const B = list[j]!;
        if (B.pos.x - B.radius > maxX) break;
        if (A.sleeping && B.sleeping) continue;
        const r = A.radius + B.radius;
        if (len2(sub(B.pos, A.pos)) > r * r) continue;
        // a fast body crashing into a sleeper wakes it
        if (B.sleeping && !B.isStatic && len2(A.vel) > WAKE_SPEED2) this.wake(B);
        if (A.sleeping && !A.isStatic && len2(B.vel) > WAKE_SPEED2) this.wake(A);
        const cs = collide(A, B);
        if (!cs.length) continue;
        A.touch = B.touch = true;
        for (const c of cs) contacts.push(c);
      }
    }

    for (const c of contacts) {
      c.imA = c.a.sleeping ? 0 : c.a.invMass;
      c.imB = c.b.sleeping ? 0 : c.b.invMass;
      c.iA = c.a.sleeping ? ZERO9 : c.a.iw;
      c.iB = c.b.sleeping ? ZERO9 : c.b.iw;
      c.ra = sub(c.p, c.a.pos);
      c.rb = sub(c.p, c.b.pos);
      c.t1 = norm(Math.abs(c.n.x) > 0.9 ? cross(c.n, v3(0, 1, 0)) : cross(c.n, v3(1, 0, 0)));
      c.t2 = cross(c.n, c.t1);
      c.massN = effMass(c, c.n);
      c.massT1 = effMass(c, c.t1);
      c.massT2 = effMass(c, c.t2);
      const vn0 = dot(relVel(c), c.n);
      const bias = Math.min(MAX_BIAS, (BAUMGARTE / h) * Math.max(0, c.pen - PEN_SLOP));
      c.target = Math.max(bias, vn0 < -REST_THRESHOLD ? -c.e * vn0 : 0);
    }
    const clamped = (
      c: Contact,
      dir: V3,
      dl: number,
      k: 'accN' | 'accT1' | 'accT2',
      lo: number,
      hi: number,
    ) => {
      const old = c[k];
      c[k] = clamp(old + dl, lo, hi);
      const applied = c[k] - old;
      if (applied !== 0) applyImpulse(c, mul(dir, applied));
    };
    for (let it = 0; it < this.iterations; it++)
      for (const c of contacts) {
        clamped(c, c.n, (c.target - dot(relVel(c), c.n)) * c.massN, 'accN', 0, Infinity);
        const maxF = c.mu * c.accN;
        clamped(c, c.t1, -dot(relVel(c), c.t1) * c.massT1, 'accT1', -maxF, maxF);
        clamped(c, c.t2, -dot(relVel(c), c.t2) * c.massT2, 'accT2', -maxF, maxF);
      }
    for (const c of contacts) {
      if (c.accN < WAKE_IMPULSE) continue;
      if (c.a.sleeping) this.wake(c.a);
      if (c.b.sleeping) this.wake(c.b);
    }

    for (const b of this.bodies) {
      if (b.sleeping) continue;
      if (this.planar) {
        b.vel.z = 0;
        b.angVel = v3(0, 0, b.angVel.z);
      }
      b.pos = add(b.pos, mul(b.vel, h));
      qIntegrate(b.q, b.angVel, h);
      b.axes = quatAxes(b.q);
      b.wv = null;
      updateInertia(b);
      // a rolling ball has no sliding at the contact, so friction can't stop it: bleed spin
      if (b.touch && b.shape.kind === 'sphere')
        b.angVel = mul(b.angVel, Math.max(0, 1 - ROLL_RESIST * h));
      if (b.touch && len2(b.vel) < SLEEP_LIN2 && len2(b.angVel) < SLEEP_ANG2) {
        b.vel = mul(b.vel, 0.94);
        b.angVel = mul(b.angVel, 0.94);
        if (++b.sleepTimer >= SLEEP_STEPS) {
          b.sleeping = true;
          b.vel = v3();
          b.angVel = v3();
        }
      } else b.sleepTimer = Math.max(0, b.sleepTimer - 4);
    }

    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i]!;
      if (!b.isStatic && b.pos.y < this.killY) {
        this.bodies.splice(i, 1);
        this.onRemove?.(b);
      }
    }
  }
}

/** A small deterministic random generator (mulberry32) for games and tests. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Euler angles (degrees, XYZ) of a body, for three.js or the 3D studio. */
export const bodyRotation = (b: Body): [number, number, number] => eulerFromQuat(b.q);
