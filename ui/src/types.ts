export type LicensePlan =
  | 'TRIAL_14D'
  | 'SHORT_30D'
  | 'ANNUAL_1Y'
  | 'BIENNIAL_2Y'
  | 'LONG_3Y';

export const PLAN_META: Record<
  LicensePlan,
  { label: string; days: number; badge: string; priceInr: string; note: string }
> = {
  TRIAL_14D: {
    label: '14 Days Trial',
    days: 14,
    badge: '14D',
    priceInr: '₹2,500',
    note: 'Onboarding & live shop trial',
  },
  SHORT_30D: {
    label: '30 Days',
    days: 30,
    badge: '30D',
    priceInr: '₹5,000',
    note: 'Monthly single-terminal access',
  },
  ANNUAL_1Y: {
    label: '1 Year',
    days: 365,
    badge: '1Y',
    priceInr: '₹10,000',
    note: 'Best value standard annual plan',
  },
  BIENNIAL_2Y: {
    label: '2 Years',
    days: 730,
    badge: '2Y',
    priceInr: '₹20,000',
    note: 'Extended 24-month license',
  },
  LONG_3Y: {
    label: '3 Years',
    days: 1095,
    badge: '3Y',
    priceInr: '₹30,000',
    note: 'Long-term 36-month enterprise',
  },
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
