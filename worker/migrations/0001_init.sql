-- DVX-CLM Initial D1 Schema

CREATE TABLE IF NOT EXISTS licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lid TEXT NOT NULL UNIQUE,
  app TEXT NOT NULL,
  dev TEXT NOT NULL,
  plan TEXT NOT NULL,
  cust TEXT NOT NULL,
  email TEXT,
  notes TEXT,
  iat TEXT NOT NULL,
  exp TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  payload TEXT NOT NULL,
  sig TEXT NOT NULL,
  revoked_at TEXT,
  revoke_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_lid ON licenses(lid);
CREATE INDEX IF NOT EXISTS idx_licenses_app ON licenses(app);
CREATE INDEX IF NOT EXISTS idx_licenses_dev ON licenses(dev);
CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status);
CREATE INDEX IF NOT EXISTS idx_licenses_exp ON licenses(exp);

CREATE TABLE IF NOT EXISTS license_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lid TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('ISSUED', 'RENEWED', 'REVOKED', 'REACTIVATED')),
  details TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_license_events_lid ON license_events(lid);
