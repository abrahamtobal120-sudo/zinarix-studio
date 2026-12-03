import assert from 'node:assert/strict';

const { parseCsv } = await import('./src/csv.mjs');
assert.deepEqual(parseCsv(''), []);
assert.deepEqual(parseCsv('a,b,c'), [['a', 'b', 'c']]);
assert.deepEqual(parseCsv('a,b\nc,d\n'), [['a', 'b'], ['c', 'd']]);
assert.deepEqual(parseCsv('a,b\r\nc,d\r\n'), [['a', 'b'], ['c', 'd']]);
assert.deepEqual(parseCsv('a,,c\n,\n'), [['a', '', 'c'], ['', '']]);
assert.deepEqual(parseCsv(' a , b '), [[' a ', ' b ']]);
assert.deepEqual(parseCsv('"a,b",c'), [['a,b', 'c']]);
assert.deepEqual(parseCsv('"di ""hola""",x'), [['di "hola"', 'x']]);
assert.deepEqual(parseCsv('"línea 1\nlínea 2",z\r\nq,"r\r\ns"'), [['línea 1\nlínea 2', 'z'], ['q', 'r\r\ns']]);
assert.deepEqual(parseCsv('"",""'), [['', '']]);
assert.deepEqual(parseCsv('a;b;"c;d"', { delimiter: ';' }), [['a', 'b', 'c;d']]);
assert.deepEqual(parseCsv('a,b\n\n'), [['a', 'b'], ['']]);

assert.deepEqual(parseCsv('name,qty\nPan,2\n"Leche, entera",1\nHuevo\n', { header: true }), [
  { name: 'Pan', qty: '2' },
  { name: 'Leche, entera', qty: '1' },
  { name: 'Huevo', qty: '' },
]);
assert.deepEqual(parseCsv('name,qty\n', { header: true }), []);
assert.throws(() => parseCsv('a,b\n1,2,3', { header: true }), /\b2\b/);

assert.throws(() => parseCsv('x,y\n"abc,d'), (e) => e instanceof Error && /\b2\b/.test(e.message));
assert.throws(() => parseCsv('a\nb\n"ab"c,d'), (e) => e instanceof Error && /\b3\b/.test(e.message));
