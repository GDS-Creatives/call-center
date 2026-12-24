"use client";

import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Disc, Phone, Users } from "lucide-react";
import DataTable from "@/components/data-table";
import type { Column } from "@/components/data-table";
import { showToast } from "@/lib/use-toast";
import { Tabs, TabTrigger, TabContent } from "@/components/ui/tabs";
import { FilterBar, FilterButton } from "@/components/ui/filter-bar";
import { PageHeader } from "@/components/ui/page-header";
import { Badge, statusVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { formatDuration } from "@/lib/format";
import {
  buildQuery,
  EMPTY_CALL_FILTERS,
  managedQueryFor,
  readCallsUrlState,
  sameCallFilters,
  sameQuery,
  serializeCallFilters,
  type CallFilterKey,
  type CallFilters,
  type CallsTab,
} from "./url-state";
import {
  datePresetForFilters,
  dateRangeError,
  dateRangeForPreset,
  type CallsDatePreset,
} from "./date-range";
import { maskCallerNumber } from "./caller-display";
import {
  parseSavedViews,
  removeSavedView,
  SAVED_VIEWS_STORAGE_KEY,
  serializeSavedViews,
  upsertSavedView,
  type SavedCallView,
} from "./saved-views";
import styles from "./calls-hub.module.css";

interface Call {
  id: string;
  campaign_id: string;
  agent_id: string | null;
  provider: string;
  provider_call_id: string;
  state: string;
  from_hash: string | null;
  caller_revealed?: boolean;
  caller_number?: string | null;
  /** Last four digits only — safe to show masked before the buffer crosses. */
  caller_number_last4?: string | null;
  caller_state: string | null;
  started_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  display_code: string | null;
  /** C7 reveal/billing verdict: legacy | pending | charged | blocked | free | not_crossed. */
  caller_reveal_state?: string | null;
  /** Amount debited from the agent wallet at the buffer crossing (C7). */
  buffer_charge_cents?: number | null;
}

interface Lead {
  id: string;
  email_hash: string | null;
  phone_hash: string | null;
  source: string | null;
  status: string;
  assigned_agent_id: string | null;
  call_id: string | null;
  last_call_started_at: string | null;
  last_call_duration_seconds: number | null;
  disposition_outcome: string | null;
  annual_premium_cents: number | null;
  created_at: string;
}

interface Agent { id: string; membership_id?: string; user_name?: string; user_email?: string; }

interface FilterOption {
  id: string;
  name: string;
}

interface RecordingRow {
  id: string;
  call_id: string;
  storage_path: string;
  content_type: string;
  duration_seconds: number | null;
  created_at: string;
  call_display_code?: string | null;
  agent_id?: string | null;
  agent_name?: string | null;
}

const PAGE_SIZE = 10;

function formatDurationSec(sec: number | null) {
  if (sec === null || sec === undefined) return "\u2014";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function formatPremium(cents: number | null) {
  if (cents === null || cents === undefined) return "\u2014";
  return `$${(cents / 100).toFixed(2)}`;
}

function callBillingLabel(call: Call): {
  label: string;
  variant: "success" | "info" | "danger" | "warning" | "neutral";
} {
  switch (call.caller_reveal_state) {
    case "charged":
      return {
        label: call.buffer_charge_cents
          ? `Billable · ${formatPremium(call.buffer_charge_cents)}`
          : "Billable",
        variant: "success",
      };
    case "free":
      return { label: "Non-billable", variant: "info" };
    case "blocked":
      return { label: "Blocked — low balance", variant: "danger" };
    case "not_crossed":
      return { label: "Not crossed", variant: "neutral" };
    case "pending":
      return { label: "Pending", variant: "warning" };
    case "legacy":
      return { label: "Legacy", variant: "neutral" };
    default:
      return { label: "—", variant: "neutral" };
  }
}

/** Bytes for the <audio> element — `inline=1` serves `Content-Disposition: inline`. */
function recordingStreamUrl(recordingId: string): string {
  return `/api/v1/recordings/${recordingId}/download?inline=1`;
}

/** Bytes as a file — the default `attachment` disposition. */
function recordingDownloadUrl(recordingId: string): string {
  return `/api/v1/recordings/${recordingId}/download`;
}

function InlineRecordingPlayer({
  recording,
  onDelete,
}: {
  recording: RecordingRow;
  onDelete?: () => void;
}) {
  const url = recordingStreamUrl(recording.id);
  const downloadHref = recordingDownloadUrl(recording.id);
  const callLabel = recording.call_display_code ?? recording.call_id.slice(0, 8);

  return (
    <div className={styles.player}>
      <audio
        controls
        preload="metadata"
        src={url}
        aria-label={`Recording for call ${callLabel}`}
      />
      <div className={styles.playerMeta}>
        <span>{formatDuration(recording.duration_seconds)}</span>
        <div className="stack-h u-gap-6px u-justify-content-flex-end">
          <a
            href={downloadHref}
            className="btn btn-secondary btn-sm u-white-space-nowrap"
            download
          >
            Download
          </a>
          {onDelete && (
            <button
              type="button"
              className="btn btn-danger btn-sm u-white-space-nowrap"
              onClick={onDelete}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function CallsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── URL snapshot ─────────────────────────────────────────────────────
  // The URL is the canonical representation of what the user is looking at.
  // It is parsed ONCE per URL change into a plain snapshot so every piece of
  // URL-backed state reads from the same values.
  const urlQuery = searchParams.toString();
  const urlState = useMemo(() => readCallsUrlState(urlQuery), [urlQuery]);

  // The last query string this page AUTHORED. A URL change that does not
  // match it came from outside this component (browser back/forward, a
  // shared link opened in this tab, a manual edit of the address bar) and
  // must rebuild the page state instead of being overwritten by it.
  const authoredUrlRef = useRef<string | null>(null);

  // ── Active tab (single source of truth) ─────────────────────────────
  // The active tab lives in React state so a tab click can change it
  // without the URL writer racing it. It is re-synced from the URL whenever
  // the URL changes from OUTSIDE this component (sidebar link, proxy
  // redirect, browser back/forward) — see the URL sync block below.
  const [activeTab, setActiveTab] = useState<CallsTab>(urlState.tab);

  // ── Calls tab state ────────────────────────────────────────────────
  const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(urlState.q);
  const [debouncedQ, setDebouncedQ] = useState(urlState.q);
  const [page, setPage] = useState(urlState.page);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [sortBy, setSortBy] = useState("started_at");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [allFilters, setAllFilters] = useState<CallFilters>(urlState.filters);
  const [simulating, setSimulating] = useState(false);
  const [exporting, setExporting] = useState<"csv" | "xlsx" | null>(null);
  const [agentMap, setAgentMap] = useState<Record<string, string>>({});
  const [campaignMap, setCampaignMap] = useState<Record<string, string>>({});
  const [campaignOptions, setCampaignOptions] = useState<FilterOption[]>([]);
  const [accountOptions, setAccountOptions] = useState<FilterOption[]>([]);
  const [publisherOptions, setPublisherOptions] = useState<FilterOption[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [savedViews, setSavedViews] = useState<SavedCallView[]>([]);
  const [savedViewName, setSavedViewName] = useState("");

  // ── Leads tab state ─────────────────────────────────────────────────
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(true);
  const [leadsSearchInput, setLeadsSearchInput] = useState(urlState.lq);
  const [leadsDebouncedQ, setLeadsDebouncedQ] = useState(urlState.lq);
  const [leadsPage, setLeadsPage] = useState(urlState.lpage);
  const [leadsTotalPages, setLeadsTotalPages] = useState(1);
  const [leadsTotal, setLeadsTotal] = useState(0);
  const [leadsSortBy, setLeadsSortBy] = useState("created_at");
  const [leadsOrder, setLeadsOrder] = useState<"asc" | "desc">("desc");
  const [leadsStatusFilter, setLeadsStatusFilter] = useState(urlState.lstatus);
  const [leadsSourceFilter, setLeadsSourceFilter] = useState(urlState.lsource);
  const [leadsAgentFilter, setLeadsAgentFilter] = useState(urlState.lagent);
  const [leadsStartDate, setLeadsStartDate] = useState(urlState.lstart);
  const [leadsEndDate, setLeadsEndDate] = useState(urlState.lend);
  const [leadsSources, setLeadsSources] = useState<string[]>([]);
  const [leadsAgents, setLeadsAgents] = useState<Agent[]>([]);
  const [leadsAgentMap, setLeadsAgentMap] = useState<Record<string, string>>({});
  const [leadsExporting, setLeadsExporting] = useState<"csv" | "xlsx" | null>(null);

  // ── Recordings tab state ────────────────────────────────────────────
  const [recordings, setRecordings] = useState<RecordingRow[]>([]);
  const [recordingsLoading, setRecordingsLoading] = useState(true);
  const [recordingsSearchInput, setRecordingsSearchInput] = useState(urlState.rq);
  const [recordingsDebouncedQ, setRecordingsDebouncedQ] = useState(urlState.rq);
  const [recordingsPage, setRecordingsPage] = useState(urlState.rpage);
  const [recordingsTotalPages, setRecordingsTotalPages] = useState(1);
  const [recordingsTotal, setRecordingsTotal] = useState(0);
  const [recordingsSyncing, setRecordingsSyncing] = useState(false);

  // ── URL ⇄ state sync ────────────────────────────────────────────────
  // The page keeps its working state in React and mirrors the ACTIVE tab
  // into the URL through ONE writer (below). The URL can also change for
  // reasons this page did not author:
  //
  //   • browser back / forward
  //   • a shared link opened in this tab — a client-side navigation keeps
  //     the component mounted, so the state is NOT re-created
  //   • a manual edit of the address bar
  //
  // In those cases the React state is stale, and the writer would
  // immediately overwrite the URL the user is actually looking at. So every
  // URL-backed field is rebuilt from the URL during render (React's
  // "adjust state when an input changes" pattern) whenever the change was
  // NOT authored by this page.
  const [previousUrlQuery, setPreviousUrlQuery] = useState(urlQuery);
  if (!sameQuery(urlQuery, previousUrlQuery)) {
    const authored = authoredUrlRef.current;
    const authoredByUs = authored !== null && sameQuery(urlQuery, authored);
    setPreviousUrlQuery(urlQuery);

    if (!authoredByUs) {
      // EXTERNAL change: the URL is the source of truth, so every URL-backed
      // field is rebuilt from it. This is what makes a shared link, a
      // browser back/forward, or a manual address-bar edit actually restore
      // the requested view instead of being overwritten by the stale state.
      setActiveTab(urlState.tab);
      setSearchInput(urlState.q);
      setDebouncedQ(urlState.q);
      setPage(urlState.page);
      if (!sameCallFilters(urlState.filters, allFilters)) {
        setAllFilters(urlState.filters);
      }
      setLeadsSearchInput(urlState.lq);
      setLeadsDebouncedQ(urlState.lq);
      setLeadsPage(urlState.lpage);
      setLeadsStatusFilter(urlState.lstatus);
      setLeadsSourceFilter(urlState.lsource);
      setLeadsAgentFilter(urlState.lagent);
      setLeadsStartDate(urlState.lstart);
      setLeadsEndDate(urlState.lend);
      setRecordingsSearchInput(urlState.rq);
      setRecordingsDebouncedQ(urlState.rq);
      setRecordingsPage(urlState.rpage);
    }
  }

  // An inverted date range matches nothing. The table would silently render
  // an empty result set, so the range is validated up front instead.
  const callsDateProblem = dateRangeError(allFilters.from, allFilters.to);
  const leadsDateProblem = dateRangeError(leadsStartDate, leadsEndDate);

  // ── Shared data fetch (agents, campaigns) ───────────────────────────
  useEffect(() => {
    let cancelled = false;
    async function loadDirectories() {
      // Agencies and publishers are platform-admin / head directories. A
      // plain agent lacks those permissions; firing the requests produced
      // two 403 console errors on every Calls page load. Resolve the role
      // first and only load the directory lists the viewer may read.
      let canListDirectories = false;
      try {
        const meRes = await fetch("/api/v1/me");
        if (meRes.ok) {
          const meBody = await meRes.json();
          const admin = meBody.data?.user?.role === "admin";
          canListDirectories = admin || meBody.data?.isHead === true;
          if (!cancelled) setIsAdmin(admin);
        }
      } catch {
        /* fall back to no directory calls */
      }
      if (cancelled) return;
      fetch("/api/v1/agents?limit=100").then(async (r) => {
        if (!r.ok) return;
        const b = await r.json();
        const rows: Array<{ id: string; user_name?: string; user_email?: string; membership_id?: string }> = b.data ?? [];
        const m: Record<string, string> = {};
        for (const a of rows) if (a.id) m[a.id] = a.user_name || a.user_email || a.membership_id?.slice(0, 8) || a.id.slice(0, 8);
        if (cancelled) return;
        setAgentMap(m);
        // Also populate leads agent map
        const lm: Record<string, string> = {};
        for (const a of rows) if (a.id) lm[a.id] = a.user_name || a.user_email || a.membership_id?.slice(0, 8) || a.id.slice(0, 8);
        setLeadsAgentMap(lm);
        setLeadsAgents(rows);
      }).catch(() => {});
      fetch("/api/v1/campaigns?limit=100").then(async (r) => {
        if (!r.ok) return;
        const b = await r.json();
        const rows: Array<{ id: string; name?: string }> = b.data ?? [];
        const m: Record<string, string> = {};
        for (const c of rows) if (c.id) m[c.id] = c.name || c.id.slice(0, 8);
        if (cancelled) return;
        setCampaignMap(m);
        setCampaignOptions(
          rows
            .filter((c) => Boolean(c.id))
            .map((c) => ({ id: c.id, name: c.name || c.id.slice(0, 8) })),
        );
      }).catch(() => {});
      if (canListDirectories) {
        fetch("/api/v1/agencies").then(async (r) => {
          if (!r.ok) return;
          const b = await r.json();
          const rows: Array<{ id: string; name?: string }> = b.data ?? [];
          if (cancelled) return;
          setAccountOptions(
            rows
              .filter((agency) => Boolean(agency.id))
              .map((agency) => ({ id: agency.id, name: agency.name || agency.id.slice(0, 8) })),
          );
        }).catch(() => {});
        fetch("/api/v1/publishers").then(async (r) => {
          if (!r.ok) return;
          const b = await r.json();
          const rows: Array<{ id: string; name?: string }> = b.data ?? [];
          if (cancelled) return;
          setPublisherOptions(
            rows
              .filter((publisher) => Boolean(publisher.id))
              .map((publisher) => ({ id: publisher.id, name: publisher.name || publisher.id.slice(0, 8) })),
          );
        }).catch(() => {});
      }
      fetch("/api/v1/leads/sources").then(async (r) => {
        if (r.ok) {
          const b = await r.json();
          if (!cancelled) setLeadsSources(b.data ?? []);
        }
      }).catch(() => {});
    }
    void loadDirectories();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    try {
      setSavedViews(parseSavedViews(window.localStorage.getItem(SAVED_VIEWS_STORAGE_KEY)));
    } catch {
      setSavedViews([]);
    }
  }, []);

  // ── Calls fetch ─────────────────────────────────────────────────────
  const fetchCalls = useCallback(async () => {
    setLoading(true);
    // An inverted range matches nothing — do not ask the API, and do not
    // render a silent empty table. The inline message explains why.
    if (callsDateProblem) {
      setCalls([]);
      setTotalPages(1);
      setTotal(0);
      setLoading(false);
      return;
    }
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), sortBy, order });
    if (debouncedQ) params.set("q", debouncedQ);
    for (const [key, value] of Object.entries(serializeCallFilters(allFilters))) {
      params.set(key, value);
    }
    const res = await fetch(`/api/v1/calls?${params}`);
    if (res.ok) {
      const body = await res.json();
      setCalls(body.data);
      setTotalPages(body.pagination.totalPages);
      setTotal(body.pagination.total);
    }
    setLoading(false);
  }, [page, sortBy, order, debouncedQ, allFilters, callsDateProblem]);

  useEffect(() => { fetchCalls(); }, [fetchCalls]);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== debouncedQ) { setDebouncedQ(trimmed); setPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, debouncedQ]);

  function updateCallFilter(key: CallFilterKey, value: string) {
    setAllFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  function applyDatePreset(preset: Exclude<CallsDatePreset, "custom">) {
    const range = dateRangeForPreset(preset);
    setAllFilters((current) => ({ ...current, ...range }));
    setPage(1);
  }

  function clearCallFilters() {
    setAllFilters({ ...EMPTY_CALL_FILTERS });
    setPage(1);
  }

  function persistSavedViews(next: SavedCallView[]) {
    setSavedViews(next);
    try {
      window.localStorage.setItem(SAVED_VIEWS_STORAGE_KEY, serializeSavedViews(next));
    } catch {
      showToast("Saved view could not be stored in this browser", "error");
    }
  }

  function handleSaveView() {
    const name = savedViewName.trim();
    if (!name) return;
    persistSavedViews(upsertSavedView(savedViews, name, allFilters));
    setSavedViewName("");
    showToast(`Saved view “${name}”`, "success");
  }

  function handleApplySavedView(view: SavedCallView) {
    setAllFilters({ ...view.filters });
    setPage(1);
    showToast(`Applied saved view “${view.name}”`, "success");
  }

  function handleDeleteSavedView(view: SavedCallView) {
    persistSavedViews(removeSavedView(savedViews, view.name));
  }

  async function simulateCall() {
    setSimulating(true);
    try {
      const res = await fetch("/api/v1/routing/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: "+155****4567" }),
      });
      if (res.ok) {
        showToast("Test call created! Check the list below.", "success");
        fetchCalls();
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Simulation failed", "error");
      }
    } catch {
      showToast("Network error", "error");
    }
    setSimulating(false);
  }

  async function handleExport(format: "csv" | "xlsx") {
    if (exporting) return;
    setExporting(format);
    try {
      const params = new URLSearchParams();
      params.set("format", format);
      if (debouncedQ) params.set("q", debouncedQ);
      for (const [key, value] of Object.entries(serializeCallFilters(allFilters))) {
        params.set(key, value);
      }
      const res = await fetch(`/api/v1/calls/export?${params.toString()}`);
      if (!res.ok) {
        let msg = `Export failed (${res.status})`;
        try {
          const body = (await res.json()) as { message?: string };
          if (body?.message) msg = body.message;
        } catch {
          try {
            const t = await res.text();
            if (t) msg = t.slice(0, 300);
          } catch {}
        }
        showToast(msg, "error");
        return;
      }
      const ct = res.headers.get("Content-Type") ?? "";
      if (ct.includes("application/json")) {
        try {
          const j = (await res.clone().json()) as { message?: string; success?: boolean };
          if (j && j.success === false) {
            showToast(j.message ?? "Export failed", "error");
            return;
          }
        } catch {}
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const quoted = disposition.match(/filename="([^"]+)"/);
      const bare = disposition.match(/filename=([^;]+)/);
      const filename = quoted?.[1] ?? bare?.[1]?.trim().replace(/^"|"$/g, "") ?? `calls-export-${Date.now()}.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`${format.toUpperCase()} downloaded`, "success");
    } catch {
      showToast("Export failed - network error", "error");
    } finally {
      setExporting(null);
    }
  }

  function toggleSort(field: string) {
    if (sortBy === field) setOrder(order === "asc" ? "desc" : "asc");
    else { setSortBy(field); setOrder("desc"); }
  }

  const recordingByCallId = useMemo(() => {
    const map = new Map<string, RecordingRow>();
    for (const recording of recordings) map.set(recording.call_id, recording);
    return map;
  }, [recordings]);

  const callsColumns: Column<Call>[] = [
    { key: "started_at", header: "Started", sortable: true, nowrap: true, render: (c) => <span className="text-mono-sm">{c.started_at ? new Date(c.started_at).toLocaleString() : "\u2014"}</span> },
    { key: "id", header: "Call ID", nowrap: true, render: (c) => <Link href={`/dashboard/calls/${c.id}`} className="clickable" title={c.id}>{c.display_code ?? c.id.slice(0, 8)}</Link> },
    { key: "state", header: "State", sortable: true, render: (c) => <Badge variant={statusVariant(c.state)}>{c.state}</Badge> },
    { key: "from_hash", header: "Caller", render: (c) => c.caller_number ? (<span className="text-mono-sm u-font-weight-600">{c.caller_number}</span>) : (maskCallerNumber(c.caller_number_last4) ? (<span className="text-mono-sm text-muted" title="Caller ID is locked until the buffer crosses">{maskCallerNumber(c.caller_number_last4)}</span>) : (<span className="text-muted">Locked</span>)) },
    {
      key: "caller_reveal_state",
      header: "Billing",
      render: (c) => {
        const billing = callBillingLabel(c);
        return <Badge variant={billing.variant}>{billing.label}</Badge>;
      },
    },
    { key: "caller_state", header: "Caller State", render: (c) => c.caller_state ? <Badge variant="info">{c.caller_state}</Badge> : <span className="text-muted">—</span> },
    { key: "provider", header: "Provider", render: (c) => <span className="text-mono-sm">{c.provider}</span> },
    { key: "agent_id", header: "Agent", render: (c) => c.agent_id ? <span className="text-mono-sm" title={c.agent_id}>{agentMap[c.agent_id] ?? c.agent_id.slice(0, 8)}</span> : <span className="text-muted">—</span> },
    { key: "campaign_id", header: "Campaign", render: (c) => <span className="text-mono-sm" title={c.campaign_id}>{campaignMap[c.campaign_id] ?? c.campaign_id.slice(0, 8)}</span> },
    { key: "connected_at", header: "Connected", nowrap: true, render: (c) => <span className="text-mono-sm">{c.connected_at ? new Date(c.connected_at).toLocaleString() : "\u2014"}</span> },
    {
      key: "recording",
      header: "Recording",
      render: (c) => {
        const recording = recordingByCallId.get(c.id);
        return recording ? (
          <InlineRecordingPlayer recording={recording} />
        ) : (
          <span className={styles.noRecording}>No recording</span>
        );
      },
    },
  ];

  // ── Leads fetch ─────────────────────────────────────────────────────
  const fetchLeads = useCallback(async () => {
    setLeadsLoading(true);
    // Same rule as the calls range: an inverted range matches nothing, so
    // show the inline explanation instead of an empty table.
    if (leadsDateProblem) {
      setLeads([]);
      setLeadsTotalPages(1);
      setLeadsTotal(0);
      setLeadsLoading(false);
      return;
    }
    const params = new URLSearchParams({ page: String(leadsPage), limit: String(PAGE_SIZE), sortBy: leadsSortBy, order: leadsOrder });
    if (leadsDebouncedQ) params.set("search", leadsDebouncedQ);
    if (leadsStatusFilter) params.set("status", leadsStatusFilter);
    if (leadsSourceFilter) params.set("source", leadsSourceFilter);
    if (leadsAgentFilter) params.set("assignedAgentId", leadsAgentFilter);
    if (leadsStartDate) params.set("startDate", leadsStartDate);
    if (leadsEndDate) params.set("endDate", leadsEndDate);
    const res = await fetch(`/api/v1/leads?${params}`);
    if (res.ok) {
      const body = await res.json();
      setLeads(body.data);
      setLeadsTotalPages(body.pagination.totalPages);
      setLeadsTotal(body.pagination.total);
    }
    setLeadsLoading(false);
  }, [leadsPage, leadsSortBy, leadsOrder, leadsDebouncedQ, leadsStatusFilter, leadsSourceFilter, leadsAgentFilter, leadsStartDate, leadsEndDate, leadsDateProblem]);

  useEffect(() => { fetchLeads(); }, [fetchLeads]);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = leadsSearchInput.trim();
      if (trimmed !== leadsDebouncedQ) { setLeadsDebouncedQ(trimmed); setLeadsPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [leadsSearchInput, leadsDebouncedQ]);

  async function handleAssign(leadId: string, agentId: string) {
    try {
      const res = await fetch(`/api/v1/leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assigned_agent_id: agentId || null }),
      });
      if (res.ok) {
        fetchLeads();
        showToast("Lead assigned", "success");
      } else {
        const body = await res.json();
        showToast(body.message ?? "Failed to assign lead", "error");
      }
    } catch {
      showToast("Network error assigning lead", "error");
    }
  }

  async function handleClaim(leadId: string) {
    try {
      const res = await fetch(`/api/v1/leads/${leadId}/claim`, { method: "POST" });
      const body = await res.json().catch(() => ({} as { message?: string }));
      if (res.ok) {
        fetchLeads();
        showToast("Lead claimed — it's yours now", "success");
      } else {
        showToast(body.message ?? "Failed to claim lead", "error");
        fetchLeads();
      }
    } catch {
      showToast("Network error claiming lead", "error");
    }
  }

  async function handleLeadsExport(format: "csv" | "xlsx") {
    if (leadsExporting) return;
    setLeadsExporting(format);
    try {
      const params = new URLSearchParams();
      params.set("format", format);
      if (leadsDebouncedQ) params.set("search", leadsDebouncedQ);
      if (leadsStatusFilter) params.set("status", leadsStatusFilter);
      if (leadsSourceFilter) params.set("source", leadsSourceFilter);
      if (leadsAgentFilter) params.set("assignedAgentId", leadsAgentFilter);
      if (leadsStartDate) params.set("startDate", leadsStartDate);
      if (leadsEndDate) params.set("endDate", leadsEndDate);
      const res = await fetch(`/api/v1/leads/export?${params.toString()}`);
      if (!res.ok) {
        let msg = `Export failed (${res.status})`;
        try {
          const body = (await res.json()) as { message?: string };
          if (body?.message) msg = body.message;
        } catch {}
        showToast(msg, "error");
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `leads-export-${Date.now()}.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`${format.toUpperCase()} downloaded`, "success");
    } catch {
      showToast("Export failed - network error", "error");
    } finally {
      setLeadsExporting(null);
    }
  }

  const leadsColumns: Column<Lead>[] = [
    { key: "created_at", header: "Date", sortable: true, render: (l) => <time className="text-mono-sm">{new Date(l.created_at).toLocaleDateString()}</time> },
    { key: "email_hash", header: "Email", render: (l) => <Link href={`/dashboard/leads/${l.id}`} className="clickable">{l.email_hash?.slice(0, 16) ?? "\u2014"}</Link> },
    { key: "phone_hash", header: "Phone", render: (l) => <span className="text-mono-sm">{l.phone_hash?.slice(0, 12) ?? "\u2014"}</span> },
    { key: "source", header: "Source", sortable: true, render: (l) => <Badge variant="neutral">{l.source ?? "direct"}</Badge> },
    { key: "status", header: "Status", sortable: true, render: (l) => <Badge variant={statusVariant(l.status)}>{l.status}</Badge> },
    { key: "last_call_started_at", header: "Last Call", nowrap: true, render: (l) => <span className="text-mono-sm">{l.last_call_started_at ? new Date(l.last_call_started_at).toLocaleDateString() : "\u2014"}</span> },
    { key: "last_call_duration_seconds", header: "Duration", nowrap: true, render: (l) => <span className="text-mono-sm">{formatDurationSec(l.last_call_duration_seconds)}</span> },
    { key: "disposition_outcome", header: "Disposition", render: (l) => l.disposition_outcome ? <Badge variant={statusVariant(l.disposition_outcome)}>{l.disposition_outcome}</Badge> : <span className="text-muted">—</span> },
    { key: "annual_premium_cents", header: "Premium", render: (l) => <span className="text-mono-sm u-color-var-accent">{formatPremium(l.annual_premium_cents)}</span> },
    {
      key: "assigned_agent_id", header: "Assigned", className: "actions-cell",
      render: (l) => l.assigned_agent_id ? (
        <select className="select u-width-148px u-min-width-0" aria-label={`Assign lead ${l.id}`} value={l.assigned_agent_id ?? ""} onChange={(e) => handleAssign(l.id, e.target.value)}>
          <option value="">Unassigned</option>
          {leadsAgents.map((a) => <option key={a.id} value={a.id}>{leadsAgentMap[a.id] ?? a.membership_id?.slice(0, 8) ?? a.id.slice(0, 8)}</option>)}
        </select>
      ) : (
        <button className="btn btn-sm btn-primary u-white-space-nowrap" onClick={() => handleClaim(l.id)} title="Take this lead for yourself">
          Claim
        </button>
      ),
    },
    {
      key: "delete", header: "", className: "actions-cell",
      render: (l) => (
        <button className="btn btn-ghost btn-sm u-padding-6px-8px u-line-height-1" aria-label="Delete lead" title="Delete lead" onClick={async () => {
          if (!confirm("Delete this lead?")) return;
          try {
            const res = await fetch(`/api/v1/leads/${l.id}`, { method: "DELETE" });
            if (res.ok) {
              fetchLeads();
              showToast("Lead deleted", "success");
            } else {
              const body = await res.json().catch(() => ({}));
              showToast(body.message ?? "Failed to delete lead", "error");
            }
          } catch {
            showToast("Network error deleting lead", "error");
          }
        }}>×</button>
      ),
    },
  ];

  // ── Recordings fetch ────────────────────────────────────────────────
  const refreshRecordings = useCallback(async () => {
    setRecordingsLoading(true);
    try {
      const res = await fetch("/api/v1/recordings");
      if (res.ok) {
        const body = await res.json();
        setRecordings(body.data ?? []);
      }
    } catch {}
    setRecordingsLoading(false);
  }, []);

  useEffect(() => { refreshRecordings(); }, [refreshRecordings]);

  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = recordingsSearchInput.trim().toLowerCase();
      if (trimmed !== recordingsDebouncedQ) { setRecordingsDebouncedQ(trimmed); setRecordingsPage(1); }
    }, 300);
    return () => clearTimeout(t);
  }, [recordingsSearchInput, recordingsDebouncedQ]);

  // ── Single URL writer ────────────────────────────────────────────────
  // EXACTLY ONE effect may touch the query string. The old page had three
  // URL-writing effects (one per tab) and every one of them wrote its OWN
  // hard-coded `tab` value while listing `searchParams` in its dependency
  // array. Every `router.replace()` therefore re-triggered all three, and
  // they ping-ponged forever (leads -> recordings -> leads -> ...).
  //
  // The active tab is React state that mirrors the `tab` query param: it is
  // seeded from the URL, re-synced whenever the URL changes from outside
  // this component (sidebar link, proxy redirect, back/forward) and updated
  // by the tab triggers. Only the ACTIVE tab's namespaced params are ever
  // written, so the query string converges instead of oscillating.
  useEffect(() => {
    const current = searchParams.toString();
    const managed = managedQueryFor(activeTab, {
      q: debouncedQ,
      ...allFilters,
      page,
      lq: leadsDebouncedQ,
      lstatus: leadsStatusFilter,
      lsource: leadsSourceFilter,
      lagent: leadsAgentFilter,
      lstart: leadsStartDate,
      lend: leadsEndDate,
      lpage: leadsPage,
      rq: recordingsDebouncedQ,
      rpage: recordingsPage,
    });
    const qs = buildQuery(current, managed);
    if (sameQuery(qs, current)) return;
    // Remember what THIS page wrote. The URL sync block uses it to tell an
    // authored change (no state rebuild needed) from an external one
    // (back/forward, shared link, manual edit — the state must be rebuilt).
    authoredUrlRef.current = qs;
    router.replace(`?${qs}`, { scroll: false });
  }, [
    activeTab,
    debouncedQ,
    allFilters,
    page,
    leadsDebouncedQ,
    leadsStatusFilter,
    leadsSourceFilter,
    leadsAgentFilter,
    leadsStartDate,
    leadsEndDate,
    leadsPage,
    recordingsDebouncedQ,
    recordingsPage,
    router,
    searchParams,
  ]);

  async function syncFromRetreaver() {
    setRecordingsSyncing(true);
    try {
      const res = await fetch("/api/v1/recordings/sync-from-retreaver", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(body.message ?? "Sync complete", "success");
        refreshRecordings();
      } else {
        showToast(body.message ?? "Sync failed", "error");
      }
    } catch {
      showToast("Network error syncing recordings", "error");
    } finally {
      setRecordingsSyncing(false);
    }
  }

  const recordingsFiltered = useMemo(() => {
    if (!recordingsDebouncedQ) return recordings;
    const q = recordingsDebouncedQ;
    return recordings.filter((r) =>
      r.call_id.toLowerCase().includes(q) ||
      (r.call_display_code ?? "").toLowerCase().includes(q) ||
      (r.agent_name ?? "").toLowerCase().includes(q) ||
      r.content_type.toLowerCase().includes(q) ||
      r.storage_path.toLowerCase().includes(q)
    );
  }, [recordings, recordingsDebouncedQ]);

  const recordingsTotalPagesMemo = Math.max(1, Math.ceil(recordingsFiltered.length / PAGE_SIZE));
  const recordingsPaginated = useMemo(() => {
    const start = (recordingsPage - 1) * PAGE_SIZE;
    return recordingsFiltered.slice(start, start + PAGE_SIZE);
  }, [recordingsFiltered, recordingsPage]);

  useEffect(() => {
    if (recordingsPage > recordingsTotalPagesMemo) setRecordingsPage(1);
  }, [recordingsTotalPagesMemo, recordingsPage]);

  async function handleDeleteRecording(id: string) {
    if (!confirm("Are you sure you want to delete this recording?")) return;
    try {
      const res = await fetch(`/api/v1/recordings/${id}`, { method: "DELETE" });
      if (res.ok) {
        setRecordings((prev) => prev.filter((r) => r.id !== id));
        showToast("Recording deleted", "success");
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to delete recording", "error");
      }
    } catch {
      showToast("Failed to delete recording", "error");
    }
  }

  const recordingsColumns: Column<RecordingRow>[] = [
    { key: "call_id", header: "Call", render: (r) => <Link href={`/dashboard/calls/${r.call_id}`} className="text-mono-sm clickable" title={r.call_id}>{r.call_display_code ?? r.call_id.slice(0, 8)}</Link> },
    { key: "agent_name", header: "Agent", render: (r) => <span className="text-mono-sm">{r.agent_name ?? "—"}</span> },
    { key: "content_type", header: "Type", render: (r) => <Badge variant="info">{r.content_type}</Badge> },
    { key: "duration_seconds", header: "Duration", render: (r) => <span className="text-mono-sm">{formatDuration(r.duration_seconds)}</span> },
    { key: "created_at", header: "Date", render: (r) => <span className="text-mono-sm">{new Date(r.created_at).toLocaleString()}</span> },
    {
      key: "player",
      header: "Playback",
      render: (r) => (
        <InlineRecordingPlayer
          recording={r}
          onDelete={() => handleDeleteRecording(r.id)}
        />
      ),
    },
  ];

  // ── Render ──────────────────────────────────────────────────────────
  const activeDatePreset = datePresetForFilters(allFilters);

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Operations"
        title="Calls"
        description="All calls, leads and recordings in one place. Use the tabs to switch views."
        actions={
          <>
            <button className="btn btn-ghost btn-sm u-min-width-72px u-justify-content-center" onClick={() => handleExport("csv")} disabled={exporting !== null}>{exporting === "csv" ? "Exporting CSV..." : "Export CSV"}</button>
            <button className="btn btn-ghost btn-sm u-min-width-72px u-justify-content-center" onClick={() => handleExport("xlsx")} disabled={exporting !== null}>{exporting === "xlsx" ? "Exporting Excel..." : "Export Excel"}</button>
            {isAdmin && (
              <button className="btn btn-secondary btn-sm u-white-space-nowrap" onClick={simulateCall} disabled={simulating}>{simulating ? "Simulating..." : "Simulate Call"}</button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          // The tab trigger NEVER writes the URL itself: it only updates the
          // React state. The single URL writer effect above serialises the
          // new tab (and only the new tab's params) into the query string.
          setActiveTab(v as CallsTab);
          setPage(1);
          setLeadsPage(1);
          setRecordingsPage(1);
        }}
      >
        <TabTrigger value="all">All Calls <span className={styles.tabCount}>{total}</span></TabTrigger>
        <TabTrigger value="leads">Leads <span className={styles.tabCount}>{leadsTotal}</span></TabTrigger>
        <TabTrigger value="recordings">Recordings <span className={styles.tabCount}>{recordingsFiltered.length}</span></TabTrigger>

        <TabContent value="all">
          <FilterBar collapsible sheetTitle="Calls filters">
            <input className="input u-min-width-200px" type="search" aria-label="Search calls" placeholder="Search calls..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
            <span className="filter-bar__meta">{total} total</span>
            <div className={styles.filterGrid}>
              <div className={`${styles.filterGroup} ${styles.dateGroup}`}>
                <span className={styles.filterGroupLabel}>Date</span>
                <div className={styles.dateControls}>
                  <div className={styles.presetControls}>
                    <FilterButton
                      type="button"
                      aria-label="Last 7 days"
                      aria-pressed={activeDatePreset === "7d"}
                      active={activeDatePreset === "7d"}
                      onClick={() => applyDatePreset("7d")}
                    >
                      7d
                    </FilterButton>
                    <FilterButton
                      type="button"
                      aria-label="Last 30 days"
                      aria-pressed={activeDatePreset === "30d"}
                      active={activeDatePreset === "30d"}
                      onClick={() => applyDatePreset("30d")}
                    >
                      30d
                    </FilterButton>
                    <FilterButton
                      type="button"
                      aria-label="Last 90 days"
                      aria-pressed={activeDatePreset === "90d"}
                      active={activeDatePreset === "90d"}
                      onClick={() => applyDatePreset("90d")}
                    >
                      90d
                    </FilterButton>
                    <details className={styles.customDate}>
                      <summary
                        className={`filter-button${activeDatePreset === "custom" && (allFilters.from || allFilters.to) ? " filter-button--active" : ""}`}
                        aria-label="Custom date range"
                      >
                        Custom ▾
                      </summary>
                      <div className={styles.customDatePanel}>
                        <label className={styles.dateField}>
                          <span>From</span>
                          <input
                            className="input"
                            type="date"
                            aria-label="Filter from date"
                            value={allFilters.from}
                            onChange={(e) => updateCallFilter("from", e.target.value)}
                          />
                        </label>
                        <label className={styles.dateField}>
                          <span>To</span>
                          <input
                            className="input"
                            type="date"
                            aria-label="Filter to date"
                            value={allFilters.to}
                            onChange={(e) => updateCallFilter("to", e.target.value)}
                          />
                        </label>
                      </div>
                    </details>
                  </div>
                  {callsDateProblem && (
                    <p className={styles.dateRangeError} role="alert">
                      {callsDateProblem}
                    </p>
                  )}
                </div>
              </div>

              <div className={`${styles.filterGroup} ${styles.callerGroup}`}>
                <span className={styles.filterGroupLabel}>Caller ID</span>
                <input
                  aria-label="Caller ID"
                  className="input"
                  type="search"
                  value={allFilters.caller}
                  onChange={(e) => updateCallFilter("caller", e.target.value)}
                />
              </div>

              <div className={`${styles.filterGroup} ${styles.savedViewsGroup}`}>
                <span className={styles.filterGroupLabel}>Saved views</span>
                <details className={styles.savedViews}>
                  <summary>
                    <span>Saved views</span>
                    <span aria-label={`${savedViews.length} saved views`}>{savedViews.length}</span>
                  </summary>
                  <div className={styles.savedViewsPanel}>
                    {savedViews.length === 0 ? (
                      <p className={styles.savedViewEmpty}>No saved views yet.</p>
                    ) : (
                      <ul className={styles.savedViewsList}>
                        {savedViews.map((view) => (
                          <li key={view.name} className={styles.savedViewRow}>
                            <button
                              type="button"
                              className={`btn btn-ghost btn-sm ${styles.savedViewName}`}
                              onClick={() => handleApplySavedView(view)}
                              aria-label={`Apply saved view ${view.name}`}
                            >
                              {view.name}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => handleDeleteSavedView(view)}
                              aria-label={`Delete saved view ${view.name}`}
                            >
                              Delete
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      className={styles.savedViewForm}
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSaveView();
                      }}
                    >
                      <span>Save current filters</span>
                      <input
                        aria-label="Saved view name"
                        className="input"
                        value={savedViewName}
                        onChange={(e) => setSavedViewName(e.target.value)}
                        placeholder="View name"
                      />
                      <button type="submit" className="btn btn-secondary btn-sm u-justify-content-center">
                        Save view
                      </button>
                    </form>
                  </div>
                </details>
              </div>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>Campaign</span>
                <select
                  className="select"
                  value={allFilters.campaign}
                  onChange={(e) => updateCallFilter("campaign", e.target.value)}
                >
                  <option value="">All campaigns</option>
                  {campaignOptions.map((campaign) => (
                    <option key={campaign.id} value={campaign.id}>{campaign.name}</option>
                  ))}
                </select>
              </label>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>Agent</span>
                <select
                  className="select"
                  value={allFilters.agent}
                  onChange={(e) => updateCallFilter("agent", e.target.value)}
                >
                  <option value="">All agents</option>
                  {leadsAgents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {leadsAgentMap[agent.id] ?? agent.membership_id?.slice(0, 8) ?? agent.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>Account</span>
                <select
                  className="select"
                  value={allFilters.account}
                  onChange={(e) => updateCallFilter("account", e.target.value)}
                >
                  <option value="">All accounts</option>
                  {accountOptions.map((account) => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </select>
              </label>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>Publisher</span>
                <select
                  className="select"
                  value={allFilters.publisher}
                  onChange={(e) => updateCallFilter("publisher", e.target.value)}
                >
                  <option value="">All publishers</option>
                  {publisherOptions.map((publisher) => (
                    <option key={publisher.id} value={publisher.id}>{publisher.name}</option>
                  ))}
                </select>
              </label>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>Converted</span>
                <select
                  className="select"
                  value={allFilters.converted}
                  onChange={(e) => updateCallFilter("converted", e.target.value)}
                >
                  <option value="">All</option>
                  <option value="true">Converted</option>
                  <option value="false">Not converted</option>
                </select>
              </label>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>Buffer crossed</span>
                <select
                  className="select"
                  value={allFilters.buffer}
                  onChange={(e) => updateCallFilter("buffer", e.target.value)}
                >
                  <option value="">All</option>
                  <option value="crossed">Crossed</option>
                  <option value="not_crossed">Not crossed</option>
                </select>
              </label>

              <label className={`${styles.filterGroup} ${styles.optionGroup}`}>
                <span className={styles.filterGroupLabel}>State</span>
                <select
                  className="select"
                  value={allFilters.state}
                  onChange={(e) => updateCallFilter("state", e.target.value)}
                >
                  <option value="">All states</option>
                  <option value="received">Received</option>
                  <option value="validating">Validating</option>
                  <option value="routing">Routing</option>
                  <option value="ringing">Ringing</option>
                  <option value="accepted">Accepted</option>
                  <option value="connecting">Connecting</option>
                  <option value="connected">Connected</option>
                  <option value="ended">Ended</option>
                  <option value="failed">Failed</option>
                  <option value="missed">Missed</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="disputed">Disputed</option>
                </select>
              </label>

              <div className={`${styles.filterGroup} ${styles.actionGroup}`}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm u-white-space-nowrap"
                  onClick={clearCallFilters}
                >
                  Clear
                </button>
              </div>
            </div>
          </FilterBar>
          <div className={styles.table}>
            <DataTable
                columns={callsColumns}
                data={calls}
                loading={loading}
                emptyMessage="No calls found. Try adjusting filters or simulate a test call."
                emptyTitle="No calls found"
                emptyIcon={<Phone size={22} strokeWidth={2} />}
                emptyAction={isAdmin ? { label: "Simulate a test call", onClick: () => void simulateCall() } : undefined}
                page={page}
                totalPages={totalPages}
                total={total}
                onPageChange={setPage}
                sortBy={sortBy}
                order={order}
                onSort={toggleSort}
              />
          </div>
        </TabContent>

        <TabContent value="leads">
          <FilterBar
            collapsible
            sheetTitle="Lead filters"
            meta={`${leadsTotal} total`}
            actions={
              <>
                <button className="btn btn-ghost btn-sm u-min-width-72px u-justify-content-center" onClick={() => handleLeadsExport("csv")} disabled={leadsExporting !== null}>{leadsExporting === "csv" ? "Exporting..." : "CSV"}</button>
                <button className="btn btn-ghost btn-sm u-min-width-72px u-justify-content-center" onClick={() => handleLeadsExport("xlsx")} disabled={leadsExporting !== null}>{leadsExporting === "xlsx" ? "Exporting..." : "Excel"}</button>
              </>
            }
          >
            <input className="input u-min-width-200px" type="search" aria-label="Search leads" placeholder="Search leads..." value={leadsSearchInput} onChange={(e) => setLeadsSearchInput(e.target.value)} />
            <select className="select u-max-width-160px" aria-label="Lead status" value={leadsStatusFilter} onChange={(e) => { setLeadsStatusFilter(e.target.value); setLeadsPage(1); }}>
              <option value="">All statuses</option>
              <option value="new">New</option>
              <option value="contacted">Contacted</option>
              <option value="qualified">Qualified</option>
              <option value="converted">Converted</option>
              <option value="lost">Lost</option>
              <option value="disqualified">Disqualified</option>
            </select>
            <select className="select u-max-width-160px" aria-label="Lead source" value={leadsSourceFilter} onChange={(e) => { setLeadsSourceFilter(e.target.value); setLeadsPage(1); }}>
              <option value="">All sources</option>
              {leadsSources.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="select u-max-width-160px" aria-label="Lead agent" value={leadsAgentFilter} onChange={(e) => { setLeadsAgentFilter(e.target.value); setLeadsPage(1); }}>
              <option value="">All agents</option>
              {leadsAgents.map((a) => <option key={a.id} value={a.id}>{leadsAgentMap[a.id] ?? a.membership_id?.slice(0, 8) ?? a.id.slice(0, 8)}</option>)}
            </select>
          </FilterBar>
          {leadsDateProblem && (
            <p className={styles.dateRangeError} role="alert">
              {leadsDateProblem}
            </p>
          )}
          <DataTable
              columns={leadsColumns}
              data={leads}
              loading={leadsLoading}
              emptyMessage="No leads found."
              emptyTitle="No leads found"
              emptyIcon={<Users size={22} strokeWidth={2} />}
              page={leadsPage}
              totalPages={leadsTotalPages}
              total={leadsTotal}
              onPageChange={setLeadsPage}
              sortBy={leadsSortBy}
              order={leadsOrder}
              onSort={(field) => {
                if (leadsSortBy === field) setLeadsOrder(leadsOrder === "asc" ? "desc" : "asc");
                else { setLeadsSortBy(field); setLeadsOrder("desc"); }
              }}
            />
        </TabContent>

        <TabContent value="recordings">
          <FilterBar
            collapsible
            sheetTitle="Recording filters"
            meta={`${recordingsFiltered.length} total`}
            actions={
              <button className="btn btn-secondary btn-sm u-white-space-nowrap" onClick={syncFromRetreaver} disabled={recordingsSyncing} title="Pull Retreaver-hosted recordings for linked calls">
                {recordingsSyncing ? "Syncing…" : "Sync from Retreaver"}
              </button>
            }
          >
            <input className="input u-min-width-220px" type="search" aria-label="Search recordings" placeholder="Search by call or type..." value={recordingsSearchInput} onChange={(e) => setRecordingsSearchInput(e.target.value)} />
          </FilterBar>
          {recordings.length === 0 ? (
            <EmptyState
              icon={<Disc size={22} strokeWidth={2} />}
              title="No recordings found"
              message="Recordings appear here once calls are recorded. Press Sync from Retreaver to pull hosted recordings."
              action={{ label: recordingsSyncing ? "Syncing…" : "Sync from Retreaver", onClick: () => void syncFromRetreaver() }}
            >
              <div className="u-font-size-var-text-xs u-color-var-muted u-margin-top-var-space-3 u-text-align-left u-max-width-640px">
                <strong>Checklist if recordings should exist:</strong>
                <ol className="u-margin-top-6px u-padding-left-18px u-line-height-1-6">
                  <li>Admin &rarr; Campaigns &rarr; edit campaign &rarr; <code>Record calls: ON</code></li>
                  <li>Telnyx Portal &rarr; Connections &rarr; your SIP Connection &rarr; <b>Record calls</b> = <b>ON</b> (Connections &rarr; Edit &rarr; Call Recording)</li>
                  <li>Retreaver-hosted calls: press <b>Sync from Retreaver</b> above to pull their recordings in</li>
                  <li><code>APP_BASE_URL</code> is your public ngrok URL so <code>recording.saved</code> reaches your server</li>
                </ol>
              </div>
            </EmptyState>
          ) : recordingsFiltered.length === 0 ? (
            <EmptyState
              compact
              icon={<Disc size={22} strokeWidth={2} />}
              title="No recordings match"
              message={`No recordings match “${recordingsDebouncedQ}”.`}
              action={{ label: "Clear search", onClick: () => setRecordingsSearchInput("") }}
            />
          ) : (
            <div className={styles.table}>
              <DataTable
                  columns={recordingsColumns}
                  data={recordingsPaginated}
                  loading={recordingsLoading}
                  emptyMessage="No recordings"
                  emptyTitle="No recordings"
                  page={recordingsPage}
                  totalPages={recordingsTotalPagesMemo}
                  total={recordingsFiltered.length}
                  onPageChange={setRecordingsPage}
                  sortBy="created_at"
                  order="desc"
                  onSort={() => {}}
                />
            </div>
          )}
        </TabContent>
      </Tabs>
    </div>
  );
}

export default function CallsPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-width-200px" /></div>}>
      <CallsInner />
    </Suspense>
  );
}
