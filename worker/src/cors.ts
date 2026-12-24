/**
 * Configurable CORS helper for DVX-CLM Worker.
 * Supports comma-separated origins in ALLOWED_ORIGIN (e.g. GitHub Pages + http://localhost:5173).
 */
export function parseAllowedOrigins(allowedOriginEnv?: string): string[] {
  const raw = allowedOriginEnv?.trim() || 'http://localhost:5173';
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function getCorsHeaders(
  request: Request,
  allowedOriginEnv?: string,
): Record<string, string> {
  const origin = request.headers.get('Origin')?.replace(/\/+$/, '');
  const allowed = parseAllowedOrigins(allowedOriginEnv);

  const allowOrigin =
    origin && (allowed.includes('*') || allowed.includes(origin))
      ? origin
      : allowed[0] ?? 'http://localhost:5173';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
