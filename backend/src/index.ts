import {
  APP_ID_REGEX,
  buildCombinedBundle,
  computeExpiryDate,
  formatUtcIsoSeconds,
  isValidPlan,
  LICENSE_ID_REGEX,
  normalizeAndValidateDeviceId,
  PLAN_DAYS,
  serializeLicensePayload,
  SUPPORTED_PLANS,
} from './contract.ts';
import { getCorsHeaders } from './cors.ts';
import {
  constantTimeEqual,
  derivePublicKeyFromPrivate,
  signPayload,
  verifyPayloadSignature,
} from './crypto.ts';
import type {
  Env,
  LicenseEventRecord,
  LicensePayloadObject,
  LicenseRecord,
} from './types.ts';
import { handleDownloadUpdate, handleLatestUpdate } from './updates.ts';

function jsonResponse(
  data: unknown,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function errorResponse(
  message: string,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return jsonResponse({ error: message }, status, corsHeaders);
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim() ?? null;
}

function isAuthorized(request: Request, env: Env): boolean {
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.trim().length === 0) {
    return false;
  }
  const token = extractBearerToken(request);
  if (!token) return false;
  return constantTimeEqual(token, env.ADMIN_TOKEN.trim());
}

async function parseJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

async function generateNextLicenseId(db: D1Database, year: number): Promise<string> {
  const prefix = `LIC-${year}-`;
  const row = await db
    .prepare(
      `SELECT lid FROM licenses WHERE lid LIKE ? ORDER BY length(lid) DESC, lid DESC LIMIT 1`,
    )
    .bind(`${prefix}%`)
    .first<{ lid: string }>();

  let nextNum = 1;
  if (row?.lid) {
    const suffix = row.lid.slice(prefix.length);
    const parsed = Number.parseInt(suffix, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      nextNum = parsed + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

async function recordEvent(
  db: D1Database,
  lid: string,
  eventType: 'ISSUED' | 'RENEWED' | 'REVOKED' | 'REACTIVATED',
  details: Record<string, unknown>,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO license_events (lid, event_type, details, created_at) VALUES (?, ?, ?, ?)`,
    )
    .bind(lid, eventType, JSON.stringify(details), nowIso)
    .run();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsHeaders = getCorsHeaders(request, env.ALLOWED_ORIGIN);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // 1. Public Health Check
      if (request.method === 'GET' && path === '/health') {
        return jsonResponse(
          {
            ok: true,
            service: 'dvx-clm',
            plans: SUPPORTED_PLANS,
            timestamp: formatUtcIsoSeconds(new Date()),
          },
          200,
          corsHeaders,
        );
      }

      // 2. Public Key Endpoint (derived from ED25519_PRIVATE_KEY)
      if (request.method === 'GET' && path === '/api/public-key') {
        if (!env.ED25519_PRIVATE_KEY) {
          return errorResponse('Server signing key not configured.', 500, corsHeaders);
        }
        const { spkiBase64, pem } = await derivePublicKeyFromPrivate(
          env.ED25519_PRIVATE_KEY,
        );
        return jsonResponse(
          {
            algorithm: 'Ed25519',
            spkiBase64,
            pem,
          },
          200,
          corsHeaders,
        );
      }

      // 3. Public License Verification Endpoint
      if (request.method === 'POST' && path === '/api/licenses/verify') {
        if (!env.ED25519_PRIVATE_KEY) {
          return errorResponse('Server signing key not configured.', 500, corsHeaders);
        }
        const body = await parseJsonBody<{
          payload?: string;
          sig?: string;
          bundle?: string | { payload?: string; sig?: string };
        }>(request);

        if (!body) {
          return errorResponse('Invalid JSON body.', 400, corsHeaders);
        }

        let payload = body.payload;
        let sig = body.sig;

        if ((!payload || !sig) && body.bundle) {
          let parsedBundle: { payload?: string; sig?: string } | null = null;
          if (typeof body.bundle === 'string') {
            try {
              parsedBundle = JSON.parse(body.bundle) as {
                payload?: string;
                sig?: string;
              };
            } catch {
              return errorResponse('Invalid bundle JSON.', 400, corsHeaders);
            }
          } else {
            parsedBundle = body.bundle;
          }
          payload = parsedBundle?.payload;
          sig = parsedBundle?.sig;
        }

        if (!payload || !sig) {
          return errorResponse(
            'Provide either { payload, sig } or { bundle }.',
            400,
            corsHeaders,
          );
        }

        const { cryptoKey } = await derivePublicKeyFromPrivate(
          env.ED25519_PRIVATE_KEY,
        );
        const signatureValid = await verifyPayloadSignature(
          payload,
          sig,
          cryptoKey,
        );

        let decoded: LicensePayloadObject | null = null;
        try {
          decoded = JSON.parse(payload) as LicensePayloadObject;
        } catch {
          decoded = null;
        }

        let dbRecord: LicenseRecord | null = null;
        if (decoded?.lid) {
          dbRecord = await env.DB.prepare(
            `SELECT * FROM licenses WHERE lid = ? LIMIT 1`,
          )
            .bind(decoded.lid)
            .first<LicenseRecord>();
        }

        const nowMs = Date.now();
        const expMs = decoded?.exp ? Date.parse(decoded.exp) : Number.NaN;
        const isExpired = Number.isFinite(expMs) ? expMs < nowMs : true;
        const isRevoked = dbRecord?.status === 'REVOKED';
        const isActiveInDb = dbRecord?.status === 'ACTIVE';

        return jsonResponse(
          {
            valid: signatureValid && !isExpired && !isRevoked && isActiveInDb,
            signatureValid,
            isExpired,
            isRevoked,
            dbStatus: dbRecord?.status ?? 'NOT_FOUND',
            decoded,
          },
          200,
          corsHeaders,
        );
      }

      // 4. License-Gated Update Check Endpoint
      if (request.method === 'POST' && path === '/api/updates/latest') {
        return handleLatestUpdate(request, env, corsHeaders);
      }

      // 5. Short-Lived Token-Gated Installer Download Endpoint
      if (request.method === 'GET' && path === '/api/updates/download') {
        return handleDownloadUpdate(request, env, corsHeaders);
      }

      // --- Protected Admin Routes ---
      if (!isAuthorized(request, env)) {
        return errorResponse('Unauthorized: Invalid or missing ADMIN_TOKEN.', 401, corsHeaders);
      }

      // 4. Auth Check
      if (request.method === 'GET' && path === '/api/auth/check') {
        return jsonResponse({ authenticated: true }, 200, corsHeaders);
      }

      // 5. Dashboard Stats
      if (request.method === 'GET' && path === '/api/stats') {
        const now = new Date();
        const nowIso = formatUtcIsoSeconds(now);
        const in30DaysIso = formatUtcIsoSeconds(
          new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
        );

        const counts = await env.DB.prepare(
          `SELECT
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND exp >= ? THEN 1 ELSE 0 END), 0) AS active,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND exp >= ? AND exp <= ? THEN 1 ELSE 0 END), 0) AS expiringSoon,
            COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND exp < ? THEN 1 ELSE 0 END), 0) AS expired,
            COALESCE(SUM(CASE WHEN status = 'REVOKED' THEN 1 ELSE 0 END), 0) AS revoked
          FROM licenses`,
        )
          .bind(nowIso, nowIso, in30DaysIso, nowIso)
          .first<{
            total: number;
            active: number;
            expiringSoon: number;
            expired: number;
            revoked: number;
          }>();

        const byPlan = await env.DB.prepare(
          `SELECT plan, COUNT(*) AS count FROM licenses GROUP BY plan`,
        ).all<{ plan: string; count: number }>();

        const byApp = await env.DB.prepare(
          `SELECT app, COUNT(*) AS count FROM licenses GROUP BY app ORDER BY count DESC LIMIT 10`,
        ).all<{ app: string; count: number }>();

        return jsonResponse(
          {
            total: counts?.total ?? 0,
            active: counts?.active ?? 0,
            expiringSoon: counts?.expiringSoon ?? 0,
            expired: counts?.expired ?? 0,
            revoked: counts?.revoked ?? 0,
            byPlan: byPlan.results ?? [],
            byApp: byApp.results ?? [],
          },
          200,
          corsHeaders,
        );
      }

      // 6. List Licenses
      if (request.method === 'GET' && path === '/api/licenses') {
        const q = url.searchParams.get('q')?.trim() ?? '';
        const appFilter = url.searchParams.get('app')?.trim() ?? '';
        const planFilter = url.searchParams.get('plan')?.trim() ?? '';
        const statusFilter = url.searchParams.get('status')?.trim().toUpperCase() ?? '';
        const limit = Math.min(
          Math.max(Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50, 1),
          200,
        );
        const offset = Math.max(
          Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0,
          0,
        );

        const where: string[] = [];
        const bindings: unknown[] = [];

        if (q) {
          where.push(`(lid LIKE ? OR cust LIKE ? OR dev LIKE ? OR app LIKE ? OR email LIKE ?)`);
          const like = `%${q}%`;
          bindings.push(like, like, like, like, like);
        }
        if (appFilter) {
          where.push(`app = ?`);
          bindings.push(appFilter);
        }
        if (planFilter) {
          where.push(`plan = ?`);
          bindings.push(planFilter);
        }
        if (statusFilter === 'ACTIVE' || statusFilter === 'REVOKED') {
          where.push(`status = ?`);
          bindings.push(statusFilter);
        } else if (statusFilter === 'EXPIRED') {
          where.push(`status = 'ACTIVE' AND exp < ?`);
          bindings.push(formatUtcIsoSeconds(new Date()));
        }

        const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
        const rows = await env.DB.prepare(
          `SELECT * FROM licenses ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`,
        )
          .bind(...bindings, limit, offset)
          .all<LicenseRecord>();

        const totalRow = await env.DB.prepare(
          `SELECT COUNT(*) AS total FROM licenses ${whereSql}`,
        )
          .bind(...bindings)
          .first<{ total: number }>();

        return jsonResponse(
          {
            items: (rows.results ?? []).map((r) => ({
              ...r,
              bundle: buildCombinedBundle(r.payload, r.sig),
            })),
            total: totalRow?.total ?? 0,
            limit,
            offset,
          },
          200,
          corsHeaders,
        );
      }

      // 7. Issue New License
      if (request.method === 'POST' && path === '/api/licenses') {
        if (!env.ED25519_PRIVATE_KEY) {
          return errorResponse('ED25519_PRIVATE_KEY secret is not configured.', 500, corsHeaders);
        }

        const body = await parseJsonBody<{
          lid?: string;
          app?: string;
          dev?: string;
          plan?: string;
          cust?: string;
          email?: string;
          notes?: string;
          allowWildcard?: boolean;
        }>(request);

        if (!body) {
          return errorResponse('Invalid JSON request body.', 400, corsHeaders);
        }

        const app = (body.app ?? '').trim().toLowerCase();
        if (!APP_ID_REGEX.test(app)) {
          return errorResponse(
            'Invalid app identifier. Use 2-64 lowercase alphanumeric characters, dots, underscores, or hyphens (e.g. "retail-pos").',
            400,
            corsHeaders,
          );
        }

        const devCheck = normalizeAndValidateDeviceId(
          body.dev ?? '',
          Boolean(body.allowWildcard),
        );
        if (!devCheck.valid) {
          return errorResponse(devCheck.error, 400, corsHeaders);
        }

        const plan = (body.plan ?? '').trim();
        if (!isValidPlan(plan)) {
          return errorResponse(
            `Invalid plan "${plan}". Supported plans: ${SUPPORTED_PLANS.join(', ')}.`,
            400,
            corsHeaders,
          );
        }

        const cust = (body.cust ?? '').trim();
        if (cust.length < 2 || cust.length > 120) {
          return errorResponse(
            'Customer name (cust) must be between 2 and 120 characters.',
            400,
            corsHeaders,
          );
        }

        const now = new Date();
        const iat = formatUtcIsoSeconds(now);
        const exp = formatUtcIsoSeconds(computeExpiryDate(now, plan));

        const customLid = body.lid?.trim().toUpperCase();
        if (customLid && !LICENSE_ID_REGEX.test(customLid)) {
          return errorResponse(
            'Invalid License ID format. Expected LIC-YYYY-NNNN (e.g. LIC-2026-0001).',
            400,
            corsHeaders,
          );
        }

        const email = body.email?.trim() || null;
        const notes = body.notes?.trim() || null;

        let lid = '';
        let payload = '';
        let sig = '';
        const maxAttempts = customLid ? 1 : 3;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          lid = customLid || (await generateNextLicenseId(env.DB, now.getUTCFullYear()));
          const payloadObj: LicensePayloadObject = {
            lid,
            app,
            dev: devCheck.dev,
            plan,
            exp,
            cust,
            iat,
          };
          payload = serializeLicensePayload(payloadObj);
          sig = await signPayload(payload, env.ED25519_PRIVATE_KEY);

          try {
            await env.DB.prepare(
              `INSERT INTO licenses (
                lid, app, dev, plan, cust, email, notes, iat, exp, status, payload, sig, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`,
            )
              .bind(
                lid,
                app,
                devCheck.dev,
                plan,
                cust,
                email,
                notes,
                iat,
                exp,
                payload,
                sig,
                iat,
                iat,
              )
              .run();
            break;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('UNIQUE')) {
              if (attempt + 1 < maxAttempts) {
                continue;
              }
              return errorResponse(`License ID "${lid}" already exists.`, 409, corsHeaders);
            }
            throw err;
          }
        }

        const bundle = buildCombinedBundle(payload, sig);

        await recordEvent(
          env.DB,
          lid,
          'ISSUED',
          { app, dev: devCheck.dev, plan, cust, exp },
          iat,
        );

        const created = await env.DB.prepare(
          `SELECT * FROM licenses WHERE lid = ? LIMIT 1`,
        )
          .bind(lid)
          .first<LicenseRecord>();

        return jsonResponse(
          {
            license: created,
            payload,
            sig,
            bundle,
          },
          201,
          corsHeaders,
        );
      }

      // Match /api/licenses/:lid and /api/licenses/:lid/:action
      const licenseMatch = /^\/api\/licenses\/([^/]+)(?:\/(renew|revoke|reactivate))?$/.exec(
        path,
      );

      if (licenseMatch) {
        const lid = decodeURIComponent(licenseMatch[1]!).toUpperCase();
        const action = licenseMatch[2];

        const existing = await env.DB.prepare(
          `SELECT * FROM licenses WHERE lid = ? LIMIT 1`,
        )
          .bind(lid)
          .first<LicenseRecord>();

        if (!existing) {
          return errorResponse(`License "${lid}" not found.`, 404, corsHeaders);
        }

        // 8. Get Single License + Audit Events
        if (request.method === 'GET' && !action) {
          const events = await env.DB.prepare(
            `SELECT * FROM license_events WHERE lid = ? ORDER BY id DESC LIMIT 50`,
          )
            .bind(lid)
            .all<LicenseEventRecord>();

          return jsonResponse(
            {
              license: existing,
              payload: existing.payload,
              sig: existing.sig,
              bundle: buildCombinedBundle(existing.payload, existing.sig),
              events: events.results ?? [],
            },
            200,
            corsHeaders,
          );
        }

        // 9. Renew License
        if (request.method === 'POST' && action === 'renew') {
          if (!env.ED25519_PRIVATE_KEY) {
            return errorResponse('ED25519_PRIVATE_KEY secret is not configured.', 500, corsHeaders);
          }

          const body = await parseJsonBody<{
            plan?: string;
            dev?: string;
            cust?: string;
            allowWildcard?: boolean;
            extendFromCurrent?: boolean;
          }>(request);

          if (!body) {
            return errorResponse('Invalid JSON request body.', 400, corsHeaders);
          }

          const plan = (body.plan ?? existing.plan).trim();
          if (!isValidPlan(plan)) {
            return errorResponse(
              `Invalid plan "${plan}". Supported plans: ${SUPPORTED_PLANS.join(', ')}.`,
              400,
              corsHeaders,
            );
          }

          let dev = existing.dev;
          if (body.dev !== undefined) {
            const devCheck = normalizeAndValidateDeviceId(
              body.dev,
              Boolean(body.allowWildcard),
            );
            if (!devCheck.valid) {
              return errorResponse(devCheck.error, 400, corsHeaders);
            }
            dev = devCheck.dev;
          }

          const cust = body.cust !== undefined ? body.cust.trim() : existing.cust;
          if (cust.length < 2 || cust.length > 120) {
            return errorResponse(
              'Customer name (cust) must be between 2 and 120 characters.',
              400,
              corsHeaders,
            );
          }

          const now = new Date();
          const iat = formatUtcIsoSeconds(now);
          const extendFromCurrent = body.extendFromCurrent !== false;
          const existingExpDate = new Date(existing.exp);
          const baseDate =
            extendFromCurrent && existingExpDate.getTime() > now.getTime()
              ? existingExpDate
              : now;
          const exp = formatUtcIsoSeconds(computeExpiryDate(baseDate, plan));

          const payloadObj: LicensePayloadObject = {
            lid: existing.lid,
            app: existing.app,
            dev,
            plan,
            exp,
            cust,
            iat,
          };
          const payload = serializeLicensePayload(payloadObj);
          const sig = await signPayload(payload, env.ED25519_PRIVATE_KEY);
          const bundle = buildCombinedBundle(payload, sig);

          await env.DB.prepare(
            `UPDATE licenses
             SET dev = ?, plan = ?, cust = ?, iat = ?, exp = ?, status = 'ACTIVE',
                 payload = ?, sig = ?, revoked_at = NULL, revoke_reason = NULL, updated_at = ?
             WHERE lid = ?`,
          )
            .bind(dev, plan, cust, iat, exp, payload, sig, iat, lid)
            .run();

          await recordEvent(
            env.DB,
            lid,
            'RENEWED',
            {
              plan,
              daysAdded: PLAN_DAYS[plan],
              dev,
              previousExp: existing.exp,
              newExp: exp,
            },
            iat,
          );

          const updated = await env.DB.prepare(
            `SELECT * FROM licenses WHERE lid = ? LIMIT 1`,
          )
            .bind(lid)
            .first<LicenseRecord>();

          return jsonResponse(
            {
              license: updated,
              payload,
              sig,
              bundle,
            },
            200,
            corsHeaders,
          );
        }

        // 10. Revoke License
        if (request.method === 'POST' && action === 'revoke') {
          const body = await parseJsonBody<{ reason?: string }>(request);
          const reason = body?.reason?.trim() || 'Revoked by administrator';
          const nowIso = formatUtcIsoSeconds(new Date());

          await env.DB.prepare(
            `UPDATE licenses SET status = 'REVOKED', revoked_at = ?, revoke_reason = ?, updated_at = ? WHERE lid = ?`,
          )
            .bind(nowIso, reason, nowIso, lid)
            .run();

          await recordEvent(env.DB, lid, 'REVOKED', { reason }, nowIso);

          const updated = await env.DB.prepare(
            `SELECT * FROM licenses WHERE lid = ? LIMIT 1`,
          )
            .bind(lid)
            .first<LicenseRecord>();

          return jsonResponse({ license: updated }, 200, corsHeaders);
        }

        // 11. Reactivate License
        if (request.method === 'POST' && action === 'reactivate') {
          const nowIso = formatUtcIsoSeconds(new Date());

          await env.DB.prepare(
            `UPDATE licenses SET status = 'ACTIVE', revoked_at = NULL, revoke_reason = NULL, updated_at = ? WHERE lid = ?`,
          )
            .bind(nowIso, lid)
            .run();

          await recordEvent(env.DB, lid, 'REACTIVATED', {}, nowIso);

          const updated = await env.DB.prepare(
            `SELECT * FROM licenses WHERE lid = ? LIMIT 1`,
          )
            .bind(lid)
            .first<LicenseRecord>();

          return jsonResponse({ license: updated }, 200, corsHeaders);
        }

        // 12. Delete Revoked License (cleanup)
        if (request.method === 'DELETE' && !action) {
          if (existing.status !== 'REVOKED') {
            return errorResponse(
              'Only REVOKED licenses can be deleted. Revoke the license first.',
              400,
              corsHeaders,
            );
          }

          await env.DB.batch([
            env.DB.prepare(`DELETE FROM license_events WHERE lid = ?`).bind(lid),
            env.DB.prepare(`DELETE FROM licenses WHERE lid = ?`).bind(lid),
          ]);

          return jsonResponse({ deleted: true, lid }, 200, corsHeaders);
        }
      }

      return errorResponse('Not Found', 404, corsHeaders);
    } catch (err) {
      console.error('Unhandled worker error:', err);
      return errorResponse('Internal Server Error', 500, corsHeaders);
    }
  },
};
