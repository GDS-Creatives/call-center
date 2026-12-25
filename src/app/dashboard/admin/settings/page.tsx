"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { showToast } from "@/lib/use-toast";
import IdentityVerificationSettingsCard from "./identity-verification-settings-card";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { FilterButton } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Tabs, TabTrigger } from "@/components/ui/tabs";

const SETTINGS_TABS = ["providers", "billing", "compliance", "platform"] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

const SETTINGS_TAB_LABELS: Record<SettingsTab, string> = {
  providers: "Providers",
  billing: "Billing",
  compliance: "Compliance",
  platform: "Platform",
};

interface StripeStatus {
  configured: boolean;
  source: "db" | "env" | null;
  webhook_configured: boolean;
  mode: "test" | "live" | null;
  test_configured: boolean;
  live_configured: boolean;
  active_key_mode: "test" | "live" | null;
}

function KeyInput({ label, value, onChange, placeholder, configuredNote }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  configuredNote: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label className="settings-label">{label} {configuredNote ? <span className="text-muted">({configuredNote})</span> : null}</label>
      <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
        <input className="input u-flex-1 u-min-height-42px" type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
        <button type="button" className="btn btn-sm" onClick={() => setShow((v) => !v)} aria-label={show ? `Hide ${label}` : `Show ${label}`} title={show ? "Hide" : "Show"}>{show ? "🙈" : "👁"}</button>
      </div>
    </div>
  );
}

