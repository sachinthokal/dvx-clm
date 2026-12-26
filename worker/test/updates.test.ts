import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { serializeLicensePayload } from '../src/contract.ts';
import {
  signDownloadToken,
  signPayload,
  verifyDownloadToken,
} from '../src/crypto.ts';
import type { Env } from '../src/types.ts';
import {
  handleDownloadUpdate,
  handleLatestUpdate,
  parseSha256Sums,
} from '../src/updates.ts';

function createMockDb(records: Record<string, { status: string }>): D1Database {
  return {
    prepare(_sql: string) {
      return {
        bind(...args: unknown[]) {
          const lid = String(args[0] ?? '');
          return {
            async first<T>() {
              return (records[lid] as T | undefined) ?? null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

async function createTestFixture(opts?: {
  exp?: string;
  dev?: string;
  app?: string;
  dbStatus?: 'ACTIVE' | 'REVOKED' | 'MISSING';
}) {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pkcs8B64 = Buffer.from(
    privateKey.export({ format: 'der', type: 'pkcs8' }),
  ).toString('base64');

  const lid = 'LIC-2026-0001';
  const payload = serializeLicensePayload({
    lid,
    app: opts?.app ?? 'retail-management-system',
    dev: opts?.dev ?? 'DVXCLM-A1B-2C3D',
    plan: 'ANNUAL_1Y',
    exp: opts?.exp ?? '2099-12-31T23:59:59Z',
    cust: 'Om Sai Brand Home',
    iat: '2026-12-25T00:00:00Z',
  });
  const sig = await signPayload(payload, pkcs8B64);

  const dbRecords: Record<string, { status: string }> = {};
  if (opts?.dbStatus !== 'MISSING') {
    dbRecords[lid] = { status: opts?.dbStatus ?? 'ACTIVE' };
  }

  const env: Env = {
    DB: createMockDb(dbRecords),
    ED25519_PRIVATE_KEY: pkcs8B64,
    ADMIN_TOKEN: 'test-admin-token',
    GITHUB_PAT: 'ghp_test_secret_token',
  };

  return { env, payload, sig, lid };
}

test('HMAC download token sign/verify succeeds and rejects tampered or expired tokens', async () => {
  const secret = 'test-hmac-secret';
  const now = 1_700_000_000_000;
  const token = await signDownloadToken(
    {
      assetId: 42,
      version: '2.1.0',
      lid: 'LIC-2026-0001',
      exp: now + 10 * 60 * 1000,
    },
    secret,
  );

  const verified = await verifyDownloadToken(token, secret, now + 1000);
  assert.deepEqual(verified, {
    assetId: 42,
    version: '2.1.0',
    lid: 'LIC-2026-0001',
    exp: now + 10 * 60 * 1000,
  });

  // Expired
  assert.equal(
    await verifyDownloadToken(token, secret, now + 10 * 60 * 1000 + 1),
    null,
  );

  // Tampered
  const [p, s] = token.split('.');
  assert.equal(await verifyDownloadToken(`${p}x.${s}`, secret, now + 1000), null);
  assert.equal(await verifyDownloadToken(token, 'wrong-secret', now + 1000), null);
});

test('parseSha256Sums extracts matching SHA-256 for .exe asset', () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const content = [
    `${hashA}  other-file.zip`,
    `${hashB} *Retail-Management-Setup-v2.1.0.exe`,
  ].join('\n');

  assert.equal(
    parseSha256Sums(content, 'Retail-Management-Setup-v2.1.0.exe'),
    hashB,
  );
  assert.equal(parseSha256Sums(`${hashA}\n`, 'any.exe'), hashA);
});

test('POST /api/updates/latest returns update metadata and download token for active license', async () => {
  const { env, payload, sig } = await createTestFixture();
  const exeHash = 'c'.repeat(64);
  const seenCalls: Array<{ url: string; auth: string | null; accept: string | null }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    seenCalls.push({
      url,
      auth: headers.get('Authorization'),
      accept: headers.get('Accept'),
    });

    if (url.endsWith('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: 'v2.4.1',
          body: 'Bug fixes and POS improvements',
          assets: [
            {
              id: 9901,
              name: 'Retail-Management-Setup-v2.4.1.exe',
              url: 'https://api.github.com/repos/sachinthokal/retail-management-system/releases/assets/9901',
            },
            {
              id: 9902,
              name: 'SHA256SUMS.txt',
              url: 'https://api.github.com/repos/sachinthokal/retail-management-system/releases/assets/9902',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/releases/assets/9902')) {
      return new Response(
        `${exeHash}  Retail-Management-Setup-v2.4.1.exe\n`,
        { status: 200 },
      );
    }

    return new Response('Not Found', { status: 404 });
  };

  const req = new Request('https://clm-api.devopsvaultx.com/api/updates/latest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appId: 'retail-management-system',
      deviceId: 'dvxclm-a1b-2c3d',
      currentVersion: '2.4.0',
      licensePayload: payload,
      licenseSig: sig,
    }),
  });

  const res = await handleLatestUpdate(req, env, {}, mockFetch);
  assert.equal(res.status, 200);

  const data = (await res.json()) as {
    latestVersion: string;
    downloadUrl: string;
    releaseUrl: string;
    sha256: string;
    releaseNotes: string;
  };

  assert.equal(data.latestVersion, '2.4.1');
  assert.equal(data.releaseUrl, 'https://clm-api.devopsvaultx.com');
  assert.equal(data.sha256, exeHash);
  assert.equal(data.releaseNotes, 'Bug fixes and POS improvements');
  assert.ok(
    data.downloadUrl.startsWith(
      'https://clm-api.devopsvaultx.com/api/updates/download?token=',
    ),
  );

  // Verify GitHub API was called with PAT
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0]?.auth, 'Bearer ghp_test_secret_token');
  assert.equal(seenCalls[1]?.accept, 'application/octet-stream');

  // Now verify GET /api/updates/download with the minted token streams the .exe
  const downloadMockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    assert.equal(
      url,
      'https://api.github.com/repos/sachinthokal/retail-management-system/releases/assets/9901',
    );
    assert.equal(headers.get('Authorization'), 'Bearer ghp_test_secret_token');
    assert.equal(headers.get('Accept'), 'application/octet-stream');
    return new Response(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': '4',
      },
    });
  };

  const dlReq = new Request(data.downloadUrl, { method: 'GET' });
  const dlRes = await handleDownloadUpdate(dlReq, env, {}, downloadMockFetch);
  assert.equal(dlRes.status, 200);
  assert.equal(
    dlRes.headers.get('Content-Disposition'),
    'attachment; filename="Retail-Management-Setup-v2.4.1.exe"',
  );
  assert.equal(dlRes.headers.get('Content-Length'), '4');
  const bytes = new Uint8Array(await dlRes.arrayBuffer());
  assert.deepEqual(Array.from(bytes), [0x4d, 0x5a, 0x90, 0x00]);
});

