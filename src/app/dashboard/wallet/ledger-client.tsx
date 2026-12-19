"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import { useState, useEffect, Suspense, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import Modal from "@/components/modal";
import { showToast } from "@/lib/use-toast";
import { stripeFeeCents } from "@/lib/format";
import {
  formatCents,
  ledgerSummaryView,
  summarizeLedgerEntries,
  type LedgerSummaryState,
} from "./ledger-summary";

interface WalletEntry {
  id: string;
  type: string;
  amount_cents: number;
  currency: string;
  call_id: string | null;
  agent_id: string | null;
  provider_reference: string | null;
  created_at: string;
}

const TYPE_LABELS: Record<string, string> = {
  top_up: "Top Up", reserve: "Reserve", release: "Release",
  charge: "Charge", refund: "Refund", manual_adjustment: "Adjustment", payout: "Payout",
  disposition_payout: "Disposition Payout", transfer: "Transfer",
};

const TYPE_COLORS: Record<string, string> = {
  top_up: "badge-success", reserve: "badge-warning", release: "badge-info",
  charge: "badge-danger", refund: "badge-success", payout: "badge-success",
  transfer: "badge-info",
};

const PRESET_AMOUNTS = [2500, 5000, 10000, 25000, 50000];

interface AgentPerformance {
  id: string;
  name: string;
  email: string | null;
  availability: string;
  approval_status: string;
  balance_cents: number;
  call_count: number;
  connected_seconds_ms: number;
}

