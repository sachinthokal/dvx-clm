import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiClient,
  clearToken,
  getDefaultApiUrl,
  getStoredToken,
  saveApiUrl,
  saveToken,
} from './api';
import {
  DEVICE_ID_REGEX,
  PLAN_META,
  PLANS,
  type DashboardStats,
  type LicenseEventRecord,
  type LicensePlan,
  type LicenseRecord,
  type VerifyResponse,
} from './types';

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
    setTimeout(() => setStatus('idle'), 1600);
  };
  return (
    <button type="button" className="btn btn-sm" onClick={handleCopy}>
      {status === 'copied' ? 'Copied!' : status === 'failed' ? 'Copy failed' : label}
    </button>
  );
}

function getEffectiveStatus(lic: LicenseRecord): 'ACTIVE' | 'EXPIRED' | 'REVOKED' {
  if (lic.status === 'REVOKED') return 'REVOKED';
  if (Date.parse(lic.exp) < Date.now()) return 'EXPIRED';
  return 'ACTIVE';
}

function downloadBundleFile(license: LicenseRecord) {
  const bundleJson = JSON.stringify({
    payload: license.payload,
    sig: license.sig,
  });
  const blob = new Blob([bundleJson], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${license.lid}.lic.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function buildClientReply(license: LicenseRecord) {
  const bundleJson = JSON.stringify({
    payload: license.payload,
    sig: license.sig,
  });
  const planLabel = PLAN_META[license.plan]?.label ?? license.plan;
  const expDateReadable = new Date(license.exp).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
  const isRevoked = license.status === 'REVOKED';
  const emailSubject = isRevoked
    ? `[Notice] DVX-CLM License Revoked — ${license.lid} (${license.cust})`
    : `✅ Software License Activated — ${license.lid} (${license.cust})`;

  const clientReplyText = [
    `Hello ${license.cust},`,
    '',
    isRevoked
      ? '⚠️ This is a notification that your DevOpsVaultX (DVX-CLM) software license has been REVOKED.'
      : '🎉 Great news! Your DevOpsVaultX (DVX-CLM) software license has been issued and is ready for activation.',
    '',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '📋 LICENSE SUMMARY',
    '━━━━━━━━━━━━━━━━━━━━━━',
    `• License ID : ${license.lid}`,
    `• Application: ${license.app}`,
    `• Device ID  : ${license.dev}`,
    `• Plan       : ${planLabel} (${license.plan})`,
    `• Valid Until: ${expDateReadable} (${license.exp})`,
    `• Status     : ${license.status}`,
    '',
    ...(isRevoked
      ? []
      : [
          '━━━━━━━━━━━━━━━━━━━━━━',
          '🚀 HOW TO ACTIVATE (3 EASY WAYS)',
          '━━━━━━━━━━━━━━━━━━━━━━',
          '1. Open your application and go to Activate / Renew License.',
          `2. Choose any one of the 3 options below:`,
          `   • Option 1 (File Upload): Upload the attached ${license.lid}.lic.json file (auto-activates immediately).`,
          '   • Option 2 (1-Paste Bundle): Paste the Combined Bundle JSON below and click "Activate Bundle".',
          '   • Option 3 (Manual): Paste License Payload & Signature separately and click "Activate License".',
          '',
          `▶ OPTION 1: License File (${license.lid}.lic.json)`,
          '(Attached with this email — or download/save the Combined Bundle below as a .lic.json file)',
          '',
          '▶ OPTION 2: Combined Bundle JSON',
          bundleJson,
          '',
          '▶ OPTION 3: Separate Payload & Signature',
          `License Payload:\n${license.payload}`,
          '',
          `Signature (Base64):\n${license.sig}`,
          '',
        ]),
    '━━━━━━━━━━━━━━━━━━━━━━',
    'Need help? Just reply to this message and we will assist you right away.',
    '',
    'Best regards,',
    'DevOpsVaultX Licensing Team',
    'https://devopsvaultx.com',
  ].join('\n');

  return {
    bundleJson,
    clientReplyText,
    mailtoHref: `mailto:${encodeURIComponent(license.email ?? '')}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(clientReplyText)}`,
    gmailHref: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(license.email ?? '')}&su=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(clientReplyText)}`,
    whatsappHref: `https://wa.me/?text=${encodeURIComponent(clientReplyText)}`,
  };
}

