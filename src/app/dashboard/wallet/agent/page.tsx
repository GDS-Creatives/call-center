"use client";

import { Suspense, useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Receipt } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { formatCents, stripeFeeCents } from "@/lib/format";
import { trackMetaBrowserEvent } from "@/lib/meta-pixel-client";
import { showToast } from "@/lib/use-toast";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import EmptyState from "@/components/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { StatCard } from "@/components/ui/stat-card";
import { FilterBar } from "@/components/ui/filter-bar";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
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

interface PaymentRow {
  id: string;
  amount_cents: number;
  fee_cents: number;
  currency: string;
  status: string;
  livemode: boolean;
  stripe_session_id: string;
  stripe_payment_intent_id: string | null;
  ip_address?: string | null;
  ip_source?: string | null;
  ip_trusted?: boolean | null;
  created_at: string;
  completed_at: string | null;
}

interface EarningsDay {
  date: string;
  earnings_cents: number;
}

export function groupDailyEarnings(entries: WalletEntry[]): EarningsDay[] {
  const map = new Map<string, number>();
  for (const e of entries) {
    // BIGINT columns arrive as JSON strings; coerce so "+" adds numbers
    // instead of concatenating them.
    const cents = Number(e.amount_cents);
    if (!Number.isFinite(cents) || cents <= 0) continue;
    const day = e.created_at.slice(0, 10);
    map.set(day, (map.get(day) ?? 0) + cents);
  }
  return Array.from(map.entries())
    .map(([date, earnings_cents]) => ({ date, earnings_cents }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);
}

const PAGE_SIZE = 10;
const TYPE_COLORS: Record<string, BadgeVariant> = {
  earning: "success", payout: "info", top_up: "success", charge: "danger", transfer: "info",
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
  const [payments, setPayments] = useState<PaymentRow[]>([]);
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
        // Normalize BIGINT-as-string fields once so every sum/render below
        // works with real numbers (thisPeriod/earnings totals concatenated
        // strings before this).
        const list: WalletEntry[] = (body.data ?? []).map((e: Record<string, unknown>) => ({
          ...(e as unknown as WalletEntry),
          amount_cents: Number(e.amount_cents) || 0,
          running_balance:
            e.running_balance == null ? undefined : Number(e.running_balance),
        }));
        setEntries(list);
        setEarningsData(groupDailyEarnings(list));
      }
    });
    fetch("/api/v1/payments").then(async (res) => {
      if (!res.ok) return;
      const body = await res.json();
      setPayments(Array.isArray(body.data) ? body.data : []);
    }).catch(() => {});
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
        // Browser Purchase event shares the server CAPI event id
        // (`purchase:<session_id>`) so Meta deduplicates the pair.
        trackMetaBrowserEvent("Purchase", `purchase:${sessionId}`, {
          currency: "USD",
        });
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

  const earningsTotal = earningsData.reduce((a, b) => a + b.earnings_cents, 0);

  const columns: Column<WalletEntry>[] = [
    { key: "type", header: "Type", render: (e) => <Badge variant={TYPE_COLORS[e.type] ?? "neutral"}>{e.type}</Badge> },
    {
      key: "amount_cents", header: "Amount", nowrap: true, align: "right",
      render: (e) => (
        <span className={`u-font-weight-600 ${e.amount_cents > 0 ? "u-color-var-success" : "u-color-var-orange"}`}>{formatCents(e.amount_cents)}</span>
      ),
    },
    {
      key: "running_balance", header: "Balance after", nowrap: true, align: "right",
      render: (e) => <span className="text-mono-sm">{e.running_balance == null ? "\u2014" : formatCents(e.running_balance)}</span>,
    },
    { key: "call_id", header: "Call", nowrap: true, render: (e) => <span className="text-mono-sm">{e.call_id?.slice(0, 8) ?? "\u2014"}</span> },
    { key: "created_at", header: "Date", nowrap: true, render: (e) => <span className="text-mono-sm">{new Date(e.created_at).toLocaleString()}</span> },
  ];

  if (loading) return (
    <div className="dashboard-page">
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Money"
        title="My Wallet"
        description="Your balance, top-ups and every wallet transaction in one place."
        tabs={
          <nav className="tabs" aria-label="Wallet views">
            <span className="tab-trigger tab-trigger--active" aria-current="page">Balance</span>
            <a className="tab-trigger" href="#payments">Payment history</a>
            <Link className="tab-trigger" href="/dashboard/agents/subscription">Subscriptions</Link>
          </nav>
        }
      />

      <div className="grid-3">
        <StatCard label="Wallet balance" value={formatCents(balance)} sub={`+${formatCents(thisPeriod)} this week`} accent="purple" />
        <StatCard label="This week" value={formatCents(thisPeriod)} sub="Earnings credited in the last 7 days" accent="green" />
        <StatCard
          label="Earnings · 14 days"
          value={formatCents(earningsTotal)}
          sub={earningsData.length > 1 ? "Daily earnings trend" : "No daily trend yet"}
          sparkline={earningsData.length > 1 ? earningsData.map((d) => d.earnings_cents) : undefined}
          accent="blue"
        />
      </div>

      <section className="card card--spacious" aria-label="Top up">
        <SectionHeader
          title="Top up"
          description="Choose an amount — checkout runs through Stripe. A 3% Stripe fee is added at checkout."
        />
        <div className="u-display-flex u-gap-var-space-2 u-margin-top-var-space-3 u-flex-wrap-wrap u-align-items-center">
          {[100, 25000, 50000, 100000].map((amt) => (
            <button
              key={amt}
              className={`btn btn-sm ${topUpAmount === amt ? "btn-primary" : ""}`}
              onClick={() => setTopUpAmount(amt)}
              aria-pressed={topUpAmount === amt}
            >
              ${amt / 100}
            </button>
          ))}
          <button
            className="btn btn-primary btn-sm u-margin-left-auto"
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
      </section>

      <FeeConsentCard
        policy={consentPolicy}
        consented={consentGranted}
        saving={consentSaving}
        error={consentError}
        onToggle={toggleConsent}
      />

      <section className="card u-margin-top-var-space-6" aria-label="Transaction history">
        <SectionHeader
          title="Transaction history"
          description={entries.length ? `${filtered.length} of ${entries.length} transactions` : "Your wallet activity will appear here."}
          actions={
            <div className="stack-h u-gap-6px">
              <a className="btn btn-secondary btn-sm" href="/api/v1/wallet/entries/export?format=csv">Export CSV</a>
              <a className="btn btn-secondary btn-sm" href="/api/v1/wallet/entries/export?format=xlsx">Export Excel</a>
            </div>
          }
        />
        <FilterBar className="filter-bar--plain" meta={filtered.length ? `${filtered.length} shown` : undefined}>
          <input className="input u-min-width-200px" type="search" aria-label="Search transactions" placeholder="Search transactions..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </FilterBar>
        {filtered.length === 0 && entries.length === 0 ? (
          <EmptyState
            icon={<Receipt size={22} strokeWidth={2} />}
            title="No transactions yet"
            message="Top up to get started or earn from calls — every wallet movement will show up here."
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            compact
            icon={<Receipt size={22} strokeWidth={2} />}
            title="No matching transactions"
            message={`No transactions match “${debouncedQ}”.`}
            action={{ label: "Clear search", onClick: () => setSearchInput("") }}
          />
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={columns}
              data={paginated}
              emptyMessage="No transactions"
              emptyTitle="No transactions"
              emptyIcon={<Receipt size={22} strokeWidth={2} />}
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
      </section>

      <section id="payments" className="card u-margin-top-var-space-6" aria-label="Payment history">
        <SectionHeader
          title="Payment history"
          description="Card top-ups and payments on your account — with the IP address recorded at checkout."
          actions={
            <div className="stack-h u-gap-6px">
              <a className="btn btn-secondary btn-sm" href="/api/v1/wallet/entries/export?format=csv">Export CSV</a>
              <a className="btn btn-secondary btn-sm" href="/api/v1/wallet/entries/export?format=xlsx">Export Excel</a>
            </div>
          }
        />
        {payments.length === 0 ? (
          <EmptyState
            compact
            icon={<Receipt size={22} strokeWidth={2} />}
            title="No payments yet"
            message="Card top-ups and plan payments will appear here with date, amount, status and IP address."
          />
        ) : (
          <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <table className="data-table" aria-label="Payment history">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Mode</th>
                  <th>Stripe reference</th>
                  <th>IP address</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="text-mono-sm">{new Date(p.created_at).toLocaleString()}</td>
                    <td className="text-mono-sm">
                      {formatCents(Number(p.amount_cents ?? 0))}
                      {Number(p.fee_cents ?? 0) > 0 ? (
                        <span className="text-muted"> + {formatCents(Number(p.fee_cents ?? 0))} fee</span>
                      ) : null}
                    </td>
                    <td><Badge variant={p.status === "completed" ? "success" : p.status === "pending" ? "warning" : "danger"}>{p.status}</Badge></td>
                    <td>{p.livemode === false ? "TEST" : "LIVE"}</td>
                    <td className="text-mono-sm">{p.stripe_payment_intent_id ?? p.stripe_session_id.slice(0, 18)}</td>
                    <td className="text-mono-sm">
                      {p.ip_address ?? "unknown"}
                      {p.ip_source && p.ip_source !== "unknown" ? <span className="text-muted u-display-block">{p.ip_source}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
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
