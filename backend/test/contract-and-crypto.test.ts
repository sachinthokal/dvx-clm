import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import {
  buildCombinedBundle,
  computeExpiryDate,
  formatUtcIsoSeconds,
  isValidPlan,
  normalizeAndValidateDeviceId,
  PLAN_DAYS,
  serializeLicensePayload,
} from '../src/contract.ts';
import { getCorsHeaders } from '../src/cors.ts';
import {
  constantTimeEqual,
  derivePublicKeyFromPrivate,
  signPayload,
  verifyPayloadSignature,
} from '../src/crypto.ts';

test('serializeLicensePayload produces exact minified JSON with exact key order', () => {
  const payload = serializeLicensePayload({
    lid: 'LIC-2026-0001',
    app: 'retail-pos',
    dev: 'DVXCLM-A1B-2C3D',
    plan: 'ANNUAL_1Y',
    exp: '2027-12-25T00:00:00Z',
    cust: 'Om Sai Brand Home',
    iat: '2026-12-25T00:00:00Z',
  });

  assert.equal(
    payload,
    '{"lid":"LIC-2026-0001","app":"retail-pos","dev":"DVXCLM-A1B-2C3D","plan":"ANNUAL_1Y","exp":"2027-12-25T00:00:00Z","cust":"Om Sai Brand Home","iat":"2026-12-25T00:00:00Z"}',
  );
});

test('5 supported plans compute exact expiry durations', () => {
  const base = new Date('2026-12-25T00:00:00Z');
  const expected: Record<string, string> = {
    TRIAL_14D: '2027-01-08T00:00:00Z',
    SHORT_30D: '2027-01-24T00:00:00Z',
    ANNUAL_1Y: '2027-12-25T00:00:00Z',
    BIENNIAL_2Y: '2028-12-24T00:00:00Z', // 2028 is a leap year (730 days)
    LONG_3Y: '2029-12-24T00:00:00Z',
  };

  for (const [plan, expStr] of Object.entries(expected)) {
    assert.equal(isValidPlan(plan), true);
    if (isValidPlan(plan)) {
      const exp = formatUtcIsoSeconds(computeExpiryDate(base, plan));
      assert.equal(exp, expStr);
      assert.ok(PLAN_DAYS[plan] > 0);
    }
  }
  assert.equal(isValidPlan('LIFETIME'), false);
});

test('Device ID validation enforces DVXCLM-XXX-XXXX and explicit wildcard opt-in', () => {
  assert.deepEqual(normalizeAndValidateDeviceId('dvxclm-a1b-2c3d', false), {
    valid: true,
    dev: 'DVXCLM-A1B-2C3D',
  });
  assert.equal(normalizeAndValidateDeviceId('INVALID-123', false).valid, false);
  assert.equal(normalizeAndValidateDeviceId('*', false).valid, false);
  assert.deepEqual(normalizeAndValidateDeviceId('*', true), {
    valid: true,
    dev: '*',
  });
});

test('Ed25519 signing, public key derivation, and bundle verification', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pkcs8B64 = Buffer.from(
    privateKey.export({ format: 'der', type: 'pkcs8' }),
  ).toString('base64');
  const expectedSpkiB64 = Buffer.from(
    publicKey.export({ format: 'der', type: 'spki' }),
  ).toString('base64');

  const derived = await derivePublicKeyFromPrivate(pkcs8B64);
  assert.equal(derived.spkiBase64, expectedSpkiB64);

  const payload = serializeLicensePayload({
    lid: 'LIC-2026-0001',
    app: 'retail-pos',
    dev: 'DVXCLM-A1B-2C3D',
    plan: 'ANNUAL_1Y',
    exp: '2027-12-25T00:00:00Z',
    cust: 'Om Sai Brand Home',
    iat: '2026-12-25T00:00:00Z',
  });

  const sig = await signPayload(payload, pkcs8B64);
  const bundle = buildCombinedBundle(payload, sig);
  assert.equal(bundle.payload, payload);
  assert.equal(bundle.sig, sig);

  assert.equal(
    await verifyPayloadSignature(payload, sig, derived.cryptoKey),
    true,
  );
  assert.equal(
    await verifyPayloadSignature(payload + ' ', sig, derived.cryptoKey),
    false,
  );
});

test('CORS allows configured origins and localhost:5173', () => {
  const req = new Request('https://clm.example.workers.dev/health', {
    headers: { Origin: 'https://myorg.github.io' },
  });
  const headers = getCorsHeaders(
    req,
    'https://myorg.github.io,http://localhost:5173',
  );
  assert.equal(headers['Access-Control-Allow-Origin'], 'https://myorg.github.io');

  assert.equal(constantTimeEqual('abc123', 'abc123'), true);
  assert.equal(constantTimeEqual('abc123', 'abc124'), false);
});
