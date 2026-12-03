import assert from 'node:assert/strict';

const { isHexColor, isUsername, isEmail } = await import('./src/validators.mjs');
const cases = [
  [isHexColor, ['#fff', '#FFF', '#a1B2c3', '#000000'], ['#12345678', 'x#fff', '#ffff', 'fff', '#ggg', '#fff ', '#12345']],
  [
    isUsername,
    ['ana', 'luis_01', 'a23', 'abcdefghijklmnop'],
    ['ana!', 'a', 'ab', 'Ana', '1ana', '_ana', 'abcdefghijklmnopq', 'an a', ''],
  ],
  [
    isEmail,
    ['ana@x.mx', 'luis.p+tag@mail.example.com', 'a@b.co'],
    ['ana @x.mx', 'ana@x', 'ana@@x.mx', '@x.mx', 'ana@', 'ana@x.', 'ana@.mx', ' ana@x.mx', 'ana@x.mx '],
  ],
];
for (const [fn, good, bad] of cases) {
  for (const s of good) assert.equal(fn(s), true, `${fn.name}(${JSON.stringify(s)}) must be true`);
  for (const s of bad) assert.equal(fn(s), false, `${fn.name}(${JSON.stringify(s)}) must be false`);
}
