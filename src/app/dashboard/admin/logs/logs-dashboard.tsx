"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  EMPTY_LOG_FILTERS,
  LOG_TABS,
  type LogFilters,
  type LogTab,
  type LogTypeOption,
} from "@/domain/logs";
import {
  loadAgencyOptions,
  loadAgentOptions,
  type AgencyOption,
  type AgentOption,
} from "../payments/directory-options";
import AccessPanel from "./access-panel";
import CallsPanel from "./calls-panel";
import LogFilterBar from "./log-filter-bar";
import PaymentsPanel from "./payments-panel";
import StoragePanel from "./storage-panel";
import WebhooksPanel from "./webhooks-panel";

export const LOG_TAB_LABELS: Record<LogTab, string> = {
  access: "Access",
  webhooks: "Webhooks",
  payments: "Payments",
  calls: "Calls",
};

export function parseLogsTab(value: string | null): LogTab {
  return LOG_TABS.includes(value as LogTab) ? (value as LogTab) : "access";
}

export function nextLogsTab(current: LogTab, key: string): LogTab | null {
  const index = LOG_TABS.indexOf(current);
  if (key === "ArrowRight") return LOG_TABS[(index + 1) % LOG_TABS.length];
  if (key === "ArrowLeft") return LOG_TABS[(index - 1 + LOG_TABS.length) % LOG_TABS.length];
  if (key === "Home") return LOG_TABS[0];
  if (key === "End") return LOG_TABS[LOG_TABS.length - 1];
  return null;
}

export function focusLogsTab(
  tab: LogTab,
  focus: (id: string) => void = (id) => document.getElementById(id)?.focus(),
): void {
  focus(`${tab}-tab`);
}

export function markLogsTabVisited(
  visited: readonly LogTab[],
  tab: LogTab,
): LogTab[] {
  return visited.includes(tab) ? (visited as LogTab[]) : [...visited, tab];
}

export function shouldMountLogsPanel(
  visited: readonly LogTab[],
  tab: LogTab,
): boolean {
  return visited.includes(tab);
}

interface LogsDashboardProps {
  typeOptions: Record<LogTab, LogTypeOption[]>;
}

function logsTabUrl(currentQuery: string, tab: LogTab): string {
  const params = new URLSearchParams(currentQuery);
  if (tab === "access") params.delete("tab");
  else params.set("tab", tab);
  const query = params.toString();
  return query ? `?${query}` : window.location.pathname;
}

export default function LogsDashboard({ typeOptions }: LogsDashboardProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const initialTab = parseLogsTab(searchParams.get("tab"));
  const [activeTab, setActiveTab] = useState<LogTab>(initialTab);
  const [visited, setVisited] = useState<LogTab[]>([initialTab]);
  const [filters, setFilters] = useState<LogFilters>(EMPTY_LOG_FILTERS);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);

  useEffect(() => {
    const tab = parseLogsTab(searchParams.get("tab"));
    setActiveTab(tab);
    setVisited((current) => markLogsTabVisited(current, tab));
  }, [queryString, searchParams]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDirectories() {
      try {
        const [agentList, agencyList] = await Promise.all([
          loadAgentOptions(controller.signal),
          loadAgencyOptions(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setAgents(agentList);
        setAgencies(agencyList);
      } catch {
        // Direct identifiers can still be pasted if the directory is unavailable.
      }
    }
    void loadDirectories();
    return () => controller.abort();
  }, []);

  function selectTab(tab: LogTab) {
    setActiveTab(tab);
    setVisited((current) => markLogsTabVisited(current, tab));
    setFilters((current) => {
      const typeStillValid = current.type
        && typeOptions[tab].some((option) => option.value === current.type);
      return {
        ...current,
        type: typeStillValid ? current.type : "",
        ip: tab === "calls" ? "" : current.ip,
        // The payment mode belongs to the Payments tab only. Carrying it to
        // another tab would send a filter the API rejects.
        mode: tab === "payments" ? current.mode : "",
      };
    });
    router.replace(logsTabUrl(queryString, tab), { scroll: false });
  }

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, current: LogTab) {
    const next = nextLogsTab(current, event.key);
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    focusLogsTab(next);
  }

  function updateFilter<K extends keyof LogFilters>(key: K, value: LogFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="dashboard-page cc-page cc-logs-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ADMIN / EVIDENCE</p>
          <h1 className="u-margin-8px-0-0">Logs</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-max-width-680px">
            Platform access, webhook delivery, checkout and call evidence in one place. Exports follow the filters and are capped at 5,000 rows.
          </p>
        </div>
        <Link href="/dashboard/admin" className="btn btn-secondary">Back to Admin</Link>
      </div>

      <div className="cc-tabs">
        <div className="tabs" role="tablist" aria-label="Log evidence views">
          {LOG_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`${tab}-tab`}
              aria-selected={activeTab === tab}
              aria-controls={`${tab}-panel`}
              tabIndex={activeTab === tab ? 0 : -1}
              className={`tab-trigger${activeTab === tab ? " tab-trigger--active" : ""}`}
              onClick={() => selectTab(tab)}
              onKeyDown={(event) => moveTab(event, tab)}
            >
              {LOG_TAB_LABELS[tab]}
            </button>
          ))}
        </div>

        <div className="u-margin-top-var-space-3">
          <LogFilterBar
            tab={activeTab}
            filters={filters}
            typeOptions={typeOptions[activeTab]}
            agents={agents}
            agencies={agencies}
            onChange={updateFilter}
            onClear={() => setFilters(EMPTY_LOG_FILTERS)}
          />
        </div>

        <div
          role="tabpanel"
          id="access-panel"
          aria-labelledby="access-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "access"}
          tabIndex={0}
        >
          {shouldMountLogsPanel(visited, "access") ? <AccessPanel filters={filters} /> : null}
        </div>

        <div
          role="tabpanel"
          id="webhooks-panel"
          aria-labelledby="webhooks-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "webhooks"}
          tabIndex={0}
        >
          {shouldMountLogsPanel(visited, "webhooks") ? <WebhooksPanel filters={filters} /> : null}
        </div>

        <div
          role="tabpanel"
          id="payments-panel"
          aria-labelledby="payments-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "payments"}
          tabIndex={0}
        >
          {shouldMountLogsPanel(visited, "payments") ? <PaymentsPanel filters={filters} /> : null}
        </div>

        <div
          role="tabpanel"
          id="calls-panel"
          aria-labelledby="calls-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "calls"}
          tabIndex={0}
        >
          {shouldMountLogsPanel(visited, "calls") ? <CallsPanel filters={filters} /> : null}
        </div>
      </div>

      <StoragePanel />
    </div>
  );
}
