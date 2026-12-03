import { capitalize, initials } from '../utils/strings.mjs';
import { countLabel } from '../utils/numbers.mjs';

export function card(user) {
  return `[${initials(user.name)}] ${capitalize(user.role)} · ${countLabel(user.posts, 'post')}`;
}
