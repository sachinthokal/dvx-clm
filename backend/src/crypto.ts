/**
 * Ed25519 cryptographic utilities using Web Crypto API (Cloudflare Workers & Node 20+).
 */

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

export function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.trim();
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  return base64ToBytes(b64);
}

export async function importEd25519PrivateKey(
  pkcs8Base64: string,
  extractable = false,
): Promise<CryptoKey> {
  const der = base64ToBytes(pkcs8Base64);
  return crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'Ed25519' },
    extractable,
    ['sign'],
  );
}

export async function importEd25519PublicKeyFromSpki(
  spkiBase64: string,
): Promise<CryptoKey> {
  const der = base64ToBytes(spkiBase64);
  return crypto.subtle.importKey('spki', der, { name: 'Ed25519' }, true, [
    'verify',
  ]);
}

/**
 * Derives SPKI Base64 and PEM public key from a PKCS8 Base64 Ed25519 private key.
 */
export async function derivePublicKeyFromPrivate(pkcs8Base64: string): Promise<{
  spkiBase64: string;
  pem: string;
  cryptoKey: CryptoKey;
}> {
  const privateKey = await importEd25519PrivateKey(pkcs8Base64, true);
  const jwk = (await crypto.subtle.exportKey('jwk', privateKey)) as JsonWebKey;
  if (!jwk.x) {
    throw new Error('Failed to derive Ed25519 public key component (x) from JWK.');
  }
  const rawPub = base64UrlToBytes(jwk.x);
  const spki = new Uint8Array(ED25519_SPKI_PREFIX.length + rawPub.length);
  spki.set(ED25519_SPKI_PREFIX, 0);
  spki.set(rawPub, ED25519_SPKI_PREFIX.length);

  const spkiBase64 = bytesToBase64(spki);
  const lines = spkiBase64.match(/.{1,64}/g) ?? [spkiBase64];
  const pem = `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
  const cryptoKey = await importEd25519PublicKeyFromSpki(spkiBase64);

  return { spkiBase64, pem, cryptoKey };
}

export async function signPayload(
  payload: string,
  pkcs8Base64: string,
): Promise<string> {
  const key = await importEd25519PrivateKey(pkcs8Base64, false);
  const data = new TextEncoder().encode(payload);
  const sigBuf = await crypto.subtle.sign('Ed25519', key, data);
  return bytesToBase64(new Uint8Array(sigBuf));
}

export async function verifyPayloadSignature(
  payload: string,
  sigBase64: string,
  publicKey: CryptoKey,
): Promise<boolean> {
  try {
    const data = new TextEncoder().encode(payload);
    const sigBytes = base64ToBytes(sigBase64);
    return await crypto.subtle.verify('Ed25519', publicKey, sigBytes, data);
  } catch {
    return false;
  }
}

/**
 * Constant-time string comparison to prevent timing side-channels on bearer token checks.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export interface DownloadTokenPayload {
  assetId: number;
  version: string;
  lid: string;
  exp: number;
}

async function importDownloadHmacKey(secret: string): Promise<CryptoKey> {
  const material = new TextEncoder().encode(`dvx-clm-download-token-v1:${secret}`);
  const keyBytes = await crypto.subtle.digest('SHA-256', material);
  return crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/**
 * Mints a short-lived HMAC-SHA256 signed download token (`<payloadB64Url>.<sigB64Url>`).
 */
export async function signDownloadToken(
  payload: DownloadTokenPayload,
  secret: string,
): Promise<string> {
  const key = await importDownloadHmacKey(secret);
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadPart = bytesToBase64Url(payloadBytes);
  const sigBuf = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(payloadPart),
  );
  const sigPart = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${payloadPart}.${sigPart}`;
}

/**
 * Verifies an HMAC-SHA256 download token and checks expiry (`exp > nowMs`).
 */
export async function verifyDownloadToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): Promise<DownloadTokenPayload | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return null;
    }
    const [payloadPart, sigPart] = parts;
    const key = await importDownloadHmacKey(secret);
    const sigBytes = base64UrlToBytes(sigPart);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(payloadPart),
    );
    if (!valid) {
      return null;
    }
    const decodedJson = new TextDecoder().decode(base64UrlToBytes(payloadPart));
    const parsed = JSON.parse(decodedJson) as Partial<DownloadTokenPayload>;
    if (
      typeof parsed.assetId !== 'number' ||
      !Number.isInteger(parsed.assetId) ||
      parsed.assetId <= 0 ||
      typeof parsed.version !== 'string' ||
      parsed.version.length === 0 ||
      typeof parsed.lid !== 'string' ||
      parsed.lid.length === 0 ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return {
      assetId: parsed.assetId,
      version: parsed.version,
      lid: parsed.lid,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
