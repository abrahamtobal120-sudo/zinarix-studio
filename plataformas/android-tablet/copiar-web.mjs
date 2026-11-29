// Copies the page of the iPad app (plataformas/ipad/Web) into the Android tablet app
// (app/src/main/assets/web) and adds web-android/android.js, the bridge to Java.
// The copy is kept in git on purpose (each platform in its own folder, complete).
//
//   node plataformas/android-tablet/copiar-web.mjs           copy
//   node plataformas/android-tablet/copiar-web.mjs --check   only check that the copy is up to date
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, '..', 'ipad', 'Web');
const to = join(here, 'app', 'src', 'main', 'assets', 'web');
const bridge = join(here, 'web-android', 'android.js');
const check = process.argv.includes('--check');

/** The files the copy must have, name → content. */
function wanted() {
  const out = new Map();
  for (const name of readdirSync(from)) {
    let data = readFileSync(join(from, name));
    if (name === 'index.html') {
      const html = data.toString('utf8');
      const tag = '<script src="app.js"></script>';
      if (!html.includes(tag)) throw new Error('index.html of the iPad has no ' + tag);
      data = Buffer.from(
        html.replace(tag, '<script src="android.js"></script>\n    ' + tag),
        'utf8',
      );
    }
    out.set(name, data);
  }
  out.set('android.js', readFileSync(bridge));
  return out;
}

const files = wanted();
if (check) {
  const stale = [];
  for (const [name, data] of files) {
    const p = join(to, name);
    if (!existsSync(p) || !readFileSync(p).equals(data)) stale.push(name);
  }
  if (existsSync(to)) for (const name of readdirSync(to)) if (!files.has(name)) stale.push(name);
  if (stale.length) {
    console.error('The page of the Android tablet is out of date: ' + stale.join(', '));
    console.error('Run: node plataformas/android-tablet/copiar-web.mjs');
    process.exit(1);
  }
  console.log('The page of the Android tablet is up to date.');
} else {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const [name, data] of files) writeFileSync(join(to, name), data);
  console.log('Copied ' + files.size + ' files to ' + to);
}
