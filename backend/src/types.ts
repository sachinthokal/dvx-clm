export type LicensePlan =
  | 'TRIAL_14D'
  | 'SHORT_30D'
  | 'ANNUAL_1Y'
  | 'BIENNIAL_2Y'
  | 'LONG_3Y';

export type LicenseStatus = 'ACTIVE' | 'REVOKED';

export type LicenseEventType = 'ISSUED' | 'RENEWED' | 'REVOKED' | 'REACTIVATED';

export interface LicensePayloadObject {
  lid: string;
  app: string;
  dev: string;
  plan: LicensePlan;
  exp: string;
  cust: string;
  iat: string;
}

export interface LicenseBundle {
  payload: string;
  sig: string;
}

export interface LicenseRecord {
  id: number;
  lid: string;
  app: string;
  dev: string;
  plan: LicensePlan;
  cust: string;
  email: string | null;
  notes: string | null;
  iat: string;
  exp: string;
  status: LicenseStatus;
  payload: string;
  sig: string;
  revoked_at: string | null;
  revoke_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface LicenseEventRecord {
  id: number;
  lid: string;
  event_type: LicenseEventType;
  details: string | null;
  created_at: string;
}

export interface Env {
  DB: D1Database;
  ED25519_PRIVATE_KEY: string;
  ADMIN_TOKEN: string;
  GITHUB_PAT: string;
  UPDATE_TOKEN_SECRET?: string;
  ALLOWED_ORIGIN?: string;
}
