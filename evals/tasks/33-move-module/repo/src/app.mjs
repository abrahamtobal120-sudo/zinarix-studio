import { card } from './views/card.mjs';
import { capitalize } from './utils/strings.mjs';

export function page(users) {
  return [capitalize('team'), ...users.map(card)].join('\n');
}