function StripeIntegrationCard() {
  const [status, setStatus] = useState<StripeStatus | null>(null);
  const [mode, setMode] = useState<"test" | "live">("test");
  const [testSecret, setTestSecret] = useState("");
  const [testWebhook, setTestWebhook] = useState("");
  const [liveSecret, setLiveSecret] = useState("");
  const [liveWebhook, setLiveWebhook] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  // Null = never verified this session. The badge is green ONLY after a live
  // API ping succeeds — key presence alone is not proof of connectivity.
  const [verified, setVerified] = useState<boolean | null>(null);

  const refresh = () => {
    fetch("/api/v1/settings/stripe").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setStatus(body.data ?? null);
        if (body.data?.mode === "test" || body.data?.mode === "live") setMode(body.data.mode);
      }
    }).catch(() => {});
  };

  useEffect(refresh, []);

  async function save() {
    const payload: Record<string, string> = { mode };
    if (testSecret.trim()) payload.test_secret_key = testSecret.trim();
    if (testWebhook.trim()) payload.test_webhook_secret = testWebhook.trim();
    if (liveSecret.trim()) payload.live_secret_key = liveSecret.trim();
    if (liveWebhook.trim()) payload.live_webhook_secret = liveWebhook.trim();
    for (const [k, v] of Object.entries(payload)) {
      if (k === "mode") continue;
      if (k.endsWith("secret_key") && !v.startsWith("sk_")) {
        showToast("Secret keys should start with sk_…", "warning");
        return;
      }
      if (k.endsWith("webhook_secret") && !v.startsWith("whsec_")) {
        showToast("Webhook secrets should start with whsec_…", "warning");
        return;
      }
    }
    if (mode === "test" && !status?.test_configured && !payload.test_secret_key) {
      showToast("Paste the test secret key first — nothing to switch to", "warning");
      return;
    }
    if (mode === "live" && !status?.live_configured && !payload.live_secret_key) {
      showToast("Paste the live secret key first — nothing to switch to", "warning");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/v1/settings/stripe", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      showToast(body.message ?? (res.ok ? "Saved" : "Failed"), res.ok ? "success" : "error");
      if (res.ok) {
        setTestSecret("");
        setTestWebhook("");
        setLiveSecret("");
        setLiveWebhook("");
        // PUT verifies server-side; adopt the result (null = unverified).
        setVerified(body.data?.verified === true ? true : body.data?.verified === false ? false : null);
        refresh();
      }
    } catch {
      showToast("Network error", "error");
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    try {
      const res = await fetch("/api/v1/settings/stripe", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.data?.verified) {
        setVerified(true);
        showToast(`Stripe verified — ${body.data?.mode === "live" ? "LIVE" : body.data?.mode === "test" ? "TEST" : ""} API responded`.trim(), "success");
      } else {
        setVerified(false);
        showToast(body.message ?? "Stripe verification failed — check the key", "error");
      }
    } catch {
      setVerified(false);
      showToast("Network error verifying Stripe", "error");
    } finally {
      setTesting(false);
    }
  }

  const badge: { variant: BadgeVariant; text: string } = verified === true
    ? { variant: "success", text: `${mode === "live" ? "Live" : "Test"} mode — verified` }
    : status?.configured
      ? { variant: "danger", text: "Keys saved — not verified" }
      : { variant: "danger", text: "Not connected" };

  return (
    <section className="card card--spacious">
      <SectionHeader
        title="Stripe Integration"
        description="Test and live keys from Stripe Dashboard → Developers → API keys. Stored encrypted, never displayed again. Switching mode activates that pair everywhere instantly."
        actions={
          <Badge
            variant={badge.variant}
            title={verified === true ? "API ping succeeded in the active mode" : "Not verified against the Stripe API"}
          >
            {badge.text}
          </Badge>
        }
      />

      {/* Mode switcher */}
      <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-var-space-4 u-flex-wrap-wrap">
        <span className="text-muted u-font-size-var-text-xs u-font-weight-700 u-letter-spacing-0-08em">MODE</span>
        <div className="filter-bar__group" role="tablist" aria-label="Stripe mode">
          {(["test", "live"] as const).map((m) => {
            const active = mode === m;
            const configured = m === "test" ? status?.test_configured : status?.live_configured;
            const current = status?.mode === m;
            return (
              <FilterButton
                key={m}
                type="button"
                role="tab"
                aria-selected={active}
                active={active}
                onClick={() => setMode(m)}
                title={
                  (m === "test" ? "Stripe test mode — no real charges" : "Stripe live mode — REAL charges") +
                  (configured ? "" : " (not configured yet)")
                }
              >
                {m === "test" ? "Test" : "Live"}
                {current ? " (active)" : ""}
              </FilterButton>
            );
          })}
        </div>
        {mode === "live" && (
          <Badge variant="danger" className="u-font-size-var-text-xs">REAL charges in live mode</Badge>
        )}
      </div>

      <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-3 u-border-1px-solid-var-line u-border-radius-8px u-padding-8px-10px u-font-family-var-mono">
        Webhook endpoint: <code className="u-color-var-ink">&lt;your-domain&gt;/api/webhooks/stripe</code>
        <span className="u-display-block u-margin-top-6px u-font-family-var-sans">Localhost testing: run <code className="u-color-var-ink">stripe listen --forward-to localhost:30001/api/webhooks/stripe</code> — it prints a <code className="u-color-var-ink">whsec_…</code> secret; paste it as the Test webhook secret above.</span>
      </p>
      <div className="u-display-grid u-grid-template-columns-repeat-auto-fit-minmax-240px-1fr u-gap-var-space-4 u-margin-top-var-space-4">
        <div className={`u-display-flex u-flex-direction-column u-gap-var-space-3 u-padding-14px u-border-1px-solid-var-line u-border-radius-8px${mode === "test" ? " u-background-var-panel" : ""}`}>
          <strong className="u-font-size-var-text-xs">Test keys <span className="text-muted u-font-weight-400">— no real charges</span></strong>
          <KeyInput label="Test secret key" value={testSecret} onChange={setTestSecret} placeholder={status?.test_configured ? "•••••••• (saved)" : "sk_test_..."} configuredNote={status?.test_configured ? "saved" : ""} />
          <KeyInput label="Test webhook secret" value={testWebhook} onChange={setTestWebhook} placeholder="whsec_... (from stripe listen)" configuredNote="" />
        </div>
        <div className={`u-display-flex u-flex-direction-column u-gap-var-space-3 u-padding-14px u-border-1px-solid-var-line u-border-radius-8px${mode === "live" ? " u-background-var-panel" : ""}`}>
          <strong className="u-font-size-var-text-xs">Live keys <span className="text-muted u-font-weight-400">— real charges</span></strong>
          <KeyInput label="Live secret key" value={liveSecret} onChange={setLiveSecret} placeholder={status?.live_configured ? "•••••••• (saved)" : "sk_live_..."} configuredNote={status?.live_configured ? "saved" : ""} />
          <KeyInput label="Live webhook secret" value={liveWebhook} onChange={setLiveWebhook} placeholder="whsec_... (from Stripe dashboard)" configuredNote="" />
        </div>
      </div>
      <div className="u-display-flex u-justify-content-flex-end u-gap-var-space-2 u-flex-wrap-wrap u-margin-top-var-space-4">
        <button className="btn btn-ghost btn-sm u-min-height-36px" onClick={testConnection} disabled={testing} title="Check Stripe connectivity in the active mode">
          {testing ? "Testing…" : "Test Connection"}
        </button>
        <button className="btn btn-primary btn-sm u-min-height-36px u-min-width-128px" onClick={save} disabled={saving} title={`Save keys and switch to ${mode} mode`}>
          {saving ? "Verifying..." : `Save & Use ${mode === "test" ? "Test" : "Live"}`}
        </button>
      </div>
    </section>
  );
}
interface ProviderDetails {
  configured: boolean;
  webhook_url?: string | null;
  [key: string]: unknown;
}

