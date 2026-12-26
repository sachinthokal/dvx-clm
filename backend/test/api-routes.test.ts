import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { serializeLicensePayload } from '../src/contract.ts';
import { signPayload } from '../src/crypto.ts';
import worker from '../src/index.ts';
import type { Env, LicenseEventRecord, LicenseRecord } from '../src/types.ts';

function createInMemoryDb() {
  const licenses = new Map<string, LicenseRecord>();
  const events: LicenseEventRecord[] = [];
  let nextLicId = 1;
  let nextEventId = 1;

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes('SELECT * FROM licenses WHERE lid = ?')) {
                const lid = String(args[0]);
                return (licenses.get(lid) as T | undefined) ?? null;
              }
              if (sql.includes('SELECT lid FROM licenses WHERE lid LIKE ?')) {
                const prefix = String(args[0]).replace(/%$/, '');
                const matching = Array.from(licenses.keys())
                  .filter((k) => k.startsWith(prefix))
                  .sort()
                  .reverse();
                return (matching[0] ? { lid: matching[0] } : null) as T | null;
              }
              if (sql.includes('SELECT COUNT(*) AS total FROM licenses')) {
                return { total: licenses.size } as T;
              }
              return null;
            },
            async all<T>() {
              if (sql.includes('FROM license_events WHERE lid = ?')) {
                const lid = String(args[0]);
                return {
                  results: events.filter((e) => e.lid === lid).reverse() as T[],
                };
              }
              if (sql.includes('FROM licenses')) {
                return { results: Array.from(licenses.values()) as T[] };
              }
              return { results: [] as T[] };
            },
            async run() {
              if (sql.startsWith('INSERT INTO licenses')) {
                const [
                  lid,
                  app,
                  dev,
                  plan,
                  cust,
                  email,
                  notes,
                  iat,
                  exp,
                  payload,
                  sig,
                  createdAt,
                  updatedAt,
                ] = args as [
                  string,
                  string,
                  string,
                  LicenseRecord['plan'],
                  string,
                  string | null,
                  string | null,
                  string,
                  string,
                  string,
                  string,
                  string,
                  string,
                ];
                if (licenses.has(lid)) {
                  throw new Error('UNIQUE constraint failed: licenses.lid');
                }
                licenses.set(lid, {
                  id: nextLicId++,
                  lid,
                  app,
                  dev,
                  plan,
                  cust,
                  email,
                  notes,
                  iat,
                  exp,
                  status: 'ACTIVE',
                  payload,
                  sig,
                  revoked_at: null,
                  revoke_reason: null,
                  created_at: createdAt,
                  updated_at: updatedAt,
                });
                return { success: true };
              }
              if (sql.startsWith('INSERT INTO license_events')) {
                const [lid, eventType, details, createdAt] = args as [
                  string,
                  LicenseEventRecord['event_type'],
                  string,
                  string,
                ];
                events.push({
                  id: nextEventId++,
                  lid,
                  event_type: eventType,
                  details,
                  created_at: createdAt,
                });
                return { success: true };
              }
              if (sql.includes("SET status = 'REVOKED'")) {
                const [revokedAt, reason, updatedAt, lid] = args as [
                  string,
                  string,
                  string,
                  string,
                ];
                const rec = licenses.get(lid);
                if (rec) {
                  rec.status = 'REVOKED';
                  rec.revoked_at = revokedAt;
                  rec.revoke_reason = reason;
                  rec.updated_at = updatedAt;
                }
                return { success: true };
              }
              if (sql.startsWith('DELETE FROM license_events')) {
                const lid = String(args[0]);
                for (let i = events.length - 1; i >= 0; i--) {
                  if (events[i]?.lid === lid) events.splice(i, 1);
                }
                return { success: true };
              }
              if (sql.startsWith('DELETE FROM licenses')) {
                licenses.delete(String(args[0]));
                return { success: true };
              }
              return { success: true };
            },
          };
        },
      };
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      for (const stmt of statements) {
        await stmt.run();
      }
      return [];
    },
  };

  return db as unknown as D1Database;
}

function createEnv(): Env {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pkcs8B64 = Buffer.from(
    privateKey.export({ format: 'der', type: 'pkcs8' }),
  ).toString('base64');

  return {
    DB: createInMemoryDb(),
    ED25519_PRIVATE_KEY: pkcs8B64,
    ADMIN_TOKEN: 'super-secret-admin-token',
    GITHUB_PAT: 'ghp_test',
    ALLOWED_ORIGIN: 'https://clm.devopsvaultx.com',
  };
}

