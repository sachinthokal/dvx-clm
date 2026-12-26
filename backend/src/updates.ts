import {
  derivePublicKeyFromPrivate,
  signDownloadToken,
  verifyDownloadToken,
  verifyPayloadSignature,
} from './crypto.ts';
import type { Env, LicensePayloadObject } from './types.js';

const GITHUB_OWNER_REPO = 'sachinthokal/retail-management-system';
const GITHUB_API_BASE = `https://api.github.com/repos/${GITHUB_OWNER_REPO}`;
const EXPECTED_UPDATE_APP_ID = 'retail-management-system';
const DOWNLOAD_TOKEN_TTL_MS = 10 * 60 * 1000;

interface GitHubReleaseAsset {
  id: number;
  name: string;
  url: string;
  browser_download_url?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  body?: string | null;
  assets?: GitHubReleaseAsset[];
}

export interface LatestUpdateRequestBody {
  appId?: string;
  deviceId?: string;
  currentVersion?: string;
  licensePayload?: string;
  licenseSig?: string;
}

function getTokenSigningSecret(env: Env): string {
  return env.UPDATE_TOKEN_SECRET?.trim() || env.ED25519_PRIVATE_KEY;
}

function githubHeaders(githubPat: string, accept: string): Record<string, string> {
  return {
    Authorization: `Bearer ${githubPat}`,
    Accept: accept,
    'User-Agent': 'dvx-clm-worker',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/**
 * Extracts the SHA-256 hex digest for the given `.exe` asset from a SHA256SUMS.txt file.
 */
export function parseSha256Sums(content: string, exeFileName: string): string {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const targetLower = exeFileName.toLowerCase();
  let exeFallback = '';
  let singleHashFallback = '';

  for (const line of lines) {
    const match = /^([a-f0-9]{64})(?:\s+\*?(.+))?$/i.exec(line);
    if (!match) continue;
    const hash = match[1]!.toLowerCase();
    const file = match[2]?.trim().toLowerCase() ?? '';

    if (file === targetLower || file.endsWith(`/${targetLower}`)) {
      return hash;
    }
    if (!exeFallback && file.endsWith('.exe')) {
      exeFallback = hash;
    }
    if (!singleHashFallback && !file && lines.length === 1) {
      singleHashFallback = hash;
    }
  }

  return exeFallback || singleHashFallback;
}

export async function validateActiveLicense(
  body: LatestUpdateRequestBody,
  env: Env,
  nowMs = Date.now(),
): Promise<{ ok: true; decoded: LicensePayloadObject } | { ok: false }> {
  if (
    typeof body.licensePayload !== 'string' ||
    typeof body.licenseSig !== 'string' ||
    typeof body.deviceId !== 'string' ||
    !body.licensePayload.trim() ||
    !body.licenseSig.trim() ||
    !body.deviceId.trim()
  ) {
    return { ok: false };
  }

  const { cryptoKey } = await derivePublicKeyFromPrivate(env.ED25519_PRIVATE_KEY);
  const signatureValid = await verifyPayloadSignature(
    body.licensePayload,
    body.licenseSig,
    cryptoKey,
  );
  if (!signatureValid) {
    return { ok: false };
  }

  let decoded: LicensePayloadObject;
  try {
    decoded = JSON.parse(body.licensePayload) as LicensePayloadObject;
  } catch {
    return { ok: false };
  }

  if (
    !decoded ||
    typeof decoded.lid !== 'string' ||
    !decoded.lid ||
    typeof decoded.app !== 'string' ||
    !decoded.app ||
    typeof decoded.dev !== 'string' ||
    !decoded.dev ||
    typeof decoded.exp !== 'string'
  ) {
    return { ok: false };
  }

  if (decoded.app !== EXPECTED_UPDATE_APP_ID) {
    return { ok: false };
  }

  if (typeof body.appId === 'string' && body.appId.trim().length > 0) {
    if (decoded.app !== body.appId.trim()) {
      return { ok: false };
    }
  }

  const normalizedDeviceId = body.deviceId.trim().toUpperCase();
  if (decoded.dev !== '*' && decoded.dev.toUpperCase() !== normalizedDeviceId) {
    return { ok: false };
  }

  const expMs = Date.parse(decoded.exp);
  if (!Number.isFinite(expMs) || expMs < nowMs) {
    return { ok: false };
  }

  const dbRecord = await env.DB.prepare(
    `SELECT status FROM licenses WHERE lid = ? LIMIT 1`,
  )
    .bind(decoded.lid)
    .first<{ status: string }>();

  if (!dbRecord || dbRecord.status !== 'ACTIVE') {
    return { ok: false };
  }

  return { ok: true, decoded };
}

export async function handleLatestUpdate(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!env.ED25519_PRIVATE_KEY) {
    return new Response(
      JSON.stringify({ error: 'Server signing key not configured.' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  let body: LatestUpdateRequestBody;
  try {
    body = (await request.json()) as LatestUpdateRequestBody;
  } catch {
    return new Response(
      JSON.stringify({ error: 'Invalid JSON body.' }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  if (!body || typeof body !== 'object') {
    return new Response(
      JSON.stringify({ error: 'Active license required' }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const validation = await validateActiveLicense(body, env);
  if (!validation.ok) {
    return new Response(
      JSON.stringify({ error: 'Active license required' }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  if (!env.GITHUB_PAT || !env.GITHUB_PAT.trim()) {
    return new Response(
      JSON.stringify({ error: 'Update source not configured.' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const ghReleaseRes = await fetchImpl(`${GITHUB_API_BASE}/releases/latest`, {
    headers: githubHeaders(env.GITHUB_PAT.trim(), 'application/vnd.github+json'),
  });

  if (!ghReleaseRes.ok) {
    return new Response(
      JSON.stringify({ error: 'Failed to fetch latest release metadata.' }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const release = (await ghReleaseRes.json()) as GitHubReleaseResponse;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const exeAsset = assets.find((a) => a.name.toLowerCase().endsWith('.exe'));

  if (!exeAsset || typeof exeAsset.id !== 'number') {
    return new Response(
      JSON.stringify({ error: 'No Windows installer asset found in latest release.' }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const version = (release.tag_name ?? '').trim().replace(/^v/i, '') || '0.0.0';

  let sha256 = '';
  const sumsAsset = assets.find(
    (a) => a.name.toLowerCase() === 'sha256sums.txt',
  );
  if (sumsAsset && typeof sumsAsset.id === 'number') {
    const sumsRes = await fetchImpl(
      `${GITHUB_API_BASE}/releases/assets/${sumsAsset.id}`,
      {
        headers: githubHeaders(env.GITHUB_PAT.trim(), 'application/octet-stream'),
      },
    );
    if (sumsRes.ok) {
      const sumsText = await sumsRes.text();
      sha256 = parseSha256Sums(sumsText, exeAsset.name);
    }
  }

  const token = await signDownloadToken(
    {
      assetId: exeAsset.id,
      version,
      lid: validation.decoded.lid,
      exp: Date.now() + DOWNLOAD_TOKEN_TTL_MS,
    },
    getTokenSigningSecret(env),
  );

  const apiBaseUrl = new URL(request.url).origin;

  return new Response(
    JSON.stringify({
      latestVersion: version,
      downloadUrl: `${apiBaseUrl}/api/updates/download?token=${encodeURIComponent(token)}`,
      releaseUrl: apiBaseUrl,
      sha256,
      releaseNotes: release.body ?? '',
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
      },
    },
  );
}

export async function handleDownloadUpdate(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!env.ED25519_PRIVATE_KEY) {
    return new Response(
      JSON.stringify({ error: 'Server signing key not configured.' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const url = new URL(request.url);
  const token = url.searchParams.get('token')?.trim();
  if (!token) {
    return new Response(
      JSON.stringify({ error: 'Invalid or expired download token.' }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const payload = await verifyDownloadToken(token, getTokenSigningSecret(env));
  if (!payload) {
    return new Response(
      JSON.stringify({ error: 'Invalid or expired download token.' }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  if (!env.GITHUB_PAT || !env.GITHUB_PAT.trim()) {
    return new Response(
      JSON.stringify({ error: 'Update source not configured.' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const ghAssetRes = await fetchImpl(
    `${GITHUB_API_BASE}/releases/assets/${payload.assetId}`,
    {
      headers: githubHeaders(env.GITHUB_PAT.trim(), 'application/octet-stream'),
    },
  );

  if (!ghAssetRes.ok || !ghAssetRes.body) {
    return new Response(
      JSON.stringify({ error: 'Failed to download release asset from GitHub.' }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      },
    );
  }

  const safeVersion = payload.version.replace(/[^A-Za-z0-9._-]/g, '') || '0.0.0';
  const headers = new Headers(corsHeaders);
  headers.set(
    'Content-Type',
    ghAssetRes.headers.get('Content-Type') || 'application/octet-stream',
  );
  headers.set(
    'Content-Disposition',
    `attachment; filename="Retail-Management-Setup-v${safeVersion}.exe"`,
  );
  const contentLength = ghAssetRes.headers.get('Content-Length');
  if (contentLength) {
    headers.set('Content-Length', contentLength);
  }
  headers.set('Cache-Control', 'no-store');

  return new Response(ghAssetRes.body, {
    status: 200,
    headers,
  });
}
