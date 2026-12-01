import { capitalize } from './strings.mjs';

export function ordinal(n) {
  return `${n}.º`;
}

export function countLabel(n, word) {
  return `${n} ${capitalize(word)}${n === 1 ? '' : 's'}`;
}
