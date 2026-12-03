/**
 * 0A.2: the BERT "uncased" tokenizer (basic split + WordPiece) the built-in embedding model
 * (all-MiniLM-L6-v2) was trained with, so main needs no tokenizer library. Pure: tested
 * without the model.
 */

/** Files of the built-in model (next to embedWorker.mjs). */
export const EMBED_MODEL_FILE = 'all-MiniLM-L6-v2-q8.onnx';
export const EMBED_VOCAB_FILE = 'all-MiniLM-L6-v2-vocab.txt';

export interface Vocab {
  ids: Map<string, number>;
  cls: number;
  sep: number;
  pad: number;
  unk: number;
}

/** Reads a BERT vocab.txt (one token per line, the line number is its id). */
export function parseVocab(text: string): Vocab {
  const ids = new Map<string, number>();
  text.split(/\r?\n/).forEach((tok, i) => {
    if (tok && !ids.has(tok)) ids.set(tok, i);
  });
  const need = (t: string) => {
    const id = ids.get(t);
    if (id === undefined) throw new Error(`vocab without ${t}`);
    return id;
  };
  return { ids, cls: need('[CLS]'), sep: need('[SEP]'), pad: need('[PAD]'), unk: need('[UNK]') };
}

/**
 * Code reads better split into words: "refreshCode" / "refresh_code" → "refresh code".
 * Applied the same way to what is indexed and to the queries.
 */
export function codeWords(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/_+/g, ' ');
}

const isPunct = (ch: string) => {
  const c = ch.codePointAt(0)!;
  if (
    (c >= 33 && c <= 47) ||
    (c >= 58 && c <= 64) ||
    (c >= 91 && c <= 96) ||
    (c >= 123 && c <= 126)
  )
    return true;
  return /\p{P}/u.test(ch);
};
const isCjk = (c: number) =>
  (c >= 0x4e00 && c <= 0x9fff) ||
  (c >= 0x3400 && c <= 0x4dbf) ||
  (c >= 0x20000 && c <= 0x2a6df) ||
  (c >= 0xf900 && c <= 0xfaff) ||
  (c >= 0x2f800 && c <= 0x2fa1f);

/** BERT's basic tokenizer: clean, lower case, strip accents, split on spaces and punctuation. */
export function basicTokens(text: string): string[] {
  const clean = text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase();
  const out: string[] = [];
  let word = '';
  const end = () => {
    if (word) out.push(word);
    word = '';
  };
  for (const ch of clean) {
    const c = ch.codePointAt(0)!;
    if (c === 0 || c === 0xfffd || (/\p{Cc}/u.test(ch) && !/\s/.test(ch))) continue;
    if (/\s/.test(ch)) end();
    else if (isPunct(ch) || isCjk(c)) {
      end();
      out.push(ch);
    } else word += ch;
  }
  end();
  return out;
}

/** Greedy longest-match WordPiece of one word ("##" marks a piece inside a word). */
export function wordPiece(word: string, vocab: Vocab): number[] {
  const chars = [...word];
  if (chars.length > 100) return [vocab.unk];
  const out: number[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = chars.length;
    let id: number | undefined;
    while (start < end) {
      const piece = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
      id = vocab.ids.get(piece);
      if (id !== undefined) break;
      end--;
    }
    if (id === undefined) return [vocab.unk];
    out.push(id);
    start = end;
  }
  return out;
}

/** Token ids of a text: [CLS] … [SEP], cut to `max` tokens in all. */
export function encode(text: string, vocab: Vocab, max = 256): number[] {
  const ids = [vocab.cls];
  for (const w of basicTokens(codeWords(text))) {
    for (const id of wordPiece(w, vocab)) {
      if (ids.length >= max - 1) break;
      ids.push(id);
    }
    if (ids.length >= max - 1) break;
  }
  ids.push(vocab.sep);
  return ids;
}

/** Mean of the token vectors where the mask is 1, scaled to length 1 (sentence-transformers). */
export function meanPool(
  hidden: Float32Array,
  lengths: number[],
  seq: number,
  dim: number,
): Float32Array[] {
  return lengths.map((len, b) => {
    const sum = new Float64Array(dim);
    for (let t = 0; t < len; t++) {
      const o = (b * seq + t) * dim;
      for (let d = 0; d < dim; d++) sum[d] = sum[d]! + hidden[o + d]!;
    }
    let norm = 0;
    for (let d = 0; d < dim; d++) norm += sum[d]! * sum[d]!;
    // The mean and the sum point the same way: dividing by the length is not needed.
    norm = Math.sqrt(norm) || 1;
    const v = new Float32Array(dim);
    for (let d = 0; d < dim; d++) v[d] = sum[d]! / norm;
    return v;
  });
}