test('GET /health and GET /api/public-key return expected metadata', async () => {
  const env = createEnv();

  const healthRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/health'),
    env,
  );
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as { ok: boolean; service: string };
  assert.equal(health.ok, true);
  assert.equal(health.service, 'dvx-clm');

  const keyRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/api/public-key'),
    env,
  );
  assert.equal(keyRes.status, 200);
  const keyBody = (await keyRes.json()) as {
    algorithm: string;
    spkiBase64: string;
    pem: string;
  };
  assert.equal(keyBody.algorithm, 'Ed25519');
  assert.ok(keyBody.spkiBase64.length > 20);
  assert.ok(keyBody.pem.includes('BEGIN PUBLIC KEY'));
});

test('POST /api/licenses/verify handles malformed bundle JSON and NOT_FOUND DB status', async () => {
  const env = createEnv();

  // 1. Malformed bundle string -> 400 (not 500)
  const badRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/api/licenses/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle: '{not-valid-json' }),
    }),
    env,
  );
  assert.equal(badRes.status, 400);

  // 2. Valid signature but NOT_FOUND in DB -> valid: false
  const payload = serializeLicensePayload({
    lid: 'LIC-2026-9999',
    app: 'retail-pos',
    dev: 'DVXCLM-A1B-2C3D',
    plan: 'ANNUAL_1Y',
    exp: '2099-12-31T23:59:59Z',
    cust: 'Test Shop',
    iat: '2026-12-25T00:00:00Z',
  });
  const sig = await signPayload(payload, env.ED25519_PRIVATE_KEY);

  const notFoundRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/api/licenses/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload, sig }),
    }),
    env,
  );
  assert.equal(notFoundRes.status, 200);
  const body = (await notFoundRes.json()) as {
    valid: boolean;
    signatureValid: boolean;
    dbStatus: string;
  };
  assert.equal(body.signatureValid, true);
  assert.equal(body.dbStatus, 'NOT_FOUND');
  assert.equal(body.valid, false);
});

test('Admin license lifecycle: issue -> verify -> revoke -> delete', async () => {
  const env = createEnv();
  const authHeader = {
    Authorization: `Bearer ${env.ADMIN_TOKEN}`,
    'Content-Type': 'application/json',
  };

  // Unauthorized check
  const unauthRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/api/auth/check'),
    env,
  );
  assert.equal(unauthRes.status, 401);

  // Issue license
  const issueRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/api/licenses', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        app: 'retail-pos',
        dev: 'DVXCLM-A1B-2C3D',
        plan: 'ANNUAL_1Y',
        cust: 'Om Sai Brand Home',
      }),
    }),
    env,
  );
  assert.equal(issueRes.status, 201);
  const issued = (await issueRes.json()) as {
    license: LicenseRecord;
    payload: string;
    sig: string;
  };
  assert.match(issued.license.lid, /^LIC-\d{4}-0001$/);

  // Verify issued license
  const verifyRes = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/api/licenses/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: issued.payload, sig: issued.sig }),
    }),
    env,
  );
  assert.equal(verifyRes.status, 200);
  const verified = (await verifyRes.json()) as { valid: boolean; dbStatus: string };
  assert.equal(verified.valid, true);
  assert.equal(verified.dbStatus, 'ACTIVE');

  // Revoke license
  const revokeRes = await worker.fetch(
    new Request(
      `https://clm-api.devopsvaultx.com/api/licenses/${issued.license.lid}/revoke`,
      {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ reason: 'Test revoke' }),
      },
    ),
    env,
  );
  assert.equal(revokeRes.status, 200);

  // Delete revoked license
  const delRes = await worker.fetch(
    new Request(
      `https://clm-api.devopsvaultx.com/api/licenses/${issued.license.lid}`,
      {
        method: 'DELETE',
        headers: authHeader,
      },
    ),
    env,
  );
  assert.equal(delRes.status, 200);
});

test('CORS omits Access-Control-Allow-Origin for untrusted origins', async () => {
  const env = createEnv();
  const res = await worker.fetch(
    new Request('https://clm-api.devopsvaultx.com/health', {
      headers: { Origin: 'https://evil.example.com' },
    }),
    env,
  );
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
});
