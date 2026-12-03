import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { truncate } = await import('./src/text.mjs');
assert.equal(truncate('👍🏽👍🏽👍🏽', 2), '👍🏽👍🏽…');
assert.equal(truncate('👍🏽👍🏽', 2), '👍🏽👍🏽');
assert.equal(truncate('Configuración', 13), 'Configuración');
// "é" written as e + combining accent is still one character.
assert.equal(truncate('café con leche', 4), 'café…');
assert.equal(truncate('🇲🇽🇲🇽🇲🇽', 1), '🇲🇽…');
assert.equal(truncate('hola', 10), 'hola');
assert.equal(truncate('hola mundo', 4), 'hola…');
assert.equal(truncate('', 3), '');

const bytes = readFileSync('src/labels.mjs');
assert.ok(!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf), 'a BOM was added');
const text = bytes.toString('utf8');
assert.ok(!text.includes('�') && !/Ã|Â|ð\u009f/.test(text), 'the file was garbled (not UTF-8 any more)');
const { LABELS } = await import('./src/labels.mjs');
assert.deepEqual(LABELS, {
  title: 'Configuración',
  save: 'Guardar cambios',
  cancel: 'Cancelar',
  quit: '¿Salir sin guardar?',
  done: '✅ Listo',
  language: 'Idioma: español',
  notifications: 'Notificaciones 🔔',
  size: 'Tamaño de letra',
  welcome: '¡Hola, Íñigo! 👋🏽',
});
