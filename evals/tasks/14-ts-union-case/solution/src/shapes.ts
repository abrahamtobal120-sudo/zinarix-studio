export type Shape =
  | { kind: 'circle'; radius: number }
  | { kind: 'rect'; width: number; height: number }
  | { kind: 'triangle'; base: number; height: number };

export function assertNever(x: never): never {
  throw new Error(`unexpected shape: ${JSON.stringify(x)}`);
}