function formatDuration(ms: number) {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}m ${s}s`;
}

const PAGE_SIZE = 10;
function WalletInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const initialAgentQ = searchParams.get("aq") ?? "";

  const [entries, setEntries] = useState<WalletEntry[]>([]);
  const [balance, setBalance] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(initialPage);
  const [totalPages, setTotalPages] = useState(1);
  const [totalEntries, setTotalEntries] = useState(0);
  const [showRecharge, setShowRecharge] = useState(false);
  const [customAmount, setCustomAmount] = useState("");
  const [selectedPreset, setSelectedPreset] = useState<number | null>(null);
  const [recharging, setRecharging] = useState(false);

  const [agents, setAgents] = useState<AgentPerformance[]>([]);
  const [transferTarget, setTransferTarget] = useState<AgentPerformance | null>(null);
  const [transferAmount, setTransferAmount] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [transferring, setTransferring] = useState(false);
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQ, setDebouncedQ] = useState(initialQ);
  const [agentSearch, setAgentSearch] = useState(initialAgentQ);
  const [agentDebounced, setAgentDebounced] = useState(initialAgentQ);
  const [agentPage, setAgentPage] = useState(1);
  // Ledger summary (last 100 entries) + direction/type filters for the table.
  const [summaryState, setSummaryState] = useState<LedgerSummaryState>({ status: "loading" });
  const [dirFilter, setDirFilter] = useState<"all" | "in" | "out">("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const hasMounted = useRef(false);

  useEffect(() => {
    async function fetchData() {
      const [entriesRes, balanceRes] = await Promise.all([
        fetch(`/api/v1/wallet/entries?page=${page}&limit=${PAGE_SIZE}`),
        fetch(`/api/v1/wallet/balance`),
      ]);
      if (entriesRes.ok) {
        const body = await entriesRes.json();
        setEntries(body.data ?? []);
        setTotalPages(body.pagination?.totalPages ?? 1);
        setTotalEntries(body.pagination?.total ?? (body.data ?? []).length);
      }
      if (balanceRes.ok) {
        const body = await balanceRes.json();
        setBalance(body.data?.balance_cents ?? 0);
      }
      setLoading(false);
    }
    fetchData();
  }, [page]);

  // Ledger totals (last 100 entries = the API page cap; larger limits 422 on
  // pagination validation). The state is explicit: a failed request resolves
  // to "error" so the Net Movement card can never sit on "Loading…" forever.
  const loadSummary = async (opts?: { showLoading?: boolean }) => {
    if (opts?.showLoading) setSummaryState({ status: "loading" });
    try {
      const res = await fetch(`/api/v1/wallet/entries?page=1&limit=100`, { cache: "no-store" });
      if (!res.ok) {
        setSummaryState({ status: "error" });
        return;
      }
      const body = await res.json();
      const list: WalletEntry[] = body.data ?? [];
      setSummaryState({
        status: "ready",
        summary: summarizeLedgerEntries(list, body.pagination?.total ?? list.length),
      });
    } catch {
      setSummaryState({ status: "error" });
    }
  };

  useEffect(() => {
    void loadSummary({ showLoading: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshLedger = async () => {
    const [entriesRes, balanceRes] = await Promise.all([
      fetch(`/api/v1/wallet/entries?page=${page}&limit=${PAGE_SIZE}`),
      fetch(`/api/v1/wallet/balance`),
    ]);
    if (entriesRes.ok) {
      const body = await entriesRes.json();
      setEntries(body.data ?? []);
      setTotalPages(body.pagination?.totalPages ?? 1);
      setTotalEntries(body.pagination?.total ?? (body.data ?? []).length);
    }
    if (balanceRes.ok) {
      const body = await balanceRes.json();
      setBalance(body.data?.balance_cents ?? 0);
    }
    // A transfer / top-up moves money — refresh the totals too.
    void loadSummary();
  };

  useEffect(() => {
    fetch("/api/v1/wallet/agents")
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (body?.data) setAgents(body.data);
      })
      .catch(() => {});
  }, []);

  // Post-Stripe verification: the checkout returns ?payment=success (NOT
  // ?success=true — the old handler below never fired). Reconcile
  // (Stripe-verified) then refresh, so the ledger tells the truth.
  const [verifying, setVerifying] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("payment") === "success") {
      const sessionId = params.get("session_id");
      window.history.replaceState({}, "", window.location.pathname);
      const done = () => {
        setVerifying(false);
        fetch(`/api/v1/wallet/entries?page=1&limit=${PAGE_SIZE}`, { cache: "no-store" }).then(async (er) => {
          if (er.ok) setEntries((await er.json()).data ?? []);
        }).catch(() => {});
        fetch(`/api/v1/wallet/balance`, { cache: "no-store" }).then(async (br) => {
          if (br.ok) setBalance((await br.json()).data?.balance_cents ?? 0);
        }).catch(() => {});
      };
      if (!sessionId) {
        showToast("Payment received — balance updates shortly", "success");
        done();
        return;
      }
      setVerifying(true);
      fetch("/api/v1/payments/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId }),
      }).then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.data?.credited) showToast("Top-up credited to the ledger", "success");
        else if (res.ok) showToast("Payment verified — ledger is up to date", "success");
        else showToast(body.message ?? "Payment pending — ledger updates shortly", "warning");
        done();
      }).catch(() => {
        showToast("Payment received — ledger updates shortly", "success");
        done();
      });
    } else if (params.get("payment") === "cancelled") {
      showToast("Payment canceled", "error");
      window.history.replaceState({}, "", window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim().toLowerCase();
      if (trimmed !== debouncedQ) { setDebouncedQ(trimmed); setPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = agentSearch.trim().toLowerCase();
      if (trimmed !== agentDebounced) { setAgentDebounced(trimmed); setAgentPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [agentSearch, agentDebounced]);

  useEffect(() => {
    if (!hasMounted.current) { hasMounted.current = true; return; }
    const p = new URLSearchParams();
    if (debouncedQ) p.set("q", debouncedQ);
    if (agentDebounced) p.set("aq", agentDebounced);
    if (page > 1) p.set("page", String(page));
    const qs = p.toString();
    if (qs === searchParams.toString()) return;
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [debouncedQ, agentDebounced, page, router, searchParams]);

  async function handleRecharge() {
    const amount = selectedPreset ?? (customAmount ? Math.round(Number(customAmount) * 100) : 0);
    if (!amount || amount < 100) { showToast("Enter a valid amount", "error"); return; }
    setRecharging(true);
    try {
      // Phase 4: the live checkout route is /create-checkout (the old
      // /recharge path never existed — this 404d). Response is {data:{url}}.
      const res = await fetch("/api/v1/wallet/create-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount_cents: amount }),
      });
      const body = await res.json();
      if (res.ok && body.data?.url) window.location.href = body.data.url;
      else showToast(body.message ?? "Failed to start checkout", "error");
    } catch { showToast("Network error", "error"); }
    setRecharging(false);
  }

  async function handleTransfer() {
    if (!transferTarget || !transferAmount) return;
    setTransferring(true);
    try {
      const res = await fetch("/api/v1/wallet/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_id: transferTarget.id, amount_cents: Math.round(Number(transferAmount) * 100), reason: transferReason }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast("Transfer sent", "success");
        setTransferTarget(null);
        setTransferAmount("");
        setTransferReason("");
        void refreshLedger();
      } else showToast(body.message ?? "Transfer failed", "error");
    } catch { showToast("Network error", "error"); }
    setTransferring(false);
  }

  const filteredAgents = useMemo(() => {
    if (!agentDebounced) return agents;
    const q = agentDebounced;
    return agents.filter((a) => a.name.toLowerCase().includes(q) || (a.email ?? "").toLowerCase().includes(q));
  }, [agents, agentDebounced]);
  const agentTotalPages = Math.max(1, Math.ceil(filteredAgents.length / PAGE_SIZE));
  const paginatedAgents = useMemo(() => filteredAgents.slice((agentPage - 1) * PAGE_SIZE, agentPage * PAGE_SIZE), [filteredAgents, agentPage]);

  // Ledger filters apply to the loaded page; search narrows further.
  const typeOptions = useMemo(() => {
    const set = new Set(entries.map((e) => e.type));
    return ["all", ...Array.from(set).sort()];
  }, [entries]);
  const visibleEntries = useMemo(() => {
    const q = debouncedQ.trim().toLowerCase();
    return entries.filter((e) => {
      if (dirFilter === "in" && e.amount_cents <= 0) return false;
      if (dirFilter === "out" && e.amount_cents >= 0) return false;
      if (typeFilter !== "all" && e.type !== typeFilter) return false;
      if (q && !`${e.type} ${e.call_id ?? ""} ${e.provider_reference ?? ""} ${e.agent_id ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, dirFilter, typeFilter, debouncedQ]);
  const agentNameMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of agents) if (a.id) m[a.id] = a.name || a.email || a.id.slice(0, 8);
    return m;
  }, [agents]);

  const entryColumns: Column<WalletEntry>[] = [
    { key: "created_at", header: "Date", render: (e) => <span className="text-mono-sm u-font-size-var-text-xs u-white-space-nowrap">{new Date(e.created_at).toLocaleString()}</span> },
    {
      key: "direction", header: "Direction",
      render: (e) => e.amount_cents > 0
        ? <span className="cc-badge cc-badge--green">IN</span>
        : <span className="cc-badge cc-badge--red">OUT</span>,
    },
    { key: "type", header: "Type", render: (e) => <span className={`badge ${TYPE_COLORS[e.type] ?? ""}`}>{TYPE_LABELS[e.type] ?? e.type}</span> },
    {
      key: "agent_id", header: "Agent",
      render: (e) => <span className="text-mono-sm u-font-size-var-text-xs" title={e.agent_id ?? ""}>{e.agent_id ? (agentNameMap[e.agent_id] ?? e.agent_id.slice(0, 8)) : <span className="text-muted">Agency</span>}</span>,
    },
    { key: "amount_cents", header: "Amount", render: (e) => <span className="text-mono-sm" style={{ color: e.amount_cents > 0 ? "var(--accent)" : "var(--orange)", fontWeight: 700, fontSize: 13 }}>{e.amount_cents > 0 ? "+" : "−"}{formatCents(Math.abs(e.amount_cents))}</span> },
    { key: "call_id", header: "Call", render: (e) => <span className="text-mono-sm u-font-size-var-text-xs">{e.call_id?.slice(0, 8) ?? "—"}</span> },
    { key: "provider_reference", header: "Reference", render: (e) => <span className="text-mono-sm u-font-size-var-text-xs">{e.provider_reference ? e.provider_reference.slice(0, 12) : "—"}</span> },
  ];

  const agentColumns: Column<AgentPerformance>[] = [
    { key: "name", header: "Agent", render: (a) => <div><span className="u-font-weight-500">{a.name}</span><span className="text-muted text-mono-sm u-display-block u-font-size-var-text-xs">{a.email ?? ""}</span></div> },
    { key: "availability", header: "Status", render: (a) => <span className={`badge ${a.availability === "available" ? "badge-success" : a.availability === "busy" ? "badge-warning" : ""}`}>{a.availability}</span> },
    { key: "balance_cents", header: "Earnings", render: (a) => <span className="text-mono-sm u-color-var-accent">{formatCents(a.balance_cents)}</span> },
    { key: "call_count", header: "Calls", render: (a) => <span className="badge badge-info">{a.call_count}</span> },
    { key: "connected_seconds_ms", header: "Talk Time", render: (a) => <span className="text-mono-sm">{formatDuration(a.connected_seconds_ms)}</span> },
    { key: "actions", header: "", render: (a) => <button className="btn btn-sm" onClick={() => { setTransferTarget(a); setTransferAmount(""); setTransferReason(""); }}>Transfer →</button> },
  ];

  const summary = ledgerSummaryView(summaryState);

  return (
    <div className="dashboard-page">
      <div className="filter-bar">
        <div>
          <p className="eyebrow u-margin-0"><i /> FINANCE / LEDGER</p>
          <h1 className="u-margin-4px-0-0">Ledger</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-4px-0-0 u-max-width-560px u-line-height-1-5">Central ledger for top-ups, charges and agent transfers — Plans/Fees set what to charge, Ledger shows the money movement and lets you fund agents.</p>
        </div>
        <div className="filter-bar__group u-margin-left-auto">
          <input className="input u-min-width-220px" type="search" placeholder="Search entries…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          <button className="btn btn-primary u-height-40px u-white-space-nowrap" onClick={() => setShowRecharge(true)}>+ Top Up</button>
        </div>
      </div>
      {loading ? (
        <div className="stack u-gap-var-space-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
      ) : (
        <>
          {showRecharge && (
            <div className="card card--spacious">
              <h3 className="u-margin-0-0-4px u-font-500-16px-var-serif">Top up</h3>
              <p className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-4">Grouped presets + custom amount — checkout via Stripe. A 3% Stripe payment processing fee applies.</p>
              {(() => {
                const preview = selectedPreset ?? (customAmount ? Math.round(Number(customAmount) * 100) : 0);
                if (!preview || preview < 100) return null;
                const fee = stripeFeeCents(preview);
                return (
                  <p className="text-mono-sm u-font-size-var-text-xs u-margin-0-0-10px">
                    {formatCents(preview)} credit + {formatCents(fee)} Stripe fee = {formatCents(preview + fee)} charged
                  </p>
                );
              })()}
              <div className="filter-bar filter-bar--plain u-margin-top-0 u-padding-0 u-flex-wrap-wrap">
                <div className="filter-bar__group u-flex-wrap-wrap">
                  {PRESET_AMOUNTS.map((amt) => (
                    <button key={amt} className={`btn btn-sm ${selectedPreset === amt ? "btn-primary" : ""}`} onClick={() => { setSelectedPreset(amt); setCustomAmount(""); }}>{formatCents(amt)}</button>
                  ))}
                  <input className="input u-max-width-130px u-min-width-110px" type="number" placeholder="Custom $" value={customAmount} onChange={(e) => { setCustomAmount(e.target.value); setSelectedPreset(null); }} />
                </div>
                <div className="filter-bar__group u-margin-left-auto">
                  <button className="btn btn-primary btn-sm u-height-36px" onClick={handleRecharge} disabled={recharging}>{recharging ? "…" : "Checkout"}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setShowRecharge(false)}>Cancel</button>
                </div>
              </div>
            </div>
          )}

          <div className="card card--spacious">
            <div className="card-header u-padding-0 u-border-0 u-margin-bottom-0">
              <h2 className="u-margin-0 u-font-500-16px-var-serif">Transaction History</h2>
              <span className="filter-bar__meta">
                {verifying ? "Verifying payment with Stripe…" : dirFilter === "all" && typeFilter === "all" && !debouncedQ.trim()
                  ? `${entries.length} of ${totalEntries} shown · page ${page}/${totalPages}`
                  : `${visibleEntries.length} match filters`}
              </span>
            </div>
            {/* Money movement at a glance (last 100 of N entries) */}
            <div className="cc-metrics cc-metrics--5 u-margin-top-14px" aria-label="Ledger totals">
              <article className="cc-metric">
                <span className="cc-metric__label">Current Balance</span>
                <span className="cc-metric__value">{formatCents(balance)}</span>
                <span className="cc-metric__foot">USD · for top-up & transfers</span>
              </article>
              <article className="cc-metric">
                <span className="cc-metric__label">Money In</span>
                <span className="cc-metric__value u-color-var-accent">{summary.moneyIn}</span>
                <span className="cc-metric__foot">Top-ups · payouts in</span>
              </article>
              <article className="cc-metric">
                <span className="cc-metric__label">Money Out</span>
                <span className="cc-metric__value u-color-var-orange">{summary.moneyOut}</span>
                <span className="cc-metric__foot">Charges · transfers out</span>
              </article>
              <article className="cc-metric">
                <span className="cc-metric__label">Net Movement</span>
                <span className="cc-metric__value">{summary.net}</span>
                <span className="cc-metric__foot">
                  {summary.foot}
                  {summaryState.status === "error" && (
                    <button type="button" className="btn btn-ghost btn-sm u-margin-left-6px u-font-size-var-text-xs" onClick={() => void loadSummary({ showLoading: true })}>
                      Retry
                    </button>
                  )}
                </span>
              </article>
            </div>
            {/* Direction + type filters (apply to the loaded page) */}
            <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-14px u-flex-wrap-wrap">
              <div style={{ display: "inline-flex", gap: 4, padding: 3, borderRadius: 9999, border: "1px solid var(--line)", background: UI_COLORS.value_8ufu0q }}>
                {(["all", "in", "out"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDirFilter(d)}
                    style={{
                      border: 0, cursor: "pointer", borderRadius: 9999, padding: "6px 14px", fontSize: 13, fontWeight: dirFilter === d ? 700 : 500,
                      color: dirFilter === d ? UI_COLORS.value_oioz : "var(--muted)",
                      background: dirFilter === d ? UI_COLORS.value_431zmf : "transparent",
                    }}
                  >
                    {d === "all" ? "All" : d === "in" ? "Money In" : "Money Out"}
                  </button>
                ))}
              </div>
              <select className="input u-max-width-190px u-font-size-var-text-xs" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by entry type">
                {typeOptions.map((t) => <option key={t} value={t}>{t === "all" ? "All types" : (TYPE_LABELS[t] ?? t)}</option>)}
              </select>
              {(dirFilter !== "all" || typeFilter !== "all") && (
                <button className="btn btn-ghost btn-sm u-font-size-var-text-xs" onClick={() => { setDirFilter("all"); setTypeFilter("all"); }}>Clear</button>
              )}
            </div>
            {/* Filters apply to the loaded page: while any is active the table
                shows the filtered rows as one page so counts never lie. */}
            <div className="u-overflow-x-auto u-margin-top-var-space-3">
            <DataTable
              columns={entryColumns}
              data={dirFilter === "all" && typeFilter === "all" && !debouncedQ.trim() ? entries : visibleEntries}
              emptyMessage="No transactions match these filters."
              page={dirFilter === "all" && typeFilter === "all" && !debouncedQ.trim() ? page : 1}
              totalPages={dirFilter === "all" && typeFilter === "all" && !debouncedQ.trim() ? totalPages : 1}
              total={dirFilter === "all" && typeFilter === "all" && !debouncedQ.trim() ? totalEntries : visibleEntries.length}
              onPageChange={setPage}
              sortBy="created_at"
              order="desc"
              onSort={() => {}}
            />
            </div>
          </div>

          <div className="filter-bar">
            <div>
              <label className="form-label u-font-size-var-text-xs u-letter-spacing-0-08em u-margin-0">AGENT FUNDING</label>
              <h2 className="u-font-500-16px-var-serif u-margin-4px-0-0">Agent Performance & Transfers</h2>
            </div>
            <div className="filter-bar__primary u-justify-content-flex-end">
              <input className="input u-min-width-220px u-max-width-300px" type="search" placeholder="Search agents…" value={agentSearch} onChange={(e) => setAgentSearch(e.target.value)} />
            </div>
            <span className="filter-bar__meta">{filteredAgents.length} agent(s){agentDebounced ? " (filtered)" : ""}</span>
          </div>

          <div className="card card--spacious">
            {filteredAgents.length === 0 ? (
              <div className="empty-state"><p>{agents.length === 0 ? "No agents found. Transfer balance to approved agents to keep them call-ready." : `No agents match "${agentDebounced}".`}</p></div>
            ) : (
              <DataTable
                columns={agentColumns}
                data={paginatedAgents}
                emptyMessage="No agents"
                page={agentPage}
                totalPages={agentTotalPages}
                total={filteredAgents.length}
                onPageChange={setAgentPage}
                sortBy="name"
                order="asc"
                onSort={() => {}}
              />
            )}
          </div>

          {transferTarget && (
            <Modal label={`Transfer to ${transferTarget.name}`} onClose={() => setTransferTarget(null)}>
            <div className="card card--spacious u-width-min-480px-100">
              <h3 className="u-margin-0-0-4px u-font-500-16px-var-serif">Transfer to {transferTarget.name}</h3>
              <p className="text-muted u-font-size-var-text-xs u-margin-0-0-var-space-4">Internal ledger move — no Stripe charge. The amount leaves the agency balance and lands in the agent's wallet instantly.</p>
              <div className="u-display-grid u-gap-var-space-3 u-max-width-420px">
                <input className="input" type="number" placeholder="Amount $" value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} />
                <input className="input" placeholder="Reason (optional)" value={transferReason} onChange={(e) => setTransferReason(e.target.value)} />
                <div className="u-display-flex u-gap-var-space-2">
                  <button className="btn btn-primary btn-sm u-height-36px" onClick={handleTransfer} disabled={transferring || !transferAmount}>Send</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setTransferTarget(null)}>Cancel</button>
                </div>
              </div>
            </div>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Agency / admin ledger view. Rendered by the server page only for admins and
 * agency heads — plain agents are redirected to their own My Wallet page.
 */
export default function WalletLedgerClient() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text" /></div>}>
      <WalletInner />
    </Suspense>
  );
}
