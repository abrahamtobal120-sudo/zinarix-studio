import { area } from './area.ts';
import { describe } from './describe.ts';
import type { Shape } from './shapes.ts';

const shapes: Shape[] = [
  { kind: 'circle', radius: 1 },
  { kind: 'rect', width: 2, height: 3 },
];
for (const s of shapes) console.log(describe(s), area(s).toFixed(2));
