import { assertNever, type Shape } from './shapes.ts';

export function describe(s: Shape): string {
  switch (s.kind) {
    case 'circle':
      return `circle r=${s.radius}`;
    case 'rect':
      return `rect ${s.width}×${s.height}`;
    case 'triangle':
      return `triangle ${s.base}×${s.height}`;
    default:
      return assertNever(s);
  }
}
