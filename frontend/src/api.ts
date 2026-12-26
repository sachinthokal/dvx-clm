import type {
  DashboardStats,
  LicenseBundle,
  LicenseEventRecord,
  LicensePlan,
  LicenseRecord,
  VerifyResponse,
} from './types';

const API_URL_KEY = 'dvx_clm_api_url';
const TOKEN_KEY = 'dvx_clm_admin_token';

export function getDefaultApiUrl(): string {
  const saved = localStorage.getItem(API_URL_KEY);
  if (saved) return saved;
  const envUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  if (envUrl && envUrl.trim()) return envUrl.trim().replace(/\/+$/, '');
  return 'http://localhost:8787';
}

export function saveApiUrl(url: string): string {
  const normalized = url.trim().replace(/\/+$/, '');
  localStorage.setItem(API_URL_KEY, normalized);
  return normalized;
}

export function getStoredToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
}

export function saveToken(token: string, remember: boolean): void {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
  if (remember) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.setItem(TOKEN_KEY, token);
  }
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiClient {
  private baseUrl: string;
  private token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    authenticated = true,
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (authenticated && this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (!res.ok) {
      const msg =
        (json as { error?: string } | null)?.error ||
        `HTTP ${res.status}: ${res.statusText}`;
      throw new Error(msg);
    }
    return json as T;
  }

  checkAuth(): Promise<{ authenticated: boolean }> {
    return this.request('/api/auth/check');
  }

  getPublicKey(): Promise<{ algorithm: string; spkiBase64: string; pem: string }> {
    return this.request('/api/public-key', {}, false);
  }

  getStats(): Promise<DashboardStats> {
    return this.request('/api/stats');
  }

  listLicenses(params: {
    q?: string;
    status?: string;
    plan?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: LicenseRecord[]; total: number }> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.status) qs.set('status', params.status);
    if (params.plan) qs.set('plan', params.plan);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/api/licenses${suffix}`);
  }

  getLicense(lid: string): Promise<{
    license: LicenseRecord;
    payload: string;
    sig: string;
    bundle: LicenseBundle;
    events: LicenseEventRecord[];
  }> {
    return this.request(`/api/licenses/${encodeURIComponent(lid)}`);
  }

  issueLicense(body: {
    lid?: string;
    app: string;
    dev: string;
    plan: LicensePlan;
    cust: string;
    email?: string;
    notes?: string;
    allowWildcard?: boolean;
  }): Promise<{
    license: LicenseRecord;
    payload: string;
    sig: string;
    bundle: LicenseBundle;
  }> {
    return this.request('/api/licenses', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  renewLicense(
    lid: string,
    body: {
      plan: LicensePlan;
      dev?: string;
      cust?: string;
      allowWildcard?: boolean;
      extendFromCurrent?: boolean;
    },
  ): Promise<{
    license: LicenseRecord;
    payload: string;
    sig: string;
    bundle: LicenseBundle;
  }> {
    return this.request(`/api/licenses/${encodeURIComponent(lid)}/renew`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  revokeLicense(lid: string, reason: string): Promise<{ license: LicenseRecord }> {
    return this.request(`/api/licenses/${encodeURIComponent(lid)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  reactivateLicense(lid: string): Promise<{ license: LicenseRecord }> {
    return this.request(`/api/licenses/${encodeURIComponent(lid)}/reactivate`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  deleteLicense(lid: string): Promise<{ deleted: boolean; lid: string }> {
    return this.request(`/api/licenses/${encodeURIComponent(lid)}`, {
      method: 'DELETE',
    });
  }

  verifyLicense(body: {
    payload?: string;
    sig?: string;
    bundle?: string;
  }): Promise<VerifyResponse> {
    return this.request(
      '/api/licenses/verify',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      false,
    );
  }
}
