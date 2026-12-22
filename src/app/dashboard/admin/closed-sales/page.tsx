"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Megaphone, Trash2, Trophy } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import ErrorState from "@/components/error-state";
import Skeleton from "@/components/skeleton";
import { showToast } from "@/lib/use-toast";
import { CARRIERS, POLICY_TYPES } from "@/domain/closed-sale";

interface AgentOption {
  id: string;
  name: string;
  showcase_opt_in: boolean;
}

interface ShowcaseAgentRow {
  id: string;
  first_name: string;
  last_name: string | null;
}

interface ShowcaseSaleRow {
  id: string;
  display_name: string;
  source: "agent" | "showcase_agent";
  policy_type: string;
  carrier: string;
  announcement: string;
}

interface ShowcaseOverview {
  agents: AgentOption[];
  showcase_agents: ShowcaseAgentRow[];
  sales: ShowcaseSaleRow[];
}

interface LeaderboardEntry {
  agent_id: string;
  name: string;
  closed_count: number;
}

interface FeedEntry {
  id: string;
  announcement: string;
}

const SUBJECT_PLACEHOLDER = "";

function PolicyAndCarrierFields({
  idPrefix,
  policyType,
  carrier,
  onPolicyType,
  onCarrier,
}: {
  idPrefix: string;
  policyType: string;
  carrier: string;
  onPolicyType: (value: string) => void;
  onCarrier: (value: string) => void;
}) {
  return (
    <>
      <div className="form-group">
        <label className="form-label" htmlFor={`${idPrefix}-policy`}>
          Policy type
        </label>
        <select
          id={`${idPrefix}-policy`}
          className="select"
          value={policyType}
          onChange={(e) => onPolicyType(e.target.value)}
          required
        >
          {POLICY_TYPES.map((p) => (
            <option key={p.code} value={p.code}>
              {p.code} — {p.label}
            </option>
          ))}
        </select>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor={`${idPrefix}-carrier`}>
          Carrier
        </label>
        <select
          id={`${idPrefix}-carrier`}
          className="select"
          value={carrier}
          onChange={(e) => onCarrier(e.target.value)}
          required
        >
          {CARRIERS.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

/**
 * F6/F7 — admin Closed Sales + marketing showcase. Real closed sales and
 * showcase entries are separate sets: showcase rows never count toward the
 * leaderboard, conversion or money, and every public line is built from the
 * three structured fields through the shared formatter.
 */
export default function AdminClosedSalesPage() {
  const [overview, setOverview] = useState<ShowcaseOverview | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [recordAgentId, setRecordAgentId] = useState("");
  const [recordPolicy, setRecordPolicy] = useState<string>(POLICY_TYPES[0].code);
  const [recordCarrier, setRecordCarrier] = useState<string>(CARRIERS[0].code);
  const [recording, setRecording] = useState(false);

  const [newFirstName, setNewFirstName] = useState("");
  const [newLastName, setNewLastName] = useState("");
  const [creatingAgent, setCreatingAgent] = useState(false);

  const [saleSubject, setSaleSubject] = useState(SUBJECT_PLACEHOLDER);
  const [salePolicy, setSalePolicy] = useState<string>(POLICY_TYPES[0].code);
  const [saleCarrier, setSaleCarrier] = useState<string>(CARRIERS[0].code);
  const [addingSale, setAddingSale] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [showRes, salesRes] = await Promise.all([
          fetch("/api/v1/showcase"),
          fetch("/api/v1/closed-sales"),
        ]);
        if (!showRes.ok) {
          if (active) setError("Unable to load the showcase right now.");
          return;
        }
        const showBody = await showRes.json();
        const salesBody = salesRes.ok ? await salesRes.json() : null;
        if (!active) return;
        const data = showBody?.data;
        const nextOverview: ShowcaseOverview = {
          agents: Array.isArray(data?.agents) ? data.agents : [],
          showcase_agents: Array.isArray(data?.showcase_agents) ? data.showcase_agents : [],
          sales: Array.isArray(data?.sales) ? data.sales : [],
        };
        setOverview(nextOverview);
        setRecordAgentId((prev) => prev || nextOverview.agents[0]?.id || "");
        setSaleSubject((prev) => {
          if (prev) return prev;
          const firstShowcase = nextOverview.showcase_agents[0];
          if (firstShowcase) return `persona:${firstShowcase.id}`;
          const firstAgent = nextOverview.agents[0];
          return firstAgent ? `agent:${firstAgent.id}` : "";
        });
        setLeaderboard(Array.isArray(salesBody?.data?.leaderboard) ? salesBody.data.leaderboard : []);
        setFeed(Array.isArray(salesBody?.data?.feed) ? salesBody.data.feed : []);
      } catch {
        if (active) setError("Unable to load the showcase right now.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function recordSale(e: FormEvent) {
    e.preventDefault();
    if (recording || !recordAgentId) return;
    setRecording(true);
    try {
      const res = await fetch("/api/v1/closed-sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent_id: recordAgentId,
          policy_type: recordPolicy,
          carrier: recordCarrier,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.message ?? "Could not record the closed sale", "error");
        return;
      }
      showToast(body?.data?.announcement ?? "Closed sale recorded", "success");
      setReloadKey((k) => k + 1);
    } catch {
      showToast("Network error recording the closed sale", "error");
    } finally {
      setRecording(false);
    }
  }

  async function createShowcaseAgent(e: FormEvent) {
    e.preventDefault();
    if (creatingAgent || !newFirstName.trim()) return;
    setCreatingAgent(true);
    try {
      const res = await fetch("/api/v1/showcase/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: newFirstName.trim(),
          ...(newLastName.trim() ? { last_name: newLastName.trim() } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.message ?? "Could not create the showcase agent", "error");
        return;
      }
      setNewFirstName("");
      setNewLastName("");
      showToast("Showcase agent created", "success");
      setReloadKey((k) => k + 1);
    } catch {
      showToast("Network error creating the showcase agent", "error");
    } finally {
      setCreatingAgent(false);
    }
  }

  async function addShowcaseSale(e: FormEvent) {
    e.preventDefault();
    if (addingSale || !saleSubject) return;
    const [kind, id] = saleSubject.split(":");
    if (!id || (kind !== "persona" && kind !== "agent")) return;
    setAddingSale(true);
    try {
      const payload =
        kind === "persona"
          ? { showcase_agent_id: id, policy_type: salePolicy, carrier: saleCarrier }
          : { agent_id: id, policy_type: salePolicy, carrier: saleCarrier };
      const res = await fetch("/api/v1/showcase/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.message ?? "Could not add the showcase sale", "error");
        return;
      }
      showToast(body?.data?.announcement ?? "Showcase sale added", "success");
      setReloadKey((k) => k + 1);
    } catch {
      showToast("Network error adding the showcase sale", "error");
    } finally {
      setAddingSale(false);
    }
  }

  async function removeShowcaseSale(id: string) {
    if (removingId) return;
    setRemovingId(id);
    try {
      const res = await fetch(`/api/v1/showcase/sales/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast(body?.message ?? "Could not remove the showcase sale", "error");
        return;
      }
      showToast("Showcase sale removed", "success");
      setReloadKey((k) => k + 1);
    } catch {
      showToast("Network error removing the showcase sale", "error");
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Admin · Operations"
        title="Closed Sales"
        description="Record real closed sales, manage the marketing showcase, and review the leaderboard. Showcase entries never count as real sales."
        actions={
          <Link href="/dashboard/closed-sales" className="btn btn-sm btn-ghost">
            View leaderboard
          </Link>
        }
      />

      {loading ? (
        <div className="stack u-gap-var-space-3">
          <Skeleton variant="card" />
          <Skeleton variant="table-row" count={4} />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : overview ? (
        <>
          <div className="closed-sale-two-col">
            <section className="card closed-sale-card" aria-label="Record a closed sale">
              <SectionHeader
                title="Record a closed sale"
                description="Adds a real Closed Sale for the chosen agent — the same record as the lead status path. It never moves money."
                eyebrow="Real sales"
              />
              {overview.agents.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Trophy size={22} aria-hidden />}
                  title="No agents available"
                  message="Add an agent before recording a closed sale."
                />
              ) : (
                <form className="closed-sale-form" onSubmit={recordSale}>
                  <div className="form-group">
                    <label className="form-label" htmlFor="record-agent">
                      Agent
                    </label>
                    <select
                      id="record-agent"
                      className="select"
                      value={recordAgentId}
                      onChange={(e) => setRecordAgentId(e.target.value)}
                      required
                    >
                      {overview.agents.map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <PolicyAndCarrierFields
                    idPrefix="record"
                    policyType={recordPolicy}
                    carrier={recordCarrier}
                    onPolicyType={setRecordPolicy}
                    onCarrier={setRecordCarrier}
                  />
                  <div className="closed-sale-form__actions">
                    <button type="submit" className="btn btn-sm" disabled={recording} aria-busy={recording}>
                      {recording ? "Recording…" : "Record closed sale"}
                    </button>
                  </div>
                </form>
              )}
              <p className="closed-sale-note">
                Announcements use first name, policy type and carrier only: “John closed an FE policy with AP”.
              </p>
            </section>

            <section className="card closed-sale-card" aria-label="Closed sales leaderboard">
              <SectionHeader
                title="Leaderboard"
                description="Real closed sales only — ranked by count, ties broken by name. No timestamps."
                eyebrow="Real sales"
              />
              {leaderboard.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Trophy size={22} aria-hidden />}
                  title="No closed sales yet"
                  message="Real closed sales will appear on the leaderboard here."
                />
              ) : (
                <div className="data-table-wrap">
                  <table className="data-table closed-sale-table" aria-label="Closed sales leaderboard">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Agent</th>
                        <th className="u-text-align-right">Closed sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.map((row, index) => (
                        <tr key={row.agent_id}>
                          <td className="text-mono-sm">{index + 1}</td>
                          <td>{row.name}</td>
                          <td className="text-mono-sm u-text-align-right">{row.closed_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="card closed-sale-card" aria-label="Marketing showcase">
            <SectionHeader
              title="Marketing showcase"
              description="Showcase agents and showcase sales are marketing records. They are kept separate, excluded from the leaderboard, conversion and money, and only real agents who opt in appear on the public sign-up page."
              eyebrow="Showcase — marketing only"
            />

            <div className="closed-sale-two-col">
              <div className="closed-sale-stack">
                <SectionHeader as="h3" title="Showcase agents" description="Admin-created personas for showcase sales." />
                <form className="closed-sale-form" onSubmit={createShowcaseAgent}>
                  <div className="form-group">
                    <label className="form-label" htmlFor="showcase-first-name">
                      First name
                    </label>
                    <input
                      id="showcase-first-name"
                      className="input"
                      value={newFirstName}
                      onChange={(e) => setNewFirstName(e.target.value)}
                      maxLength={40}
                      required
                      placeholder="Jordan"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="showcase-last-name">
                      Last name <span className="text-muted">(optional)</span>
                    </label>
                    <input
                      id="showcase-last-name"
                      className="input"
                      value={newLastName}
                      onChange={(e) => setNewLastName(e.target.value)}
                      maxLength={40}
                      placeholder="Taylor"
                    />
                  </div>
                  <div className="closed-sale-form__actions">
                    <button type="submit" className="btn btn-sm" disabled={creatingAgent} aria-busy={creatingAgent}>
                      {creatingAgent ? "Creating…" : "Create showcase agent"}
                    </button>
                  </div>
                </form>
                {overview.showcase_agents.length === 0 ? (
                  <p className="closed-sale-note">No showcase agents yet.</p>
                ) : (
                  <ul className="closed-sale-chip-list" role="list">
                    {overview.showcase_agents.map((agent) => (
                      <li key={agent.id}>
                        <Badge variant="purple">
                          {agent.first_name}{agent.last_name ? ` ${agent.last_name}` : ""}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="closed-sale-stack">
                <SectionHeader as="h3" title="Add showcase sale" description="Structured fields only — no free text reaches the public page." />
                <form className="closed-sale-form" onSubmit={addShowcaseSale}>
                  <div className="form-group">
                    <label className="form-label" htmlFor="showcase-sale-subject">
                      Showcase for
                    </label>
                    <select
                      id="showcase-sale-subject"
                      className="select"
                      value={saleSubject}
                      onChange={(e) => setSaleSubject(e.target.value)}
                      required
                    >
                      {overview.showcase_agents.length > 0 && (
                        <optgroup label="Showcase agents">
                          {overview.showcase_agents.map((agent) => (
                            <option key={agent.id} value={`persona:${agent.id}`}>
                              {agent.first_name}{agent.last_name ? ` ${agent.last_name}` : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {overview.agents.length > 0 && (
                        <optgroup label="Real agents (public only after opt-in)">
                          {overview.agents.map((agent) => (
                            <option key={agent.id} value={`agent:${agent.id}`}>
                              {agent.name} — {agent.showcase_opt_in ? "opted in" : "not opted in"}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                  <PolicyAndCarrierFields
                    idPrefix="showcase-sale"
                    policyType={salePolicy}
                    carrier={saleCarrier}
                    onPolicyType={setSalePolicy}
                    onCarrier={setSaleCarrier}
                  />
                  <div className="closed-sale-form__actions">
                    <button type="submit" className="btn btn-sm" disabled={addingSale || !saleSubject} aria-busy={addingSale}>
                      {addingSale ? "Adding…" : "Add showcase sale"}
                    </button>
                  </div>
                </form>
                <p className="closed-sale-note">
                  A showcase sale for a real agent is only projected publicly if that agent has opted in.
                </p>
              </div>
            </div>

            <div className="closed-sale-two-col">
              <div className="closed-sale-stack">
                <SectionHeader as="h3" title="Showcase sales" description="Marketing entries — not counted as real closed sales." />
                {overview.sales.length === 0 ? (
                  <p className="closed-sale-note">No showcase sales yet.</p>
                ) : (
                  <div className="data-table-wrap">
                    <table className="data-table" aria-label="Showcase sales">
                      <thead>
                        <tr>
                          <th>Announcement</th>
                          <th>Set</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.sales.map((sale) => (
                          <tr key={sale.id}>
                            <td>{sale.announcement || "—"}</td>
                            <td>
                              <Badge variant="neutral">
                                {sale.source === "showcase_agent" ? "Showcase agent" : "Real agent"}
                              </Badge>
                            </td>
                            <td className="u-text-align-right">
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost btn-danger"
                                onClick={() => removeShowcaseSale(sale.id)}
                                disabled={removingId === sale.id}
                                aria-label={`Remove showcase sale: ${sale.announcement}`}
                              >
                                <Trash2 size={14} aria-hidden />
                                {removingId === sale.id ? "Removing…" : "Remove"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="closed-sale-stack">
                <SectionHeader as="h3" title="Real agent opt-in status" description="Opt-in is controlled by each agent in Closed Sales; admin cannot opt a real agent in." />
                {overview.agents.length === 0 ? (
                  <p className="closed-sale-note">No real agents found.</p>
                ) : (
                  <ul className="closed-sale-optin-list" role="list">
                    {overview.agents.map((agent) => (
                      <li key={agent.id} className="closed-sale-optin-list__row">
                        <span>{agent.name}</span>
                        <Badge variant={agent.showcase_opt_in ? "success" : "neutral"} dot>
                          {agent.showcase_opt_in ? "Opted in" : "Not opted in"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="closed-sale-stack">
              <SectionHeader as="h3" title="Live announcements" description="Exactly-once feed rows — first name, policy type and carrier only." />
              {feed.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Megaphone size={22} aria-hidden />}
                  title="No announcements yet"
                  message="Announcements will appear here when sales are recorded."
                />
              ) : (
                <ul className="closed-sale-feed" role="list">
                  {feed.map((entry) => (
                    <li key={entry.id} className="closed-sale-feed__item">
                      <Megaphone size={15} aria-hidden className="closed-sale-feed__icon" />
                      <span>{entry.announcement}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
