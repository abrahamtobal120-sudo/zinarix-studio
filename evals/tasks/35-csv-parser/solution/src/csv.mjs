/** See docs/csv.md. */
export function parseCsv(text, options = {}) {
  const d = options.delimiter ?? ',';
  const rows = [];
  let row = [];
  let field = '';
  let atStart = true;
  let quoted = false;
  let rowNo = 1;
  let i = 0;
  const endsRow = (at) => text[at] === '\n' || (text[at] === '\r' && text[at + 1] === '\n');
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') {
        field += c;
        i++;
      } else if (text[i + 1] === '"') {
        field += '"';
        i += 2;
      } else {
        quoted = false;
        i++;
        if (i < text.length && text[i] !== d && !endsRow(i))
          throw new Error(`row ${rowNo}: text after a closing quote`);
      }
      continue;
    }
    if (c === '"' && atStart) {
      quoted = true;
      atStart = false;
      i++;
    } else if (c === d) {
      row.push(field);
      field = '';
      atStart = true;
      i++;
    } else if (endsRow(i)) {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      atStart = true;
      rowNo++;
      i += c === '\r' ? 2 : 1;
    } else {
      field += c;
      atStart = false;
      i++;
    }
  }
  if (quoted) throw new Error(`row ${rowNo}: a quote is never closed`);
  if (!atStart || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (!options.header) return rows;
  const [keys = [], ...body] = rows;
  return body.map((r, n) => {
    if (r.length > keys.length) throw new Error(`row ${n + 2}: more fields than the header`);
    return Object.fromEntries(keys.map((k, j) => [k, r[j] ?? '']));
  });
}
