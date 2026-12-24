export type LicensePlan =
  | 'TRIAL_14D'
  | 'SHORT_30D'
  | 'ANNUAL_1Y'
  | 'BIENNIAL_2Y'
  | 'LONG_3Y';

export const PLAN_META: Record<
  LicensePlan,
  { label: string; days: number; badge: string }
> = {
  TRIAL_14D: { label: 'Trial (14 Days)', days: 14, badge: '14D' },
  SHORT_30D: { label: 'Short (30 Days)', days: 30, badge: '30D' },
  ANNUAL_1Y: { label: 'Annual (1 Year)', days: 365, badge: '1Y' },
  BIENNIAL_2Y: { label: 'Biennial (2 Years)', days: 730, badge: '2Y' },
  LONG_3Y: { label: 'Long (3 Years)', days: 1095, badge: '3Y' },
};

export const PLANS = Object.keys(PLAN_META) as LicensePlan[];

export const DEVICE_ID_REGEX = /^DVXCLM-[A-Z0-9]{3}-[A-Z0-9]{4}$/;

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
  status: 'ACTIVE' | 'REVOKED';
  payload: string;
  sig: string;
  bundle?: LicenseBundle;
  revoked_at: string | null;
  revoke_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface LicenseEventRecord {
  id: number;
  lid: string;
  event_type: 'ISSUED' | 'RENEWED' | 'REVOKED' | 'REACTIVATED';
  details: string | null;
  created_at: string;
}

export interface DashboardStats {
  total: number;
  active: number;
  expiringSoon: number;
  expired: number;
  revoked: number;
  byPlan: Array<{ plan: string; count: number }>;
  byApp: Array<{ app: string; count: number }>;
}

export interface VerifyResponse {
  valid: boolean;
  signatureValid: boolean;
  isExpired: boolean;
  isRevoked: boolean;
  dbStatus: string;
  decoded: {
    lid: string;
    app: string;
    dev: string;
    plan: LicensePlan;
    exp: string;
    cust: string;
    iat: string;
  } | null;
}
