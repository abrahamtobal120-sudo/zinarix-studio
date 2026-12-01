import { X509Certificate, createPrivateKey, createSign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CERT_YEARS,
  certFingerprint,
  createPhoneCert,
  loadPhoneCert,
} from '../src/main/phone/phoneCert.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const hex = (fp256: string) => fp256.replace(/:/g, '').toLowerCase();

describe('D1: the phone server certificate (hand-made DER)', () => {
  it('is a valid self-signed X.509 that crypto.X509Certificate reads', () => {
    const now = new Date('2026-11-30T12:34:56.789Z');
    const c = createPhoneCert(['192.168.1.20', 'not-an-ip'], now);
    const x = new X509Certificate(c.cert);
    expect(x.subject).toBe('CN=Zinarix Studio');
    expect(x.issuer).toBe('CN=Zinarix Studio');
    expect(x.ca).toBe(false);
    // Signed by its own key, and that key is the one the server uses.
    expect(x.verify(x.publicKey)).toBe(true);
    expect(x.checkPrivateKey(createPrivateKey(c.key))).toBe(true);
    expect(x.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
    expect(x.subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.1.20');
    // extKeyUsage: server authentication.
    expect(x.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1']);
    expect(x.checkIP('192.168.1.20')).toBe('192.168.1.20');
    expect(x.serialNumber).toMatch(/^[0-9A-F]+$/);
    // The key signs like any other P-256 key.
    const sig = createSign('sha256').update('x').sign(c.key);
    expect(sig.length).toBeGreaterThan(60);
  });

  it('fingerprint = SHA-256 of the DER, the one the pairing link carries', () => {
    const c = createPhoneCert();
    const x = new X509Certificate(c.cert);
    expect(c.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(c.fingerprint).toBe(hex(x.fingerprint256));
    expect(certFingerprint(c.cert)).toBe(c.fingerprint);
  });

  it('lasts 10 years, starting a day back (clocks a bit behind)', () => {
    const now = new Date('2026-11-30T12:34:56.789Z');
    const x = new X509Certificate(createPhoneCert([], now).cert);
    const from = new Date(x.validFrom);
    const to = new Date(x.validTo);
    expect(from.toISOString()).toBe('2026-11-29T12:34:56.000Z');
    expect(to.toISOString()).toBe(`${2026 + CERT_YEARS}-11-29T12:34:56.000Z`);
    // After 2049 the dates go as GeneralizedTime and still parse.
    const late = new X509Certificate(createPhoneCert([], new Date('2045-06-01T00:00:00Z')).cert);
    expect(new Date(late.validTo).getUTCFullYear()).toBe(2055);
  });

  it('a new one is different every time', () => {
    const a = createPhoneCert();
    const b = createPhoneCert();
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(a.key).not.toBe(b.key);
  });

  it('is saved once (user-only file) and regenerated on request', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zx-cert-'));
    dirs.push(dir);
    const file = join(dir, 'sub', 'phone-cert.json');
    const first = loadPhoneCert(file);
    expect(loadPhoneCert(file).fingerprint).toBe(first.fingerprint);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { key: string; cert: string };
    expect(saved.cert).toBe(first.cert);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
    const fresh = loadPhoneCert(file, [], true);
    expect(fresh.fingerprint).not.toBe(first.fingerprint);
    expect(loadPhoneCert(file).fingerprint).toBe(fresh.fingerprint);
  });
});
