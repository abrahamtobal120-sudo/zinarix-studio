/** POST /users */
export function createUser(body) {
  for (const f of ['name', 'email']) {
    if (body[f] === undefined || body[f] === null || body[f] === '')
      throw new Error(`missing field: ${f}`);
  }
  return { id: body.email.toLowerCase(), name: body.name.trim(), admin: body.admin === true };
}
