/**
 * The "web-physics" game template: a 3D physics sandbox. three.js draws it (lib/three…, copied
 * like the "web-three" template) and Zinarix Física (lib/fisica.js, the engine of
 * shared/physics3d.ts, added by GodotService.create) moves it. The starting scene lives in
 * escena.json so the user or the AI can change it without touching the code.
 *
 * game.js is kept free of backticks, "${" and backslashes so it can sit in a raw template here.
 */

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const PHYSICS_SCENE = {
  gravedad: -9.81,
  piso: { mitad: 12, rebote: 0.2, friccion: 0.6, color: '#3b4252' },
  cuerpos: [
    {
      forma: 'caja',
      tam: [6, 0.3, 2],
      pos: [-4, 1.6, 0],
      rot: [0, 0, -18],
      fijo: true,
      color: '#8a6a4a',
    },
    { forma: 'esfera', tam: [0.8], pos: [-6.5, 3.6, 0], color: '#e64d59' },
    { forma: 'caja', tam: [1, 1, 1], pos: [3, 0.5, 0], color: '#4f8cff' },
    { forma: 'caja', tam: [1, 1, 1], pos: [3, 1.5, 0], color: '#5fd08a' },
    { forma: 'caja', tam: [1, 1, 1], pos: [3, 2.5, 0], color: '#f2c14e' },
    { forma: 'cilindro', tam: [0.8, 1.6], pos: [5, 0.8, 2], color: '#b07cf2' },
    { forma: 'cono', tam: [1, 1.2], pos: [5, 0.6, -2], color: '#f28c4e' },
  ],
};

