import { assertNever, type Shape } from './shapes.ts';

export function area(s: Shape): number {
  switch (s.kind) {
    case 'circle':
      return Math.PI * s.radius * s.radius;
    case 'rect':
      return s.width * s.height;
    default:
      return assertNever(s);
  }
}
