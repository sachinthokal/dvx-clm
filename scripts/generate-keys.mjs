#!/usr/bin/env node
/**
 * DVX-CLM Ed25519 Keypair & Admin Token Generator
 * Uses Node.js built-in crypto (zero dependencies).
 * Outputs:
 *  - ED25519_PRIVATE_KEY (PKCS8 Base64) -> store in Cloudflare Worker secret
 *  - ED25519_PUBLIC_KEY_SPKI_B64 & PEM -> embed in client apps to verify licenses offline
 *  - ADMIN_TOKEN (256-bit hex) -> store in Cloudflare Worker secret
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');

const privatePkcs8Der = privateKey.export({ format: 'der', type: 'pkcs8' });
const publicSpkiDer = publicKey.export({ format: 'der', type: 'spki' });
const publicPem = publicKey.export({ format: 'pem', type: 'spki' });

const privateB64 = Buffer.from(privatePkcs8Der).toString('base64');
const publicB64 = Buffer.from(publicSpkiDer).toString('base64');
const adminToken = randomBytes(32).toString('hex');

console.log('=== DVX-CLM Secrets (DO NOT COMMIT TO GIT) ===\n');
console.log('1. ED25519_PRIVATE_KEY (PKCS8 Base64) -> `wrangler secret put ED25519_PRIVATE_KEY`');
console.log(privateB64);
console.log('\n2. ADMIN_TOKEN -> `wrangler secret put ADMIN_TOKEN`');
console.log(adminToken);
console.log('\n=== Client Verification Public Key (Safe to embed in client apps) ===\n');
console.log('SPKI Base64:');
console.log(publicB64);
console.log('\nPEM:');
console.log(publicPem.trim());