export default function App() {
  const [apiUrl, setApiUrl] = useState(getDefaultApiUrl);
  const [token, setToken] = useState<string | null>(getStoredToken);
  const [remember, setRemember] = useState(false);
  const [loginTokenInput, setLoginTokenInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  const client = useMemo(
    () => (token ? new ApiClient(apiUrl, token) : null),
    [apiUrl, token],
  );

  // Dashboard state
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Filters & Pagination
  const PAGE_SIZE = 50;
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [offset, setOffset] = useState(0);

  // Modals
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [issueInitialPlan, setIssueInitialPlan] =
    useState<LicensePlan>('ANNUAL_1Y');
  const [showPlansModal, setShowPlansModal] = useState(false);
  const [detailData, setDetailData] = useState<{
    license: LicenseRecord;
    events: LicenseEventRecord[];
  } | null>(null);
  const [renewTarget, setRenewTarget] = useState<LicenseRecord | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<LicenseRecord | null>(null);
  const [reactivateTarget, setReactivateTarget] =
    useState<LicenseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LicenseRecord | null>(null);
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [publicKeyInfo, setPublicKeyInfo] = useState<{
    spkiBase64: string;
    pem: string;
  } | null>(null);

  const handleLogout = useCallback(() => {
    clearToken();
    setToken(null);
    setStats(null);
    setLicenses([]);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadStats = useCallback(async () => {
    if (!client) return;
    try {
      const statsRes = await client.getStats();
      setStats(statsRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load stats';
      if (msg.includes('401') || msg.toLowerCase().includes('unauthorized')) {
        handleLogout();
        setLoginError('Session expired or invalid ADMIN_TOKEN.');
      } else {
        setBannerError(msg);
      }
    }
  }, [client, handleLogout]);

  const loadLicenses = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setBannerError(null);
    try {
      const listRes = await client.listLicenses({
        q: debouncedSearch || undefined,
        status: statusFilter || undefined,
        plan: planFilter || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setLicenses(listRes.items);
      setTotal(listRes.total);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load data';
      if (msg.includes('401') || msg.toLowerCase().includes('unauthorized')) {
        handleLogout();
        setLoginError('Session expired or invalid ADMIN_TOKEN.');
      } else {
        setBannerError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [client, debouncedSearch, statusFilter, planFilter, offset, handleLogout]);

  const loadDashboard = useCallback(async () => {
    await Promise.all([loadStats(), loadLicenses()]);
  }, [loadStats, loadLicenses]);

  useEffect(() => {
    if (client) {
      void loadStats();
    }
  }, [client, loadStats]);

  useEffect(() => {
    if (client) {
      void loadLicenses();
    }
  }, [client, loadLicenses]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      const cleanUrl = saveApiUrl(apiUrl);
      const cleanToken = loginTokenInput.trim();
      if (!cleanToken) {
        throw new Error('Please enter your ADMIN_TOKEN.');
      }
      const testClient = new ApiClient(cleanUrl, cleanToken);
      await testClient.checkAuth();
      saveToken(cleanToken, remember);
      setApiUrl(cleanUrl);
      setToken(cleanToken);
      setLoginTokenInput('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoginLoading(false);
    }
  };

  const openDetail = async (lid: string) => {
    if (!client) return;
    try {
      const res = await client.getLicense(lid);
      setDetailData({ license: res.license, events: res.events });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load license');
    }
  };

  const openPublicKey = async () => {
    try {
      const c = client ?? new ApiClient(apiUrl, '');
      const res = await c.getPublicKey();
      setPublicKeyInfo({ spkiBase64: res.spkiBase64, pem: res.pem });
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to fetch public key',
      );
    }
  };

  if (!token) {
    return (
      <div className="login-wrap">
        <form className="login-card" onSubmit={handleLoginSubmit}>
          <div className="brand" style={{ marginBottom: 20 }}>
            <div className="brand-badge">DVX</div>
            <div>
              <h1>DVX-CLM Admin Portal</h1>
              <p>DevOpsVaultX Central License Manager</p>
            </div>
          </div>

          {loginError && <div className="alert alert-error">{loginError}</div>}

          <div className="field">
            <label htmlFor="api-url">Worker API Base URL</label>
            <input
              id="api-url"
              className="input mono"
              type="url"
              required
              placeholder="https://dvx-clm-worker.<subdomain>.workers.dev"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="admin-token">Admin Bearer Token</label>
            <input
              id="admin-token"
              className="input mono"
              type="password"
              required
              placeholder="Enter ADMIN_TOKEN"
              value={loginTokenInput}
              onChange={(e) => setLoginTokenInput(e.target.value)}
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Remember token in localStorage (otherwise sessionStorage)
          </label>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={loginLoading}
          >
            {loginLoading ? 'Verifying...' : 'Sign In'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="container">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">DVX</div>
          <div>
            <h1>DVX-CLM Admin Portal</h1>
            <p className="mono">{apiUrl}</p>
          </div>
        </div>

        <div className="actions-row">
          <button
            type="button"
            className="btn"
            onClick={() => setShowPlansModal(true)}
          >
            Plans
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setShowVerifyModal(true)}
          >
            Verify License
          </button>
          <button type="button" className="btn" onClick={openPublicKey}>
            Public Key
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setIssueInitialPlan('ANNUAL_1Y');
              setShowIssueModal(true);
            }}
          >
            + Issue License
          </button>
          <button type="button" className="btn" onClick={handleLogout}>
            Sign Out
          </button>
        </div>
      </header>

      {bannerError && <div className="alert alert-error">{bannerError}</div>}

      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Licenses</div>
          <div className="kpi-value">{stats?.total ?? '—'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Active</div>
          <div className="kpi-value" style={{ color: '#6ee7b7' }}>
            {stats?.active ?? '—'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Expiring ≤ 30d</div>
          <div className="kpi-value" style={{ color: '#fcd34d' }}>
            {stats?.expiringSoon ?? '—'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Expired</div>
          <div className="kpi-value" style={{ color: '#fbbf24' }}>
            {stats?.expired ?? '—'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Revoked</div>
          <div className="kpi-value" style={{ color: '#fca5a5' }}>
            {stats?.revoked ?? '—'}
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="toolbar">
          <input
            className="input search-input"
            placeholder="Search by License ID, Customer, Device ID, App..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="select"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="EXPIRED">Expired</option>
            <option value="REVOKED">Revoked</option>
          </select>
          <select
            className="select"
            value={planFilter}
            onChange={(e) => {
              setPlanFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All Plans</option>
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {p} ({PLAN_META[p].days}d)
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn"
            onClick={() => void loadDashboard()}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>License ID</th>
                <th>Customer</th>
                <th>App</th>
                <th>Device ID</th>
                <th>Plan</th>
                <th>Expires (UTC)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {licenses.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 32 }}>
                    <span className="muted">
                      {loading ? 'Loading licenses...' : 'No licenses found.'}
                    </span>
                  </td>
                </tr>
              ) : (
                licenses.map((lic) => {
                  const eff = getEffectiveStatus(lic);
                  return (
                    <tr key={lic.lid}>
                      <td className="mono">{lic.lid}</td>
                      <td>
                        <div>{lic.cust}</div>
                        {lic.email && <div className="muted">{lic.email}</div>}
                      </td>
                      <td className="mono">{lic.app}</td>
                      <td className="mono">{lic.dev}</td>
                      <td>
                        <span className="badge badge-plan">{lic.plan}</span>
                      </td>
                      <td className="mono">{lic.exp}</td>
                      <td>
                        <span
                          className={`badge ${
                            eff === 'ACTIVE'
                              ? 'badge-active'
                              : eff === 'EXPIRED'
                                ? 'badge-expired'
                                : 'badge-revoked'
                          }`}
                        >
                          {eff}
                        </span>
                      </td>
                      <td>
                        {(() => {
                          const reply = buildClientReply(lic);
                          return (
                            <div className="table-actions">
                              <button
                                type="button"
                                className="btn btn-xs"
                                onClick={() => void openDetail(lic.lid)}
                              >
                                Bundle
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs"
                                onClick={() => setRenewTarget(lic)}
                              >
                                Renew
                              </button>
                              <a
                                className="btn btn-primary btn-xs"
                                href={reply.gmailHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Downloads .lic.json & opens Gmail compose"
                                onClick={() => downloadBundleFile(lic)}
                              >
                                Gmail
                              </a>
                              <a
                                className="btn btn-xs btn-whatsapp"
                                href={reply.whatsappHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Downloads .lic.json & opens WhatsApp"
                                onClick={() => downloadBundleFile(lic)}
                              >
                                WhatsApp
                              </a>
                              {lic.status === 'ACTIVE' ? (
                                <button
                                  type="button"
                                  className="btn btn-xs btn-danger"
                                  onClick={() => setRevokeTarget(lic)}
                                >
                                  Revoke
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-xs"
                                    onClick={() => setReactivateTarget(lic)}
                                  >
                                    Reactivate
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-xs btn-danger"
                                    onClick={() => setDeleteTarget(lic)}
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div
          style={{
            padding: '10px 16px',
            borderTop: '1px solid var(--border)',
            fontSize: '0.8rem',
            color: 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>
            Showing {licenses.length === 0 ? 0 : offset + 1}–{offset + licenses.length} of {total} licenses
          </span>
          {total > PAGE_SIZE && (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn-xs"
                disabled={offset === 0 || loading}
                onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={offset + PAGE_SIZE >= total || loading}
                onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          )}
        </div>
      </section>

      {showIssueModal && client && (
        <IssueLicenseModal
          client={client}
          initialPlan={issueInitialPlan}
          onClose={() => setShowIssueModal(false)}
          onIssued={(created) => {
            setShowIssueModal(false);
            void loadDashboard();
            void openDetail(created.lid);
          }}
        />
      )}

      {showPlansModal && (
        <PlansModal
          onClose={() => setShowPlansModal(false)}
          onSelectPlan={(selectedPlan) => {
            setShowPlansModal(false);
            setIssueInitialPlan(selectedPlan);
            setShowIssueModal(true);
          }}
        />
      )}

      {renewTarget && client && (
        <RenewLicenseModal
          client={client}
          license={renewTarget}
          onClose={() => setRenewTarget(null)}
          onRenewed={(updated) => {
            setRenewTarget(null);
            void loadDashboard();
            void openDetail(updated.lid);
          }}
        />
      )}

      {revokeTarget && client && (
        <RevokeLicenseModal
          client={client}
          license={revokeTarget}
          onClose={() => setRevokeTarget(null)}
          onRevoked={() => {
            setRevokeTarget(null);
            void loadDashboard();
          }}
        />
      )}

      {reactivateTarget && client && (
        <ConfirmActionModal
          title={`Reactivate ${reactivateTarget.lid}?`}
          message={`This will restore ACTIVE status for ${reactivateTarget.cust} (${reactivateTarget.dev}).`}
          confirmLabel="Reactivate License"
          confirmVariant="primary"
          onClose={() => setReactivateTarget(null)}
          onConfirm={async () => {
            await client.reactivateLicense(reactivateTarget.lid);
            setReactivateTarget(null);
            await loadDashboard();
          }}
        />
      )}

      {deleteTarget && client && (
        <ConfirmActionModal
          title={`Delete ${deleteTarget.lid}?`}
          message={`Permanently delete revoked license for ${deleteTarget.cust} and its audit history from D1? This cannot be undone.`}
          confirmLabel="Delete Permanently"
          confirmVariant="danger"
          onClose={() => setDeleteTarget(null)}
          onConfirm={async () => {
            await client.deleteLicense(deleteTarget.lid);
            setDeleteTarget(null);
            await loadDashboard();
          }}
        />
      )}

      {detailData && (
        <LicenseDetailModal
          license={detailData.license}
          events={detailData.events}
          onClose={() => setDetailData(null)}
        />
      )}

      {showVerifyModal && (
        <VerifyLicenseModal
          client={client ?? new ApiClient(apiUrl, '')}
          onClose={() => setShowVerifyModal(false)}
        />
      )}

      {publicKeyInfo && (
        <div className="modal-backdrop" onClick={() => setPublicKeyInfo(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Ed25519 Verification Public Key</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPublicKeyInfo(null)}
              >
                Close
              </button>
            </div>
            <p className="muted" style={{ marginTop: 0 }}>
              Embed this public key in your client applications to verify DVX-CLM
              licenses offline.
            </p>
            <div className="field">
              <div className="code-header">
                <span>SPKI Base64</span>
                <CopyButton text={publicKeyInfo.spkiBase64} />
              </div>
              <div className="code-box">{publicKeyInfo.spkiBase64}</div>
            </div>
            <div className="field">
              <div className="code-header">
                <span>PEM Format</span>
                <CopyButton text={publicKeyInfo.pem} />
              </div>
              <div className="code-box">{publicKeyInfo.pem}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function IssueLicenseModal({
  client,
  initialPlan = 'ANNUAL_1Y',
  onClose,
  onIssued,
}: {
  client: ApiClient;
  initialPlan?: LicensePlan;
  onClose: () => void;
  onIssued: (lic: LicenseRecord) => void;
}) {
  const [app, setApp] = useState('retail-pos');
  const [dev, setDev] = useState('');
  const [allowWildcard, setAllowWildcard] = useState(false);
  const [plan, setPlan] = useState<LicensePlan>(initialPlan);
  const [cust, setCust] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [customLid, setCustomLid] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const normalizedDev = dev.trim().toUpperCase();
  const isDevValid =
    (normalizedDev === '*' && allowWildcard) ||
    DEVICE_ID_REGEX.test(normalizedDev);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isDevValid) {
      setError(
        allowWildcard
          ? 'Device ID must match DVXCLM-XXX-XXXX or *.'
          : 'Device ID must match DVXCLM-XXX-XXXX (e.g. DVXCLM-A1B-2C3D).',
      );
      return;
    }
    setSubmitting(true);
    try {
      const res = await client.issueLicense({
        lid: customLid.trim() || undefined,
        app: app.trim().toLowerCase(),
        dev: normalizedDev,
        plan,
        cust: cust.trim(),
        email: email.trim() || undefined,
        notes: notes.trim() || undefined,
        allowWildcard,
      });
      onIssued(res.license);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue license');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Issue New License</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="grid-2">
            <div className="field">
              <label>App Identifier *</label>
              <input
                className="input mono"
                required
                placeholder="retail-pos"
                value={app}
                onChange={(e) => setApp(e.target.value)}
              />
            </div>

            <div className="field">
              <label>Plan *</label>
              <select
                className="select"
                value={plan}
                onChange={(e) => setPlan(e.target.value as LicensePlan)}
              >
                {PLANS.map((p) => (
                  <option key={p} value={p}>
                    {p} — {PLAN_META[p].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label>Client Device ID (DVXCLM-XXX-XXXX) *</label>
            <input
              className="input mono"
              required
              placeholder="DVXCLM-A1B-2C3D"
              value={dev}
              onChange={(e) => setDev(e.target.value)}
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={allowWildcard}
              onChange={(e) => setAllowWildcard(e.target.checked)}
            />
            Allow wildcard device (`*`) — unchecked by default for hardware binding
          </label>

          <div className="grid-2">
            <div className="field">
              <label>Customer / Organization Name *</label>
              <input
                className="input"
                required
                placeholder="Om Sai Brand Home"
                value={cust}
                onChange={(e) => setCust(e.target.value)}
              />
            </div>

            <div className="field">
              <label>Customer Email (optional)</label>
              <input
                className="input"
                type="email"
                placeholder="owner@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Custom License ID (optional, auto-generated if blank)</label>
              <input
                className="input mono"
                placeholder="LIC-2026-0001"
                value={customLid}
                onChange={(e) => setCustomLid(e.target.value)}
              />
            </div>

            <div className="field">
              <label>Internal Notes (optional)</label>
              <input
                className="input"
                placeholder="Invoice # / POS terminal info"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="actions-row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Signing & Issuing...' : 'Issue & Sign License'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RenewLicenseModal({
  client,
  license,
  onClose,
  onRenewed,
}: {
  client: ApiClient;
  license: LicenseRecord;
  onClose: () => void;
  onRenewed: (lic: LicenseRecord) => void;
}) {
  const [plan, setPlan] = useState<LicensePlan>(license.plan);
  const [dev, setDev] = useState(license.dev);
  const [allowWildcard, setAllowWildcard] = useState(license.dev === '*');
  const [extendFromCurrent, setExtendFromCurrent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await client.renewLicense(license.lid, {
        plan,
        dev: dev.trim().toUpperCase(),
        allowWildcard,
        extendFromCurrent,
      });
      onRenewed(res.license);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to renew license');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Renew {license.lid}</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Renewal Plan</label>
            <select
              className="select"
              value={plan}
              onChange={(e) => setPlan(e.target.value as LicensePlan)}
            >
              {PLANS.map((p) => (
                <option key={p} value={p}>
                  {p} — {PLAN_META[p].label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Device ID</label>
            <input
              className="input mono"
              required
              value={dev}
              onChange={(e) => setDev(e.target.value)}
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={allowWildcard}
              onChange={(e) => setAllowWildcard(e.target.checked)}
            />
            Allow wildcard device (`*`)
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={extendFromCurrent}
              onChange={(e) => setExtendFromCurrent(e.target.checked)}
            />
            Extend from current expiry ({license.exp}) if not yet expired
          </label>

          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Renewing...' : 'Renew & Re-Sign'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function LicenseDetailModal({
  license,
  events,
  onClose,
}: {
  license: LicenseRecord;
  events: LicenseEventRecord[];
  onClose: () => void;
}) {
  const { bundleJson, clientReplyText, mailtoHref, gmailHref, whatsappHref } =
    buildClientReply(license);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <span className="mono">{license.lid}</span> — {license.cust}
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="field">
          <div className="code-header">
            <span>Send License Reply (auto-downloads {license.lid}.lic.json to attach)</span>
            <CopyButton text={clientReplyText} label="Copy Full Reply" />
          </div>
          <div className="actions-row">
            <a
              className="btn btn-primary btn-sm"
              href={gmailHref}
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none' }}
              onClick={() => downloadBundleFile(license)}
            >
              Send via Gmail
            </a>
            <a
              className="btn btn-sm"
              href={mailtoHref}
              style={{ textDecoration: 'none' }}
              onClick={() => downloadBundleFile(license)}
            >
              Open Mail App
            </a>
            <a
              className="btn btn-sm btn-whatsapp"
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none' }}
              onClick={() => downloadBundleFile(license)}
            >
              Send via WhatsApp
            </a>
          </div>
        </div>

        <div className="field">
          <div className="code-header">
            <span>Combined Bundle JSON (1-Paste Format)</span>
            <div className="actions-row">
              <CopyButton text={bundleJson} label="Copy Bundle" />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => downloadBundleFile(license)}
              >
                Download .lic.json
              </button>
            </div>
          </div>
          <div className="code-box">{bundleJson}</div>
        </div>

        <div className="field">
          <div className="code-header">
            <span>Compact Payload (UTF-8 Minified JSON)</span>
            <CopyButton text={license.payload} label="Copy Payload" />
          </div>
          <div className="code-box">{license.payload}</div>
        </div>

        <div className="field">
          <div className="code-header">
            <span>Ed25519 Signature (Base64)</span>
            <CopyButton text={license.sig} label="Copy Sig" />
          </div>
          <div className="code-box">{license.sig}</div>
        </div>

        {events.length > 0 && (
          <div className="field" style={{ marginTop: 18 }}>
            <label>Audit Trail</label>
            <div className="code-box">
              {events
                .map(
                  (ev) =>
                    `[${ev.created_at}] ${ev.event_type}${ev.details ? ` — ${ev.details}` : ''}`,
                )
                .join('\n')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function VerifyLicenseModal({
  client,
  onClose,
}: {
  client: ApiClient;
  onClose: () => void;
}) {
  const [bundleInput, setBundleInput] = useState('');
  const [payloadInput, setPayloadInput] = useState('');
  const [sigInput, setSigInput] = useState('');
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await client.verifyLicense(
        bundleInput.trim()
          ? { bundle: bundleInput.trim() }
          : { payload: payloadInput.trim(), sig: sigInput.trim() },
      );
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Verify License Payload / Bundle</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleVerify}>
          <div className="field">
            <label>Combined Bundle JSON (optional if payload + sig provided)</label>
            <textarea
              className="textarea mono"
              rows={3}
              placeholder='{"payload":"...","sig":"..."}'
              value={bundleInput}
              onChange={(e) => setBundleInput(e.target.value)}
            />
          </div>

          <div className="field">
            <label>OR Separate Payload</label>
            <textarea
              className="textarea mono"
              rows={2}
              placeholder='{"lid":"LIC-2026-0001",...}'
              value={payloadInput}
              onChange={(e) => setPayloadInput(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Separate Ed25519 Signature (Base64)</label>
            <input
              className="input mono"
              placeholder="Base64 signature"
              value={sigInput}
              onChange={(e) => setSigInput(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Verifying...' : 'Verify Signature & Status'}
          </button>
        </form>

        {result && (
          <div style={{ marginTop: 16 }}>
            <div
              className={`alert ${result.valid ? 'alert-success' : 'alert-error'}`}
            >
              <strong>{result.valid ? 'VALID LICENSE' : 'INVALID / INACTIVE'}</strong>{' '}
              — Signature: {result.signatureValid ? 'OK' : 'FAILED'} | Expired:{' '}
              {result.isExpired ? 'YES' : 'NO'} | DB Status: {result.dbStatus}
            </div>
            {result.decoded && (
              <div className="code-box">
                {JSON.stringify(result.decoded, null, 2)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function RevokeLicenseModal({
  client,
  license,
  onClose,
  onRevoked,
}: {
  client: ApiClient;
  license: LicenseRecord;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const [reason, setReason] = useState('Revoked by administrator');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await client.revokeLicense(license.lid, reason.trim());
      onRevoked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke license');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Revoke {license.lid}</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          Revoking license for <strong>{license.cust}</strong> (
          <span className="mono">{license.dev}</span>). Once revoked, you can
          reactivate or permanently delete it.
        </p>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="revoke-reason">Revocation Reason (optional)</label>
            <input
              id="revoke-reason"
              className="input"
              placeholder="Revoked by administrator"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-danger"
              disabled={submitting}
            >
              {submitting ? 'Revoking...' : 'Confirm Revoke'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ConfirmActionModal({
  title,
  message,
  confirmLabel,
  confirmVariant,
  onClose,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  confirmVariant: 'primary' | 'danger';
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          {message}
        </p>

        {error && <div className="alert alert-error">{error}</div>}

        <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${confirmVariant === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            disabled={submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function PlansModal({
  onClose,
  onSelectPlan,
}: {
  onClose: () => void;
  onSelectPlan: (plan: LicensePlan) => void;
}) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>DVX-CLM License Plans & Pricing</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="plans-grid">
          {PLANS.map((p) => {
            const meta = PLAN_META[p];
            const isPopular = p === 'ANNUAL_1Y';
            return (
              <div
                key={p}
                className={`plan-card plan-${p}${isPopular ? ' popular' : ''}`}
              >
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <span className="badge badge-plan">{p}</span>
                    {isPopular && (
                      <span className="badge badge-active">POPULAR</span>
                    )}
                  </div>
                  <h3 style={{ margin: '10px 0 2px', fontSize: '1.05rem' }}>
                    {meta.label}
                  </h3>
                  <div className="plan-price">{meta.priceInr}</div>
                  <p className="muted" style={{ margin: 0 }}>
                    {meta.days} Days • {meta.note}
                  </p>
                </div>

                <button
                  type="button"
                  className={`btn btn-sm ${isPopular ? 'btn-primary' : ''}`}
                  style={{ width: '100%', textTransform: 'uppercase' }}
                  onClick={() => onSelectPlan(p)}
                >
                  Issue This Plan
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
