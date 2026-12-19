"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AGENT_360_TABS,
  AGENT_360_TYPE_OPTIONS,
  EMPTY_AGENT360_FILTERS,
  type Agent360Filters,
  type Agent360Tab,
} from "@/domain/agent-360";
import Agent360AccessLogsPanel from "./agent-360-access-logs-panel";
import Agent360CallsPanel from "./agent-360-calls-panel";
import Agent360CompliancePanel from "./agent-360-compliance-panel";
import Agent360FilterBar from "./agent-360-filter-bar";
import Agent360Overview from "./agent-360-overview";
import Agent360PaymentsPanel from "./agent-360-payments-panel";
import Agent360WebhooksPanel from "./agent-360-webhooks-panel";
import {
  AGENT_360_TAB_LABELS,
  agent360TabUrl,
  focusAgent360Tab,
  markAgent360TabVisited,
  nextAgent360Tab,
  parseAgent360Tab,
  shouldMountAgent360Panel,
} from "./agent-360-view";

function isListTab(tab: Agent360Tab): tab is "calls" | "payments" | "access-logs" | "webhooks" {
  return tab === "calls" || tab === "payments" || tab === "access-logs" || tab === "webhooks";
}

/**
 * The six-tab Agent 360 shell.
 *
 *  - exact tab ids: overview, calls, payments, access-logs, webhooks, compliance;
 *  - the selected tab is stored in `?tab=` (refresh and Back preserve it);
 *  - an unknown `?tab=` falls back to `overview`;
 *  - the same keyboard tab pattern as the log centre (Arrow/Home/End);
 *  - Overview is the only editable tab (the profile forms live there); the
 *    other five tabs are read-only.
 */
export default function Agent360Dashboard({ agentId }: { agentId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const initialTab = parseAgent360Tab(searchParams.get("tab"));
  const [activeTab, setActiveTab] = useState<Agent360Tab>(initialTab);
  const [visited, setVisited] = useState<Agent360Tab[]>([initialTab]);
  const [filters, setFilters] = useState<Agent360Filters>(EMPTY_AGENT360_FILTERS);

  useEffect(() => {
    const tab = parseAgent360Tab(searchParams.get("tab"));
    setActiveTab(tab);
    setVisited((current) => markAgent360TabVisited(current, tab));
  }, [queryString, searchParams]);

  function selectTab(tab: Agent360Tab) {
    setActiveTab(tab);
    setVisited((current) => markAgent360TabVisited(current, tab));
    setFilters((current) => {
      const typeStillValid =
        current.type !== "" &&
        AGENT_360_TYPE_OPTIONS[tab].some((option) => option.value === current.type);
      return {
        ...current,
        type: typeStillValid ? current.type : "",
        ip: tab === "access-logs" || tab === "webhooks" ? current.ip : "",
        direction: tab === "payments" ? current.direction : "",
      };
    });
    router.replace(agent360TabUrl(queryString, tab), { scroll: false });
  }

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, current: Agent360Tab) {
    const next = nextAgent360Tab(current, event.key);
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    focusAgent360Tab(next);
  }

  function updateFilter<K extends keyof Agent360Filters>(key: K, value: Agent360Filters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="dashboard-page cc-page">
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> ADMIN / AGENT 360</p>
          <h1 className="u-margin-8px-0-0">Agent 360</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-max-width-640px">
            What this agent did, where they did it, what it cost and what evidence exists — read from the canonical
            evidence readers, with risk signals derived at read time and never stored.
          </p>
        </div>
        <Link href="/dashboard/agents" className="btn btn-secondary">Back to agents</Link>
      </div>

      <div className="cc-tabs">
        <div className="tabs" role="tablist" aria-label="Agent 360 views">
          {AGENT_360_TABS.map((tab) => (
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
              {AGENT_360_TAB_LABELS[tab]}
            </button>
          ))}
        </div>

        {isListTab(activeTab) ? (
          <div className="u-margin-top-var-space-3">
            <Agent360FilterBar
              tab={activeTab}
              filters={filters}
              onChange={updateFilter}
              onClear={() => setFilters(EMPTY_AGENT360_FILTERS)}
            />
          </div>
        ) : null}

        <div
          role="tabpanel"
          id="overview-panel"
          aria-labelledby="overview-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "overview"}
          tabIndex={0}
        >
          {shouldMountAgent360Panel(visited, "overview") ? (
            <Agent360Overview agentId={agentId} />
          ) : null}
        </div>

        <div
          role="tabpanel"
          id="calls-panel"
          aria-labelledby="calls-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "calls"}
          tabIndex={0}
        >
          {shouldMountAgent360Panel(visited, "calls") ? (
            <Agent360CallsPanel agentId={agentId} filters={filters} />
          ) : null}
        </div>

        <div
          role="tabpanel"
          id="payments-panel"
          aria-labelledby="payments-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "payments"}
          tabIndex={0}
        >
          {shouldMountAgent360Panel(visited, "payments") ? (
            <Agent360PaymentsPanel agentId={agentId} filters={filters} />
          ) : null}
        </div>

        <div
          role="tabpanel"
          id="access-logs-panel"
          aria-labelledby="access-logs-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "access-logs"}
          tabIndex={0}
        >
          {shouldMountAgent360Panel(visited, "access-logs") ? (
            <Agent360AccessLogsPanel agentId={agentId} filters={filters} />
          ) : null}
        </div>

        <div
          role="tabpanel"
          id="webhooks-panel"
          aria-labelledby="webhooks-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "webhooks"}
          tabIndex={0}
        >
          {shouldMountAgent360Panel(visited, "webhooks") ? (
            <Agent360WebhooksPanel agentId={agentId} filters={filters} />
          ) : null}
        </div>

        <div
          role="tabpanel"
          id="compliance-panel"
          aria-labelledby="compliance-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "compliance"}
          tabIndex={0}
        >
          {shouldMountAgent360Panel(visited, "compliance") ? (
            <Agent360CompliancePanel agentId={agentId} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
