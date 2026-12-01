/**
 * D2 / Fase 3.3: an update is installed only when its file is in the release's SHA256SUMS and
 * that list carries a valid minisign signature of the project's key. electron-updater checks
 * the file against latest.yml, but that file comes from the same place as the update: a
 * changed release would pass. The signature comes from a key that never leaves the
 * maintainer's PC (GitHub secret of release.yml), the same one website/install.sh and
 * install.ps1 check.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

/** minisign public key of the releases (~/.zinarix-minisign/zinarix.pub). */
export const RELEASE_PUBKEY = 'RWRNlLpnAVFVPbwX+65Ai62xCzzfoF/TyFUp833rESez866U0cJLYSAf';
export const RELEASES_URL =
  'https://github.com/abrahamtobal120-sudo/zinarix-studio/releases/download';

const ed25519 = (raw: Buffer) =>
  createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
    format: 'jwk',
  });

/**
 * Checks a minisign signature (the text of a .minisig) of `data` with a public key (base64,
 * as in a .pub file). Returns the trusted comment; throws when anything does not match.
 * Both kinds: "Ed" signs the data, "ED" its BLAKE2b-512 hash.
 */
export function verifyMinisign(data: Buffer, sigText: string, pubkey = RELEASE_PUBKEY): string {
  const pub = Buffer.from(pubkey, 'base64');
  const lines = sigText.replace(/\r/g, '').split('\n');
  if (lines.length < 4 || !lines[2]!.startsWith('trusted comment: '))
    throw new Error('firma mal formada');
  const sig = Buffer.from(lines[1]!.trim(), 'base64');
  const global = Buffer.from(lines[3]!.trim(), 'base64');
  const comment = lines[2]!.slice('trusted comment: '.length);
  if (pub.length !== 42 || sig.length !== 74 || global.length !== 64)
    throw new Error('firma mal formada');
  if (pub.subarray(0, 2).toString() !== 'Ed') throw new Error('llave pública desconocida');
  if (!pub.subarray(2, 10).equals(sig.subarray(2, 10))) throw new Error('firmado con otra llave');
  const alg = sig.subarray(0, 2).toString();
  const signed =
    alg === 'Ed' ? data : alg === 'ED' ? createHash('blake2b512').update(data).digest() : null;
  if (!signed) throw new Error(`formato de firma desconocido: ${alg}`);
  const key = ed25519(pub.subarray(10, 42));
  const s = sig.subarray(10);
  if (!verify(null, signed, key, s)) throw new Error('firma no válida');
  if (!verify(null, Buffer.concat([s, Buffer.from(comment, 'utf8')]), key, global))
    throw new Error('comentario firmado no válido');
  return comment;
}

/** The SHA-256 SHA256SUMS gives for one file name, or undefined. */
export function sumFor(sums: string, name: string): string | undefined {
  for (const line of sums.split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (m && m[2] === name) return m[1]!.toLowerCase();
  }
  return undefined;
}

/**
 * Throws unless `file` (the downloaded update, named `name` in the release) is listed with
 * its SHA-256 in the signed SHA256SUMS of release `v<version>`.
 */
export async function checkUpdateFile(
  file: string,
  name: string,
  version: string,
  get: (url: string) => Promise<Buffer>,
  pubkey = RELEASE_PUBKEY,
): Promise<void> {
  const base = `${RELEASES_URL}/v${version}`;
  const [sums, sig] = await Promise.all([
    get(`${base}/SHA256SUMS`),
    get(`${base}/SHA256SUMS.minisig`),
  ]);
  const comment = verifyMinisign(sums, sig.toString('utf8'), pubkey);
  // The signed comment names the version: an old, validly signed list cannot stand in.
  if (!comment.includes(`v${version}`)) throw new Error(`la firma es de otra versión (${comment})`);
  const want = sumFor(sums.toString('utf8'), basename(name));
  if (!want) throw new Error(`${basename(name)} no está en SHA256SUMS`);
  const got = createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
  if (got !== want) throw new Error(`${basename(name)}: el SHA-256 no coincide`);
}
