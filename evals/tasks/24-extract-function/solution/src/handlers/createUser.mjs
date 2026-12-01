import { requireFields } from '../validate.mjs';

/** POST /users */
export function createUser(body) {
  requireFields(body, ['name', 'email']);
  return { id: body.email.toLowerCase(), name: body.name.trim(), admin: body.admin === true };
}