test('POST /api/updates/latest returns 403 for invalid sig, wrong device, expired, revoked, or missing license', async () => {
  const noFetch: typeof fetch = async () => {
    throw new Error('GitHub API must not be called for invalid licenses');
  };

  // 1. Invalid signature
  {
    const { env, payload } = await createTestFixture();
    const req = new Request('https://clm-api.devopsvaultx.com/api/updates/latest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appId: 'retail-management-system',
        deviceId: 'DVXCLM-A1B-2C3D',
        currentVersion: '1.0.0',
        licensePayload: payload,
        licenseSig: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      }),
    });
    const res = await handleLatestUpdate(req, env, {}, noFetch);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Active license required' });
  }

  // 2. Mismatched deviceId
  {
    const { env, payload, sig } = await createTestFixture();
    const req = new Request('https://clm-api.devopsvaultx.com/api/updates/latest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appId: 'retail-management-system',
        deviceId: 'DVXCLM-ZZZ-9999',
        currentVersion: '1.0.0',
        licensePayload: payload,
        licenseSig: sig,
      }),
    });
    const res = await handleLatestUpdate(req, env, {}, noFetch);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Active license required' });
  }

  // 3. Expired license
  {
    const { env, payload, sig } = await createTestFixture({
      exp: '2020-01-01T00:00:00Z',
    });
    const req = new Request('https://clm-api.devopsvaultx.com/api/updates/latest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appId: 'retail-management-system',
        deviceId: 'DVXCLM-A1B-2C3D',
        currentVersion: '1.0.0',
        licensePayload: payload,
        licenseSig: sig,
      }),
    });
    const res = await handleLatestUpdate(req, env, {}, noFetch);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Active license required' });
  }

  // 4. Revoked license in DB
  {
    const { env, payload, sig } = await createTestFixture({
      dbStatus: 'REVOKED',
    });
    const req = new Request('https://clm-api.devopsvaultx.com/api/updates/latest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appId: 'retail-management-system',
        deviceId: 'DVXCLM-A1B-2C3D',
        currentVersion: '1.0.0',
        licensePayload: payload,
        licenseSig: sig,
      }),
    });
    const res = await handleLatestUpdate(req, env, {}, noFetch);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Active license required' });
  }

  // 5. Missing license in DB
  {
    const { env, payload, sig } = await createTestFixture({
      dbStatus: 'MISSING',
    });
    const req = new Request('https://clm-api.devopsvaultx.com/api/updates/latest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appId: 'retail-management-system',
        deviceId: 'DVXCLM-A1B-2C3D',
        currentVersion: '1.0.0',
        licensePayload: payload,
        licenseSig: sig,
      }),
    });
    const res = await handleLatestUpdate(req, env, {}, noFetch);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Active license required' });
  }
});

test('GET /api/updates/download rejects missing or invalid token with 403', async () => {
  const { env } = await createTestFixture();
  const req = new Request(
    'https://clm-api.devopsvaultx.com/api/updates/download?token=invalid.token',
    { method: 'GET' },
  );
  const res = await handleDownloadUpdate(req, env, {});
  assert.equal(res.status, 403);
});
