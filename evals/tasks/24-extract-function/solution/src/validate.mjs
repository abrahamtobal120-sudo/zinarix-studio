/** Throws "missing field: <name>" for the first field that is undefined, null or "". */
export function requireFields(body, fields) {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || body[f] === '')
      throw new Error(`missing field: ${f}`);
  }
}
