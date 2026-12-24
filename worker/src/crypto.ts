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