/**
 * Shared live-connection card (Telnyx + Retreaver). Same contract as Stripe:
 * the badge is green ONLY after a live API ping succeeds — env presence
 * alone is shown as "present — not verified", never as connected.
 */
function ProviderConnectionCard({ title, sub, endpoint, rows }: {
  title: string;
  sub: string;
  endpoint: "/api/v1/settings/telnyx" | "/api/v1/settings/retreaver";
  rows: { key: string; label: string; hint: string }[];
}) {
  const [status, setStatus] = useState<ProviderDetails | null>(null);
  const [testing, setTesting] = useState(false);
  // Null = never verified this session. Green only after a live ping.
  const [verified, setVerified] = useState<boolean | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [message, setMessage] = useState("");

  const refresh = () => {
    fetch(endpoint).then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setStatus(body.data ?? null);
      }
    }).catch(() => {});
  };

  useEffect(refresh, [endpoint]);

  async function testConnection() {
    setTesting(true);
    try {
      const res = await fetch(endpoint, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.data?.ok) {
        setVerified(true);
        setLatency(typeof body.data?.latency_ms === "number" ? body.data.latency_ms : null);
        setMessage(body.message ?? "Verified");
        showToast(body.message ?? "Verified", "success");
        refresh();
      } else {
        setVerified(false);
        setLatency(null);
        setMessage(body.message ?? "Verification failed");
        showToast(body.message ?? "Verification failed — check env vars on the server", "error");
      }
    } catch {
      setVerified(false);
      setLatency(null);
      setMessage("Network error verifying connection");
      showToast("Network error verifying connection", "error");
    } finally {
      setTesting(false);
    }
  }

  const badge: { variant: BadgeVariant; text: string } = verified === true
    ? { variant: "success", text: `Connected — verified${latency != null ? ` (${latency}ms)` : ""}` }
    : status?.configured
      ? { variant: "danger", text: "Keys present — not verified" }
      : { variant: "danger", text: "Not connected" };

  return (
    <section className="card card--spacious">
      <SectionHeader
        title={title}
        description={sub}
        actions={
          <Badge
            variant={badge.variant}
            title={verified === true ? "Live API ping succeeded" : "Not verified against the live API"}
          >
            {badge.text}
          </Badge>
        }
      />

      <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-4">
        {rows.map((r) => {
          const present = status?.[r.key] === true;
          return (
            <div key={r.key} className="u-display-flex u-justify-content-space-between u-align-items-center u-gap-var-space-3 u-padding-10px-14px u-border-1px-solid-var-line u-border-radius-8px">
              <div>
                <strong className="u-font-size-var-text-xs u-color-var-ink">{r.label}</strong>
                <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">{r.hint}</p>
              </div>
              <Badge variant={present ? "success" : "danger"}>{present ? "Set" : "Missing"}</Badge>
            </div>
          );
        })}
        {status?.webhook_url ? (
          <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0 u-border-1px-solid-var-line u-border-radius-8px u-padding-8px-10px u-font-family-var-mono u-word-break-break-all">
            Webhook endpoint: <code className="u-color-var-ink">{String(status.webhook_url).replace(/token=[^&]+/, "token=••••")}</code>
          </p>
        ) : null}
        {message ? (
          <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">{message}</p>
        ) : null}
      </div>

      <div className="u-display-flex u-justify-content-flex-end u-gap-var-space-2 u-flex-wrap-wrap u-margin-top-var-space-4">
        <button className="btn btn-ghost btn-sm u-min-height-36px" onClick={testConnection} disabled={testing} title={`Ping the live ${title} API with the configured key`}>
          {testing ? "Testing…" : "Test Connection"}
        </button>
      </div>
      <p className="text-muted u-font-size-var-text-xs u-margin-10px-0-0 u-line-height-1-5">Keys live in server env vars (never displayed here). Set them on the VPS, restart, then Test Connection.</p>
    </section>
  );
}

