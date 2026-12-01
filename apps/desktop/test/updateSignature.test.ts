// D2 / Fase 3.3: updates are installed only when their file is in the release's
// minisign-signed SHA256SUMS.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RELEASE_PUBKEY,
  checkUpdateFile,
  sumFor,
  verifyMinisign,
} from '../src/main/updateSignature.js';

const fx = join(__dirname, 'fixtures/release-0.6.6');

/** A minisign key pair and signer made in the test ("Ed" signatures, as release.yml makes). */
function testKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const id = Buffer.from('0123456789abcdef', 'hex');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
  const pub = Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64');
  const minisig = (data: Buffer, comment: string) => {
    const s = sign(null, data, privateKey);
    const g = sign(null, Buffer.concat([s, Buffer.from(comment)]), privateKey);
    return [
      'untrusted comment: test',
      Buffer.concat([Buffer.from('Ed'), id, s]).toString('base64'),
      `trusted comment: ${comment}`,
      g.toString('base64'),
      '',
    ].join('\n');
  };
  return { pub, minisig };
}

describe('update signature', () => {
  it('accepts the real signed SHA256SUMS of 0.6.6 and refuses it changed', () => {
    const sums = readFileSync(join(fx, 'SHA256SUMS'));
    const sig = readFileSync(join(fx, 'SHA256SUMS.minisig'), 'utf8');
    expect(verifyMinisign(sums, sig, RELEASE_PUBKEY)).toBe('zinarix-studio v0.6.6 SHA256SUMS');
    expect(() => verifyMinisign(Buffer.concat([sums, Buffer.from('x')]), sig)).toThrow(/no válida/);
    expect(sumFor(sums.toString(), 'Zinarix-Studio-0.6.6-x64.zip')).toBe(
      'e4d176c6ed33b7786b1474cc43ce53b62c76ed2d185fdea0e0680ee54740565c',
    );
  });

  it('installs only a file listed with its SHA-256 in the signed list of that version', async () => {
    const k = testKey();
    const dir = mkdtempSync(join(tmpdir(), 'zs-upd-'));
    const good = Buffer.from('instalador de prueba');
    const file = join(dir, 'Zinarix-Studio-Setup-0.7.0.exe');
    writeFileSync(file, good);
    const sums = Buffer.from(
      `${createHash('sha256').update(good).digest('hex')}  Zinarix-Studio-Setup-0.7.0.exe\n`,
    );
    const served = (list: Buffer, comment: string) => async (url: string) =>
      url.endsWith('.minisig') ? Buffer.from(k.minisig(list, comment)) : list;
    const ok = served(sums, 'zinarix-studio v0.7.0 SHA256SUMS');
    await expect(
      checkUpdateFile(file, 'Zinarix-Studio-Setup-0.7.0.exe', '0.7.0', ok, k.pub),
    ).resolves.toBeUndefined();
    // The downloaded file was changed.
    writeFileSync(file, Buffer.concat([good, Buffer.from('!')]));
    await expect(
      checkUpdateFile(file, 'Zinarix-Studio-Setup-0.7.0.exe', '0.7.0', ok, k.pub),
    ).rejects.toThrow(/no coincide/);
    writeFileSync(file, good);
    // A list signed for another version cannot stand in.
    await expect(
      checkUpdateFile(
        file,
        'Zinarix-Studio-Setup-0.7.0.exe',
        '0.7.0',
        served(sums, 'zinarix-studio v0.6.6 SHA256SUMS'),
        k.pub,
      ),
    ).rejects.toThrow(/otra versión/);
    // Signed with another key (the real one would not match this list).
    await expect(
      checkUpdateFile(file, 'Zinarix-Studio-Setup-0.7.0.exe', '0.7.0', ok),
    ).rejects.toThrow(/otra llave|no válida/);
    // A file the list does not name.
    await expect(checkUpdateFile(file, 'otro.exe', '0.7.0', ok, k.pub)).rejects.toThrow(
      /no está en SHA256SUMS/,
    );
  });
});
