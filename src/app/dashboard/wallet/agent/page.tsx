"use client";

import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { formatCents, stripeFeeCents } from "@/lib/format";
import { showToast } from "@/lib/use-toast";
import Sparkline from "@/components/sparkline";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import {
  FEE_CONSENT_POLICY_URL,
  FEE_CONSENT_POLICY_VERSION,
  FEE_CONSENT_TEXT,
} from "@/domain/fee-consent";

interface WalletEntry {
  id: string;
  type: string;
  amount_cents: number;
  created_at: string;
  call_id: string | null;
  /** Cumulative balance of the agent's pot after this row (migration 0078). */
  running_balance?: number;
}

interface EarningsDay {
  date: string;
  earnings_cents: number;
}

function groupDailyEarnings(entries: WalletEntry[]): EarningsDay[] {
  const map = new Map<string, number>();
  for (const e of entries) {
    if (e.amount_cents <= 0) continue;
    const day = e.created_at.slice(0, 10);
    map.set(day, (map.get(day) ?? 0) + e.amount_cents);
  }
  return Array.from(map.entries())
    .map(([date, earnings_cents]) => ({ date, earnings_cents }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);
}

const PAGE_SIZE = 10;
const TYPE_COLORS: Record<string, string> = {
  earning: "badge-success", payout: "badge-info", top_up: "badge-success", charge: "badge-danger", transfer: "badge-info",
};

/**
 * D6 — the auto-charge consent the agent ticks.
 *
 * The policy the server publishes (version, text, URL) is shown next to the
 * checkbox, so the agent sees exactly what they are agreeing to. The
 * checkbox starts OFF and the server is the only authority on the state.
 */
export interface FeeConsentPolicyView {
  active: boolean;
  version: string;
  text: string;
  url: string;
  reason: string | null;
}

/**
 * Split the consent sentence around "Privacy Policy" so that phrase can be
 * rendered as the link to the policy. The visible text stays byte-identical
 * to the sentence that is stored on the consent event.
 */
export function splitConsentText(text: string): { before: string; after: string } {
  const marker = "Privacy Policy";
  const at = text.indexOf(marker);
  if (at < 0) return { before: text, after: "" };
  return { before: text.slice(0, at), after: text.slice(at + marker.length) };
}

/** The body the consent endpoint expects: a grant (true) or a revoke (false). */
export function consentRequestBody(consented: boolean): { consented: boolean } {
  return { consented };
}

/** Read the consent state out of the API response. */
export function readConsentState(payload: unknown): {
  consented: boolean;
  policy: FeeConsentPolicyView | null;
} {
  const data = (
    payload as {
      data?: { consent?: { consented?: boolean }; policy?: FeeConsentPolicyView };
    } | null
  )?.data;
  return {
    consented: data?.consent?.consented === true,
    policy: data?.policy ?? null,
  };
}

export function FeeConsentCard({
  policy,
  consented,
  saving,
  error,
  onToggle,
}: {
  policy: FeeConsentPolicyView | null;
  consented: boolean;
  saving: boolean;
  error: string | null;
  onToggle: (next: boolean) => void;
}) {
  const active = policy?.active === true;
  const version = policy?.version ?? FEE_CONSENT_POLICY_VERSION;
  const url = policy?.url ?? FEE_CONSENT_POLICY_URL;
  const text = policy?.text ?? FEE_CONSENT_TEXT;
  const { before, after } = splitConsentText(text);

  return (
    <section className="card u-margin-top-var-space-6" aria-labelledby="auto-charge-heading">
      <h2 id="auto-charge-heading">Auto Charge</h2>
      <p className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-3">
        Optional. Leave this off and every fee stays pending until you charge it yourself.
      </p>
      <label className="u-display-flex u-align-items-flex-start u-gap-var-space-2 u-cursor-pointer">
        <input
          type="checkbox"
          checked={consented}
          disabled={!active || saving}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="u-font-size-var-text-sm">
          {before}
          <a href={url} target="_blank" rel="noreferrer">
            Privacy Policy
          </a>
          {after}
        </span>
      </label>
      <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-2">
        Policy version {version} ·{" "}
        <a href={url} target="_blank" rel="noreferrer">
          Read the full policy
        </a>
      </p>
      {consented && (
        <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-2">
          Auto Charge is on. Turn it off to revoke consent — future fees will remain pending until they are charged manually.
        </p>
      )}
      {!active && (
        <p className="form-hint u-margin-top-var-space-2">
          Auto-charge consent is unavailable until the Privacy Policy is published and approved.
        </p>
      )}
      {error && <p className="form-error u-margin-top-var-space-2">{error}</p>}
    </section>
  );
}

function AgentWalletInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const { data: session } = authClient.useSession();
  const user = session?.user;

  const [balance, setBalance] = useState(0);
  const [entries, setEntries] = useState<WalletEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [toppingUp, setToppingUp] = useState(false);
  // $1 stays for test payments; production top-ups are $250/$500/$1000.
  const [topUpAmount, setTopUpAmount] = useState(25000);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [earningsData, setEarningsData] = useState<EarningsDay[]>([]);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [page, setPage] = useState(initialPage);
  const [consentPolicy, setConsentPolicy] = useState<FeeConsentPolicyView | null>(null);
  const [consentGranted, setConsentGranted] = useState(false);
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const hasMounted = useRef(false);

  const refresh = () => {
    fetch("/api/v1/wallet/agent").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setBalance(body.data?.balance_cents ?? 0);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
    fetch("/api/v1/wallet/entries?limit=100").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        const list = body.data ?? [];
        setEntries(list);
        setEarningsData(groupDailyEarnings(list));
      }
    });
  };

  useEffect(refresh, []);

  // D6 — the agent's own auto-charge consent. The server is the only
  // authority on the state; the checkbox starts off and is set from the
  // response (a failure leaves it off, which is the safe direction).
  useEffect(() => {
    fetch("/api/v1/me/fee-consent")
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setConsentError(body.message ?? "Could not load auto-charge consent");
          return;
        }
        const state = readConsentState(body);
        setConsentPolicy(state.policy);
        setConsentGranted(state.consented);
      })
      .catch(() => setConsentError("Could not load auto-charge consent"));
  }, []);

  const toggleConsent = async (next: boolean) => {
    setConsentSaving(true);
    setConsentError(null);
    try {
      const res = await fetch("/api/v1/me/fee-consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(consentRequestBody(next)),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setConsentError(body.message ?? "Could not save auto-charge consent");
        showToast(body.message ?? "Could not save auto-charge consent", "error");
        return;
      }
      setConsentGranted(body.data?.consented === true);
      showToast(
        next
          ? "Auto Charge on — fees can be charged when they become due"
          : "Auto Charge off — future fees stay pending until you charge them manually",
        "success",
      );
    } catch {
      setConsentError("Network error");
      showToast("Network error", "error");
    } finally {
      setConsentSaving(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("payment") === "success") {
      const sessionId = params.get("session_id");
      window.history.replaceState({}, "", "/dashboard/wallet/agent");
      if (sessionId) {
        // Belt-and-suspenders behind the webhook: verify the paid session
        // with Stripe and credit it now, so the balance is correct even
        // when the webhook was delayed, misconfigured, or lost.
        setVerifying(true);
        fetch("/api/v1/payments/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_id: sessionId }),
        }).then(async (res) => {
          const body = await res.json().catch(() => ({}));
          if (res.ok && body.data?.credited) {
            showToast("Payment credited to your wallet", "success");
          } else if (res.ok) {
            showToast("Payment verified — balance is up to date", "success");
          } else {
            showToast(body.message ?? "Payment pending — balance updates shortly", "warning");
          }
          setVerifying(false);
          refresh();
        }).catch(() => {
          showToast("Payment received — balance updates shortly", "success");
          setVerifying(false);
          refresh();
        });
      } else {
        showToast("Payment received — balance updates shortly", "success");
        refresh();
      }
    } else if (params.get("payment") === "cancelled") {
      showToast("Payment cancelled", "error");
      window.history.replaceState({}, "", "/dashboard/wallet/agent");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim().toLowerCase();
      if (trimmed !== debouncedQ) { setDebouncedQ(trimmed); setPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  useEffect(() => {
    if (!hasMounted.current) { hasMounted.current = true; return; }
    const p = new URLSearchParams();
    if (debouncedQ) p.set("q", debouncedQ);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, page, router, searchParams]);

  const handleTopUp = async () => {
    setToppingUp(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/wallet/agent/create-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount_cents: topUpAmount }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.data?.url) {
        window.location.href = body.data.url;
      } else {
        setError(body.message ?? "Could not start checkout");
        showToast(body.message ?? "Could not start checkout", "error");
        setToppingUp(false);
      }
    } catch {
      setError("Network error");
      showToast("Network error", "error");
      setToppingUp(false);
    }
  };

  const thisPeriod = entries
    .filter((e) => e.type === "earning" && new Date(e.created_at) > new Date(Date.now() - 7 * 86400000))
    .reduce((sum, e) => sum + e.amount_cents, 0);

  const filtered = useMemo(() => {
    if (!debouncedQ) return entries;
    const q = debouncedQ;
    return entries.filter((e) => e.type.toLowerCase().includes(q) || (e.call_id ?? "").toLowerCase().includes(q));
  }, [entries, debouncedQ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  const columns: Column<WalletEntry>[] = [
    { key: "type", header: "Type", render: (e) => <span className={`badge ${TYPE_COLORS[e.type] ?? ""}`}>{e.type}</span> },
    {
      key: "amount_cents", header: "Amount",
      render: (e) => <span style={{ color: e.amount_cents > 0 ? "var(--accent)" : "var(--orange)", fontWeight: 600 }}>{formatCents(e.amount_cents)}</span>,
    },
    {
      key: "running_balance", header: "Balance after",
      render: (e) => <span className="text-mono-sm">{e.running_balance == null ? "\u2014" : formatCents(e.running_balance)}</span>,
    },
    { key: "call_id", header: "Call", render: (e) => <span className="text-mono-sm">{e.call_id?.slice(0, 8) ?? "\u2014"}</span> },
    { key: "created_at", header: "Date", render: (e) => <span className="text-mono-sm">{new Date(e.created_at).toLocaleString()}</span> },
  ];

  if (loading) return (
    <div className="dashboard-page">
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  return (
    <div className="dashboard-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> AGENT / WALLET</p>
          <h1>My Wallet</h1>
        </div>
        <div className="search-bar">
          <input className="input u-max-width-180px" type="search" placeholder="Search transactions..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
      </div>

      <nav className="tabs u-margin-bottom-var-space-4">
        <span className="tab active">Balance</span>
        <a className="tab" href="/dashboard/agents/subscription">Subscriptions</a>
      </nav>

      <div className="agent-wallet-grid">
        <div className="card u-grid-column-1-1 u-display-flex u-justify-content-space-between u-align-items-center u-flex-wrap-wrap u-gap-var-space-3">
          <div className="u-display-flex u-gap-var-space-8 u-flex-wrap-wrap u-align-items-flex-end">
            <div>
              <p className="text-muted u-font-size-var-text-xs">Wallet Balance</p>
              <p className="u-font-500-40px-1-var-serif u-margin-4px-0 u-letter-spacing-0-05em">{formatCents(balance)}</p>
              <p className="text-mono-sm u-margin-top-var-space-1">+{formatCents(thisPeriod)} this week</p>
            </div>
          </div>
          <div className="u-display-flex u-gap-var-space-2 u-align-items-center">
            <a className="btn btn-sm u-white-space-nowrap" href="/dashboard/agents/subscription">View Subscriptions →</a>
          </div>
        </div>

        {earningsData.length > 1 && (
          <div className="card u-grid-column-1-1">
            <div className="panel-head">
              <div>
                <span className="section-label">EARNINGS TREND</span>
                <h2>14 days · {formatCents(earningsData.reduce((a, b) => a + b.earnings_cents, 0))} total</h2>
              </div>
            </div>
            <div className="u-overflow-x-auto u-width-100">
              <Sparkline data={earningsData.map((d) => d.earnings_cents)} width={600} height={48} responsive />
            </div>
          </div>
        )}

        <div className="card">
          <h2>Top Up</h2>
          <div className="filter-bar u-margin-top-var-space-3 u-flex-wrap-wrap">
            {[100, 25000, 50000, 100000].map((amt) => (
              <button
                key={amt}
                className={`btn btn-sm ${topUpAmount === amt ? "btn-primary" : ""}`}
                onClick={() => setTopUpAmount(amt)}
              >
                ${amt / 100}
              </button>
            ))}
            <button
              className="btn btn-primary btn-sm"
              onClick={handleTopUp}
              disabled={toppingUp}
            >
              {toppingUp ? "Starting checkout..." : `Pay $${topUpAmount / 100}`}
            </button>
          </div>
          {(() => {
            const fee = stripeFeeCents(topUpAmount);
            return (
              <p className="text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-2 u-color-var-muted">
                {formatCents(topUpAmount)} credit + {formatCents(fee)} Stripe fee (3%) = {formatCents(topUpAmount + fee)} charged
              </p>
            );
          })()}
          {error && <p className="form-error u-margin-top-var-space-2">{error}</p>}
          {verifying && <p className="text-mono-sm u-font-size-var-text-xs u-margin-top-var-space-2 u-color-var-muted">Verifying payment with Stripe…</p>}
        </div>
      </div>

      <FeeConsentCard
        policy={consentPolicy}
        consented={consentGranted}
        saving={consentSaving}
        error={consentError}
        onToggle={toggleConsent}
      />

      <div className="card u-margin-top-var-space-6">
        <h2>Transaction History</h2>
        {filtered.length === 0 && entries.length === 0 ? (
          <div className="empty-state"><p>No transactions yet. Top up to get started or earn from calls.</p></div>
        ) : filtered.length === 0 ? (
          <div className="empty-state"><p>No transactions match &quot;{debouncedQ}&quot;.</p></div>
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={columns}
              data={paginated}
              emptyMessage="No transactions"
              page={page}
              totalPages={totalPages}
              total={filtered.length}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              onSort={() => {}}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default function AgentWalletPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <AgentWalletInner />
    </Suspense>
  );
}