function TelnyxIntegrationCard() {
  return (
    <ProviderConnectionCard
      title="Telnyx Integration"
      sub="Voice + SMS provider. Point Telnyx call-control webhooks at the URL below; the badge turns green only after Telnyx answers a live key check."
      endpoint="/api/v1/settings/telnyx"
      rows={[
        { key: "api_key", label: "API key", hint: "TELNYX_API_KEY — voice calls, SMS, recordings" },
        { key: "connection_id", label: "Connection ID", hint: "TELNYX_CONNECTION_ID — outbound dialing identity" },
        { key: "public_key", label: "Public key", hint: "TELNYX_PUBLIC_KEY — webhook signature verification" },
        { key: "webrtc_sip_user", label: "WebRTC SIP user", hint: "TELNYX_WEBRTC_SIP_USER — browser softphone dial" },
      ]}
    />
  );
}

function RetreaverIntegrationCard() {
  return (
    <ProviderConnectionCard
      title="Retreaver Integration"
      sub="Publisher marketplace + pay-per-call tracking. Paste the webhook URL into the Retreaver campaign timers; the badge turns green only after Retreaver answers a live key check."
      endpoint="/api/v1/settings/retreaver"
      rows={[
        { key: "api_key", label: "API key", hint: "RETREAVER_API_KEY — campaigns, calls, affiliates" },
        { key: "company_id", label: "Company ID", hint: "RETREAVER_COMPANY_ID — scopes every API call" },
        { key: "webhook_secret", label: "Webhook secret", hint: "RETREAVER_WEBHOOK_SECRET — signs the timer webhook URL" },
      ]}
    />
  );
}
export default function AdminSystemSettingsPage() {
  const [allowCreation, setAllowCreation] = useState(false);
  const [platformAgencyId, setPlatformAgencyId] = useState<string>("");
  const [agencies, setAgencies] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<SettingsTab>("providers");

  useEffect(() => {
    fetch("/api/v1/settings/system").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setAllowCreation(body.data?.allow_agent_agency_creation ?? false);
        setPlatformAgencyId(body.data?.platform_agency_id ?? "");
      }
      setLoading(false);
    }).catch(() => setLoading(false));
    fetch("/api/v1/agencies").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setAgencies(((body.data ?? []) as any[]).map((a) => ({ id: a.id, name: a.name ?? a.slug ?? a.id.slice(0, 8) })));
      }
    }).catch(() => {});
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allow_agent_agency_creation: allowCreation, platform_agency_id: platformAgencyId || null }),
      });
      if (res.ok) {
        showToast("System settings saved", "success");
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to save", "error");
      }
    } catch {
      showToast("Failed to save", "error");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return (
    <div className="dashboard-page">
      <div className="skeleton skeleton-text u-height-38px u-width-280px" />
      <div className="stack u-gap-var-space-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  return (
    <div className="dashboard-page cc-page">
      <PageHeader
        eyebrow="Settings"
        title="System Settings"
        description="Connection checks and platform controls — grouped into tabs so each area stays short and focused."
        tabs={
          <Tabs value={tab} onValueChange={(value) => setTab(value as SettingsTab)}>
            {SETTINGS_TABS.map((item) => (
              <TabTrigger
                key={item}
                value={item}
                id={`${item}-tab`}
                aria-controls={`${item}-panel`}
              >
                {SETTINGS_TAB_LABELS[item]}
              </TabTrigger>
            ))}
          </Tabs>
        }
      />

      {tab === "providers" && (
        <div
          className="settings-tab-panel"
          role="tabpanel"
          id="providers-panel"
          aria-labelledby="providers-tab"
        >
          <SectionHeader
            title="Provider connections"
            description="Live connection checks — the badge turns green only after the provider answers a live key check."
          />
          <div className="settings-provider-grid">
            <TelnyxIntegrationCard />
            <RetreaverIntegrationCard />
          </div>
        </div>
      )}

      {tab === "billing" && (
        <div
          className="settings-tab-panel"
          role="tabpanel"
          id="billing-panel"
          aria-labelledby="billing-tab"
        >
          <SectionHeader
            title="Billing & payments"
            description="Stripe keys, webhook verification and the active live/test mode."
          />
          <StripeIntegrationCard />
        </div>
      )}

      {tab === "compliance" && (
        <div
          className="settings-tab-panel"
          role="tabpanel"
          id="compliance-panel"
          aria-labelledby="compliance-tab"
        >
          <SectionHeader
            title="Compliance"
            description="Identity verification and consent controls."
          />
          <IdentityVerificationSettingsCard />

          <SectionHeader
            title="Platform guarantees"
            description="Retention and encryption are managed centrally. Contact ops for rotation."
          />
          <section className="card card--spacious">
            <SectionHeader title="Security & Data" />
            <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3">
              <div className="u-display-flex u-justify-content-space-between u-align-items-center u-gap-var-space-3 u-padding-10px-14px u-border-1px-solid-var-line u-border-radius-8px">
                <div>
                  <strong className="u-font-size-var-text-xs u-color-var-ink">Recording encryption</strong>
                  <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">AES-256 at rest — managed by platform</p>
                </div>
                <Badge variant="success">Enabled</Badge>
              </div>
              <div className="u-display-flex u-justify-content-space-between u-align-items-center u-gap-var-space-3 u-padding-10px-14px u-border-1px-solid-var-line u-border-radius-8px">
                <div>
                  <strong className="u-font-size-var-text-xs u-color-var-ink">Webhook retries</strong>
                  <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">Automatic retry with idempotency</p>
                </div>
                <Badge variant="info">3×</Badge>
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === "platform" && (
        <div
          className="settings-tab-panel"
          role="tabpanel"
          id="platform-panel"
          aria-labelledby="platform-tab"
        >
          <div className="settings-layout">
            <div className="u-display-flex u-flex-direction-column u-gap-var-space-5">
              <SectionHeader
                title="Agency setup"
                description="Defaults for agents who join without a team."
              />
              <section className="card card--spacious">
                <SectionHeader
                  title="Platform home agency"
                  description="Solo agents approved with no team auto-join this agency — they can fund, subscribe and take calls without creating one. Teams and invites are unaffected."
                />
                <div className="u-margin-top-var-space-3">
                  <label className="settings-label" htmlFor="platform-home-agency">Home agency</label>
                  <select
                    id="platform-home-agency"
                    className="input u-min-height-42px"
                    value={platformAgencyId}
                    onChange={(e) => setPlatformAgencyId(e.target.value)}
                  >
                    <option value="">Not set (approval only, as before)</option>
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </div>
                <div className="u-margin-top-var-space-3 u-display-flex u-justify-content-flex-end">
                  <button className="btn btn-primary btn-sm u-min-width-110px u-min-height-36px" onClick={handleSave} disabled={saving}>
                    {saving ? <span className="spinner" /> : "Save setting"}
                  </button>
                </div>
              </section>

              <section className="card card--spacious">
                <SectionHeader
                  title="Agent agency creation"
                  description="When enabled, agents without an agency can create their own agency and become its head."
                />
                <div className="u-display-flex u-align-items-flex-start u-justify-content-space-between u-gap-var-space-3 u-margin-top-var-space-3 u-padding-14px u-border-1px-solid-var-line u-border-radius-8px">
                  <div>
                    <strong className="u-font-size-var-text-xs u-color-var-ink">{allowCreation ? "Enabled" : "Disabled"}</strong>
                    <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0 u-line-height-1-5">
                      {allowCreation ? "Agents can self-create agencies." : "Only invite via admin."}
                    </p>
                  </div>
                  <label className="toggle u-flex-shrink-0">
                    <input
                      type="checkbox"
                      checked={allowCreation}
                      onChange={(e) => setAllowCreation(e.target.checked)}
                    />
                    <span>{allowCreation ? "On" : "Off"}</span>
                  </label>
                </div>
                <div className="u-margin-top-var-space-3 u-display-flex u-justify-content-flex-end">
                  <button className="btn btn-primary btn-sm u-min-width-110px u-min-height-36px" onClick={handleSave} disabled={saving}>
                    {saving ? <span className="spinner" /> : "Save setting"}
                  </button>
                </div>
                <p className="text-muted u-font-size-var-text-xs u-margin-10px-0-0 u-line-height-1-5">
                  Heads manage members via Settings → Members. Change takes effect immediately.
                </p>
              </section>
            </div>

            <aside className="settings-rail">
              <SectionHeader title="Shortcuts" />
              <section className="card card--spacious">
                <SectionHeader
                  title="Settings hub"
                  description="Admin configuration links that were folded out of the sidebar: people, products, dispositions and reconciliation."
                />
                <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3 u-flex-wrap-wrap">
                  <Link href="/dashboard/admin/users" className="btn btn-secondary btn-sm">Users</Link>
                  <Link href="/dashboard/settings/products" className="btn btn-secondary btn-sm">Products</Link>
                  <Link href="/dashboard/admin/dispositions" className="btn btn-secondary btn-sm">Dispositions</Link>
                  <Link href="/dashboard/admin/reconciliation" className="btn btn-secondary btn-sm">Reconciliation</Link>
                  <Link href="/dashboard/admin/agencies" className="btn btn-ghost btn-sm">Agencies →</Link>
                </div>
              </section>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
