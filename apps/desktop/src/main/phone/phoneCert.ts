import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * D1 (docs/seguridad/TLS-CELULAR.md): the certificate of the phone server. An ECDSA P-256 key
 * and a self-signed X.509 v3 certificate, made once and kept in the app's data folder. Nobody
 * signs it: the Android app trusts it because the pairing link carries its SHA-256
 * fingerprint (pinned), never through the phone's list of authorities.
 *
 * Built by hand in DER (no dependency): a few ASN.1 helpers, the TBSCertificate, and the
 * ECDSA signature `crypto.sign` already returns in DER.
 */

/** How long a certificate lasts. */
export const CERT_YEARS = 10;

export interface PhoneCert {
  /** PKCS#8 PEM. */
  key: string;
  /** X.509 PEM. */
  cert: string;
  /** SHA-256 of the certificate's DER, 64 lowercase hex characters (what the link carries). */
  fingerprint: string;
}

// ---- DER ----

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
}

const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => tlv(0x31, Buffer.concat(parts));
/** [n] EXPLICIT (constructed, context-specific). */
const explicit = (n: number, inner: Buffer) => tlv(0xa0 | n, inner);

function oid(dotted: string): Buffer {
  const p = dotted.split('.').map(Number);
  const out = [40 * p[0]! + p[1]!];
  for (const v of p.slice(2)) {
    const b = [v & 0x7f];
    for (let x = Math.floor(v / 128); x > 0; x = Math.floor(x / 128)) b.unshift(0x80 | (x & 0x7f));
    out.push(...b);
  }
  return tlv(0x06, Buffer.from(out));
}

/** A non-negative INTEGER from big-endian bytes. */
function int(bytes: Buffer): Buffer {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  let b = bytes.subarray(i);
  if (b[0]! & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
}

/** UTCTime until 2049, GeneralizedTime from 2050 (RFC 5280 §4.1.2.5). */
function time(d: Date): Buffer {
  const two = (n: number) => String(n).padStart(2, '0');
  const y = d.getUTCFullYear();
  const rest = `${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
  return y < 2050
    ? tlv(0x17, Buffer.from(two(y % 100) + rest, 'ascii'))
    : tlv(0x18, Buffer.from(String(y) + rest, 'ascii'));
}

const bitString = (bytes: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), bytes]));
const octets = (bytes: Buffer) => tlv(0x04, bytes);

function extension(id: string, critical: boolean, value: Buffer): Buffer {
  return seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), octets(value));
}

function ipBytes(ip: string): Buffer | null {
  const p = ip.split('.');
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return Buffer.from(p.map(Number));
}

// ---- the certificate ----

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

/**
 * A new key and certificate. `ips`: addresses written in subjectAltName besides localhost and
 * 127.0.0.1 (only informative: the phone pins the fingerprint, not the address, so a new
 * Wi-Fi address does not need a new certificate).
 */
export function createPhoneCert(ips: string[] = [], now = new Date()): PhoneCert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const name = seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from('Zinarix Studio', 'utf8')))));
  // Whole seconds; a day back so a phone whose clock is a bit behind does not see it "not yet valid".
  const from = new Date(Math.floor(now.getTime() / 1000) * 1000 - 24 * 3600_000);
  const to = new Date(from);
  to.setUTCFullYear(to.getUTCFullYear() + CERT_YEARS);
  const serial = randomBytes(16);
  serial[0]! &= 0x7f;
  serial[0]! |= 0x01;

  const alt: Buffer[] = [tlv(0x82, Buffer.from('localhost', 'ascii'))];
  for (const ip of ['127.0.0.1', ...ips]) {
    const b = ipBytes(ip);
    if (b) alt.push(tlv(0x87, b));
  }
  const extensions = explicit(
    3,
    seq(
      // basicConstraints: not a CA.
      extension('2.5.29.19', true, seq()),
      // keyUsage: digitalSignature.
      extension('2.5.29.15', true, tlv(0x03, Buffer.from([0x07, 0x80]))),
      // extKeyUsage: serverAuth.
      extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),
      extension('2.5.29.17', false, seq(...alt)),
    ),
  );

  const tbs = seq(
    explicit(0, int(Buffer.from([2]))),
    int(serial),
    ECDSA_SHA256,
    name,
    seq(time(from), time(to)),
    name,
    spki,
    extensions,
  );
  const signature = sign('sha256', tbs, privateKey);
  const der = seq(tbs, ECDSA_SHA256, bitString(signature));
  const b64 = der.toString('base64').replace(/.{1,64}/g, '$&\n');
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${b64}-----END CERTIFICATE-----\n`,
    fingerprint: createHash('sha256').update(der).digest('hex'),
  };
}

/** SHA-256 of a PEM certificate's DER, lowercase hex. */
export function certFingerprint(pem: string): string {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
}

/**
 * The saved certificate (`file`, JSON with key and cert, written with user-only permissions),
 * or a new one when there is none, it cannot be read or `fresh` asks for a new one.
 */
export function loadPhoneCert(file: string, ips: string[] = [], fresh = false): PhoneCert {
  if (!fresh) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { key?: unknown; cert?: unknown };
      if (typeof raw.key === 'string' && typeof raw.cert === 'string') {
        createPrivateKey(raw.key);
        return { key: raw.key, cert: raw.cert, fingerprint: certFingerprint(raw.cert) };
      }
    } catch {
      /* none yet, or broken: a new one */
    }
  }
  const made = createPhoneCert(ips);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify({ key: made.key, cert: made.cert }), { mode: 0o600 });
  renameSync(tmp, file);
  return made;
}
