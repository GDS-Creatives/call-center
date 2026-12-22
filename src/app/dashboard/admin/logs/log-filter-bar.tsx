"use client";

import type { LogFilters, LogTab, LogTypeOption } from "@/domain/logs";
import type { AgencyOption, AgentOption } from "../payments/directory-options";
import { buildLogsExportUrl } from "./log-query";
import { FilterBar } from "@/components/ui/filter-bar";

interface LogFilterBarProps {
  tab: LogTab;
  filters: LogFilters;
  typeOptions: LogTypeOption[];
  agents: AgentOption[];
  agencies: AgencyOption[];
  onChange: <K extends keyof LogFilters>(key: K, value: LogFilters[K]) => void;
  onClear: () => void;
}

function agentLabel(agent: AgentOption): string {
  return agent.user_name?.trim()
    || agent.user_email?.trim()
    || agent.display_code?.trim()
    || agent.id.slice(0, 8);
}

function agencyLabel(agency: AgencyOption): string {
  return agency.name?.trim()
    || agency.slug?.trim()
    || agency.display_code?.trim()
    || agency.id.slice(0, 8);
}

export default function LogFilterBar({
  tab,
  filters,
  typeOptions,
  agents,
  agencies,
  onChange,
  onClear,
}: LogFilterBarProps) {
  const hasFilters = Boolean(
    filters.agent_id
    || filters.agency_id
    || filters.from
    || filters.to
    || filters.ip
    || filters.type
    || filters.mode,
  );

  return (
    <div role="region" aria-label="Log filters">
      <FilterBar
        meta="up to 5,000 rows"
        actions={
          <>
            {hasFilters ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
                Clear
              </button>
            ) : null}
            <a className="btn btn-secondary btn-sm" href={buildLogsExportUrl(tab, filters, "csv")}>CSV</a>
            <a className="btn btn-secondary btn-sm" href={buildLogsExportUrl(tab, filters, "xlsx")}>XLSX</a>
          </>
        }
      >
        <div className="filter-bar__primary">
          <label className="filter-field" htmlFor="logs-agent">
            <span className="form-label u-margin-0">Agent</span>
            <select
              id="logs-agent"
              className="select"
              value={filters.agent_id}
              onChange={(event) => onChange("agent_id", event.target.value)}
            >
              <option value="">All agents</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>
              ))}
            </select>
          </label>

          <label className="filter-field" htmlFor="logs-account">
            <span className="form-label u-margin-0">Account</span>
            <select
              id="logs-account"
              className="select"
              value={filters.agency_id}
              onChange={(event) => onChange("agency_id", event.target.value)}
            >
              <option value="">All accounts</option>
              {agencies.map((agency) => (
                <option key={agency.id} value={agency.id}>{agencyLabel(agency)}</option>
              ))}
            </select>
          </label>

          <label className="filter-field" htmlFor="logs-from">
            <span className="form-label u-margin-0">Date from</span>
            <input
              id="logs-from"
              className="input"
              type="date"
              value={filters.from}
              onChange={(event) => onChange("from", event.target.value)}
            />
          </label>

          <label className="filter-field" htmlFor="logs-to">
            <span className="form-label u-margin-0">Date to</span>
            <input
              id="logs-to"
              className="input"
              type="date"
              value={filters.to}
              onChange={(event) => onChange("to", event.target.value)}
            />
          </label>

          <label className="filter-field" htmlFor="logs-ip">
            <span className="form-label u-margin-0">IP</span>
            <input
              id="logs-ip"
              className="input"
              type="text"
              inputMode="numeric"
              placeholder={tab === "calls" ? "Not stored for calls" : "IP address"}
              value={tab === "calls" ? "" : filters.ip}
              disabled={tab === "calls"}
              title={tab === "calls" ? "Calls do not store an IP address" : "Filter by exact IP address"}
              onChange={(event) => onChange("ip", event.target.value)}
            />
          </label>

          <label className="filter-field" htmlFor="logs-type">
            <span className="form-label u-margin-0">Type</span>
            <select
              id="logs-type"
              className="select"
              value={filters.type}
              onChange={(event) => onChange("type", event.target.value)}
            >
              <option value="">All types</option>
              {typeOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>

          {tab === "payments" ? (
            <label className="filter-field" htmlFor="logs-mode">
              <span className="form-label u-margin-0">Mode</span>
              <select
                id="logs-mode"
                className="select"
                value={filters.mode}
                onChange={(event) => onChange("mode", event.target.value)}
              >
                <option value="">Live (default)</option>
                <option value="test">Test only</option>
                <option value="all">Live and test</option>
              </select>
            </label>
          ) : null}
        </div>
      </FilterBar>
    </div>
  );
}