export function physicsTemplateFiles(name: string): Record<string, string> {
  const title = escapeHtml(name);
  return {
    'index.html': `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0d1117; font: 14px system-ui, sans-serif; color: #e6edf3; }
  canvas { display: block; }
  #panel { position: fixed; left: 12px; top: 12px; width: 250px; padding: 10px 12px; border-radius: 10px;
    background: rgba(13, 17, 23, 0.82); border: 1px solid #30363d; }
  #panel h1 { font-size: 16px; margin: 0 0 6px; }
  #panel .fila { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
  #panel button { flex: 1 1 auto; padding: 5px 8px; border-radius: 6px; border: 1px solid #30363d;
    background: #21262d; color: inherit; font: inherit; cursor: pointer; }
  #panel button:hover, #panel button:focus-visible { border-color: #7c5cff; outline: none; }
  #panel button[aria-pressed="true"] { background: #7c5cff; border-color: #7c5cff; color: #fff; }
  #panel label { display: grid; grid-template-columns: 70px 1fr 44px; align-items: center; gap: 6px; margin: 4px 0; }
  #panel input[type=range] { width: 100%; accent-color: #7c5cff; }
  #ayuda { color: #8b949e; font-size: 12px; line-height: 1.5; margin-top: 6px; }
  #estado { color: #8b949e; font-size: 12px; }
</style>
<script type="importmap">
{ "imports": { "three": "./lib/three.module.min.js" } }
</script>
</head>
<body>
<div id="panel">
  <h1>${title}</h1>
  <div id="estado">Cargando…</div>
  <div class="fila">
    <button id="forma" title="T">Figura: caja</button>
    <button id="rebotar" title="B">Rebotar</button>
    <button id="limpiar" title="C">Limpiar</button>
  </div>
  <div class="fila">
    <button id="pausa" title="P" aria-pressed="false">Pausa</button>
    <button id="paso" title="N">Un paso</button>
    <button id="lenta" title="L" aria-pressed="false">Cámara lenta</button>
    <button id="reiniciar" title="R">Reiniciar</button>
  </div>
  <label>Gravedad <input id="gravedad" type="range" min="0" max="30" step="0.1"> <span id="gravedadV"></span></label>
  <label>Rebote <input id="rebote" type="range" min="0" max="1" step="0.05" value="0.2"> <span id="reboteV"></span></label>
  <label>Fricción <input id="friccion" type="range" min="0" max="1.5" step="0.05" value="0.5"> <span id="friccionV"></span></label>
  <div id="ayuda">
    Clic: soltar la figura · Espacio: lluvia<br>
    Arrastra con clic derecho (o Ctrl + clic): girar · rueda: acercar<br>
    T figura · B rebotar · C limpiar · P pausa · N un paso · L lenta · R reiniciar
  </div>
</div>
<script type="module" src="game.js"></script>
</body>
</html>
`,
    'game.js': String.raw`// ${name.replace(/\n/g, ' ')}: arenero de física 3D.
// Dibuja con three.js y mueve con Zinarix Física (lib/fisica.js, sin librerías).
// La escena inicial está en escena.json: cámbiala ahí (formas, tamaños, posiciones, colores…).
import * as THREE from 'three';
import { World } from './lib/fisica.js';

const FORMAS = ['caja', 'esfera', 'cilindro', 'cono', 'tetraedro', 'tabla'];
const MAX_CUERPOS = 400;

// ── three.js ──
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1117);
scene.fog = new THREE.Fog(0x0d1117, 30, 70);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 200);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.1));
const sol = new THREE.DirectionalLight(0xffffff, 2.2);
sol.position.set(-8, 16, 10);
sol.castShadow = true;
sol.shadow.mapSize.set(2048, 2048);
Object.assign(sol.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 50 });
scene.add(sol);

// ── cámara en órbita ──
const cam = { yaw: 0.6, pitch: 0.45, dist: 22, target: new THREE.Vector3(0, 1.5, 0) };
function ponerCamara() {
  const c = Math.cos(cam.pitch);
  camera.position.set(
    cam.target.x + cam.dist * c * Math.sin(cam.yaw),
    cam.target.y + cam.dist * Math.sin(cam.pitch),
    cam.target.z + cam.dist * c * Math.cos(cam.yaw),
  );
  camera.lookAt(cam.target);
}

// ── mundo ──
let world = null;
let escena = null;
let forma = 'caja';
let pausa = false;
let lenta = false;
const material = { rebote: 0.2, friccion: 0.5 };
let pisoMesh = null;

function colorAzar() {
  return new THREE.Color().setHSL(Math.random(), 0.7, 0.58);
}

/** Size array of escena.json → engine shape. tam: caja [ancho, alto, fondo], esfera [diámetro],
 *  cilindro / cono [diámetro, alto], tetraedro [tamaño]. */
function figura(f, tam) {
  const t = tam || [];
  switch (f) {
    case 'esfera': return { kind: 'sphere', r: (t[0] || 1) / 2 };
    case 'cilindro': return { kind: 'cylinder', r: (t[0] || 1) / 2, h: t[1] || 1 };
    case 'cono': return { kind: 'cone', r: (t[0] || 1) / 2, h: t[1] || 1 };
    case 'tetraedro': return { kind: 'tet', s: (t[0] || 1) / 2 };
    case 'tabla': return { kind: 'box', hx: (t[0] || 2.4) / 2, hy: (t[1] || 0.2) / 2, hz: (t[2] || 0.6) / 2 };
    default: return { kind: 'box', hx: (t[0] || 1) / 2, hy: (t[1] || t[0] || 1) / 2, hz: (t[2] || t[0] || 1) / 2 };
  }
}

function geometria(s) {
  switch (s.kind) {
    case 'sphere': return new THREE.SphereGeometry(s.r, 32, 16);
    case 'cylinder': return new THREE.CylinderGeometry(s.r, s.r, s.h, 32);
    case 'cone': return new THREE.ConeGeometry(s.r, s.h, 32);
    case 'tet': return new THREE.TetrahedronGeometry(s.s * Math.sqrt(3));
    default: return new THREE.BoxGeometry(s.hx * 2, s.hy * 2, s.hz * 2);
  }
}

function agregar(o) {
  if (world.bodies.length >= MAX_CUERPOS) {
    const viejo = world.bodies.find((b) => !b.isStatic && b.data && !b.data.piso);
    if (viejo) quitar(viejo);
  }
  const shape = figura(o.forma, o.tam);
  const p = o.pos || [0, 6, 0];
  const v = o.vel || [0, 0, 0];
  const b = world.add({
    shape,
    position: { x: p[0], y: p[1], z: p[2] },
    rotation: o.rot || [0, 0, 0],
    velocity: { x: v[0], y: v[1], z: v[2] },
    angularVelocity: o.giro ? { x: o.giro[0], y: o.giro[1], z: o.giro[2] } : undefined,
    mass: o.fijo ? 0 : o.masa,
    restitution: o.rebote ?? material.rebote,
    friction: o.friccion ?? material.friccion,
  });
  const mesh = new THREE.Mesh(
    geometria(shape),
    new THREE.MeshStandardMaterial({ color: o.color ? new THREE.Color(o.color) : colorAzar(), roughness: 0.55 }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  b.data = { mesh, propio: o.rebote !== undefined || o.friccion !== undefined };
  sincronizar(b);
  return b;
}

function quitar(b) {
  world.remove(b);
  if (b.data && b.data.mesh) {
    scene.remove(b.data.mesh);
    b.data.mesh.geometry.dispose();
    b.data.mesh.material.dispose();
  }
}

function sincronizar(b) {
  const m = b.data && b.data.mesh;
  if (!m) return;
  m.position.set(b.pos.x, b.pos.y, b.pos.z);
  m.quaternion.set(b.q.x, b.q.y, b.q.z, b.q.w);
}

function cargar(e) {
  if (world) for (const b of world.bodies.slice()) quitar(b);
  escena = e;
  world = new World({ gravity: e.gravedad ?? -9.81, killY: -40 });
  world.onRemove = (b) => {
    if (b.data && b.data.mesh) scene.remove(b.data.mesh);
  };
  const piso = e.piso || {};
  const mitad = piso.mitad || 12;
  const suelo = world.addGround({ half: mitad, restitution: piso.rebote, friction: piso.friccion });
  if (pisoMesh) scene.remove(pisoMesh);
  pisoMesh = new THREE.Mesh(
    new THREE.BoxGeometry(mitad * 2, 1, mitad * 2),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(piso.color || '#3b4252'), roughness: 0.9 }),
  );
  pisoMesh.position.y = -0.5;
  pisoMesh.receiveShadow = true;
  scene.add(pisoMesh);
  suelo.data = { piso: true };
  for (const c of e.cuerpos || []) agregar(c);
  document.getElementById('gravedad').value = String(-world.gravity);
  actualizarTextos();
}

// ── soltar figuras ──
const raycaster = new THREE.Raycaster();
const plano = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function puntoEnPiso(x, y) {
  const ndc = new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const p = new THREE.Vector3();
  return raycaster.ray.intersectPlane(plano, p) ? p : null;
}
let raton = { x: innerWidth / 2, y: innerHeight / 2 };
function soltar(f, x, z) {
  return agregar({
    forma: f || forma,
    pos: [x ?? 0, 7, z ?? 0],
    rot: [Math.random() * 360, Math.random() * 360, Math.random() * 360],
    giro: [(Math.random() * 2 - 1) * 4, (Math.random() * 2 - 1) * 4, (Math.random() * 2 - 1) * 4],
  });
}
function soltarEnRaton() {
  const p = puntoEnPiso(raton.x, raton.y);
  if (p) soltar(forma, p.x, p.z);
}

// ── entrada ──
const canvas = renderer.domElement;
let arrastre = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  raton = { x: e.clientX, y: e.clientY };
  if (e.button === 2 || e.ctrlKey) {
    arrastre = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  } else if (e.button === 0) soltarEnRaton();
});
canvas.addEventListener('pointermove', (e) => {
  raton = { x: e.clientX, y: e.clientY };
  if (!arrastre) return;
  cam.yaw -= (e.clientX - arrastre.x) * 0.006;
  cam.pitch = Math.min(1.45, Math.max(0.05, cam.pitch + (e.clientY - arrastre.y) * 0.006));
  arrastre = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', () => { arrastre = null; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  cam.dist = Math.min(60, Math.max(5, cam.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
}, { passive: false });

const teclas = new Set();
let lluvia = 0;
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  teclas.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyT') cambiarForma();
  else if (e.code === 'KeyB') world.bounce(6, Math.random);
  else if (e.code === 'KeyC') limpiar();
  else if (e.code === 'KeyP') cambiarPausa();
  else if (e.code === 'KeyN') unPaso();
  else if (e.code === 'KeyL') cambiarLenta();
  else if (e.code === 'KeyR') reiniciar();
});
addEventListener('keyup', (e) => teclas.delete(e.code));

// ── panel ──
const $ = (id) => document.getElementById(id);
function cambiarForma() {
  forma = FORMAS[(FORMAS.indexOf(forma) + 1) % FORMAS.length];
  actualizarTextos();
}
function cambiarPausa() { pausa = !pausa; actualizarTextos(); }
function cambiarLenta() { lenta = !lenta; actualizarTextos(); }
function unPaso() { pausa = true; world.stepOnce(); actualizarTextos(); }
function limpiar() {
  for (const b of world.bodies.slice()) if (!b.isStatic) quitar(b);
}
async function reiniciar() { cargar(await leerEscena()); }
$('forma').onclick = cambiarForma;
$('rebotar').onclick = () => world.bounce(6, Math.random);
$('limpiar').onclick = limpiar;
$('pausa').onclick = cambiarPausa;
$('paso').onclick = unPaso;
$('lenta').onclick = cambiarLenta;
$('reiniciar').onclick = reiniciar;
$('gravedad').oninput = (e) => {
  world.gravity = -Number(e.target.value);
  for (const b of world.bodies) world.wake(b);
  actualizarTextos();
};
for (const k of ['rebote', 'friccion']) {
  $(k).oninput = (e) => {
    material[k] = Number(e.target.value);
    for (const b of world.bodies) {
      if (b.isStatic || (b.data && b.data.propio)) continue;
      if (k === 'rebote') b.restitution = material.rebote;
      else b.friction = material.friccion;
      world.wake(b);
    }
    actualizarTextos();
  };
}
function actualizarTextos() {
  $('forma').textContent = 'Figura: ' + forma;
  $('pausa').setAttribute('aria-pressed', String(pausa));
  $('lenta').setAttribute('aria-pressed', String(lenta));
  $('gravedadV').textContent = (-world.gravity).toFixed(1);
  $('reboteV').textContent = material.rebote.toFixed(2);
  $('friccionV').textContent = material.friccion.toFixed(2);
}

// ── bucle ──
const reloj = new THREE.Clock();
let medio = 0, cuadros = 0, fps = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(reloj.getDelta(), 0.1);
  if (!world) return; // escena.json todavía cargando
  if (teclas.has('Space')) {
    lluvia -= dt;
    if (lluvia <= 0) { soltarEnRaton(); lluvia = 0.12; }
  }
  if (!pausa) world.update(lenta ? dt / 4 : dt);
  for (const b of world.bodies) sincronizar(b);
  ponerCamara();
  renderer.render(scene, camera);
  medio += dt; cuadros++;
  if (medio >= 0.5) {
    fps = Math.round(cuadros / medio); medio = 0; cuadros = 0;
    const moviles = world.bodies.filter((b) => !b.isStatic);
    const dormidos = moviles.filter((b) => b.sleeping).length;
    $('estado').textContent = moviles.length + ' cuerpos (' + dormidos + ' quietos) · ' + fps + ' fps' + (pausa ? ' · en pausa' : '');
  }
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

async function leerEscena() {
  try {
    const r = await fetch('escena.json', { cache: 'no-store' });
    if (r.ok) return await r.json();
  } catch {
    // abierto como archivo: se usa la escena vacía
  }
  return { gravedad: -9.81, piso: { mitad: 12 }, cuerpos: [] };
}

cargar(await leerEscena());

// window.juego: para revisar el estado desde la consola (o en pruebas automáticas).
window.juego = {
  get world() { return world; },
  get escena() { return escena; },
  soltar,
  agregar,
  cargar,
  limpiar,
  cuerpos: () => world.bodies.filter((b) => !b.isStatic).map((b) => ({
    pos: [b.pos.x, b.pos.y, b.pos.z], quieto: b.sleeping,
  })),
};
`,
    'escena.json': JSON.stringify(PHYSICS_SCENE, null, 2) + '\n',
    'README.md': `# ${name}

Arenero de física 3D: suelta cajas, esferas, cilindros, conos, tetraedros y tablas, y mira cómo caen, ruedan y se apilan.

- **Dibujo:** three.js (copiado en \`lib/\`, funciona sin internet).
- **Física:** Zinarix Física (\`lib/fisica.js\`), un motor de cuerpos rígidos sin librerías adaptado de [Fable 5 Physics Sandbox](https://github.com/l2icks0r/Fable5PhysicsSandbox) (licencia MIT).
- **Escena inicial:** \`escena.json\`. Cada cuerpo tiene \`forma\` (caja, esfera, cilindro, cono, tetraedro, tabla), \`tam\` (caja: [ancho, alto, fondo]; esfera: [diámetro]; cilindro y cono: [diámetro, alto]), \`pos\` [x, y, z], y opcionalmente \`rot\` (grados), \`vel\`, \`giro\`, \`masa\`, \`fijo\` (no se mueve), \`color\`, \`rebote\` y \`friccion\`.

Ábrelo con un servidor local (en Zinarix: Más → Juegos → Vista previa).

## Controles

| Entrada | Acción |
|---|---|
| Clic | Soltar la figura donde apuntas |
| Espacio (mantener) | Lluvia de figuras |
| Clic derecho o Ctrl + arrastrar | Girar la cámara |
| Rueda | Acercar / alejar |
| T | Cambiar de figura |
| B | Rebotar todo |
| C | Limpiar |
| P / N | Pausa / avanzar un paso |
| L | Cámara lenta |
| R | Reiniciar con escena.json |
`,
  };
}
