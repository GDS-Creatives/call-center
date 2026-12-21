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
          <label className="form-label u-margin-0" htmlFor="logs-agent">Agent</label>
        <select
          id="logs-agent"
          className="input u-max-width-180px"
          value={filters.agent_id}
          onChange={(event) => onChange("agent_id", event.target.value)}
        >
          <option value="">All agents</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>
          ))}
        </select>

        <label className="form-label u-margin-0" htmlFor="logs-account">Account</label>
        <select
          id="logs-account"
          className="input u-max-width-180px"
          value={filters.agency_id}
          onChange={(event) => onChange("agency_id", event.target.value)}
        >
          <option value="">All accounts</option>
          {agencies.map((agency) => (
            <option key={agency.id} value={agency.id}>{agencyLabel(agency)}</option>
          ))}
        </select>

        <label className="form-label u-margin-0" htmlFor="logs-from">Date from</label>
        <input
          id="logs-from"
          className="input u-max-width-180px"
          type="date"
          value={filters.from}
          onChange={(event) => onChange("from", event.target.value)}
        />

        <label className="form-label u-margin-0" htmlFor="logs-to">Date to</label>
        <input
          id="logs-to"
          className="input u-max-width-180px"
          type="date"
          value={filters.to}
          onChange={(event) => onChange("to", event.target.value)}
        />

        <label className="form-label u-margin-0" htmlFor="logs-ip">IP</label>
        <input
          id="logs-ip"
          className="input u-max-width-180px"
          type="text"
          inputMode="numeric"
          placeholder={tab === "calls" ? "Not stored for calls" : "IP address"}
          value={tab === "calls" ? "" : filters.ip}
          disabled={tab === "calls"}
          title={tab === "calls" ? "Calls do not store an IP address" : "Filter by exact IP address"}
          onChange={(event) => onChange("ip", event.target.value)}
        />

        <label className="form-label u-margin-0" htmlFor="logs-type">Type</label>
        <select
          id="logs-type"
          className="input u-max-width-180px"
          value={filters.type}
          onChange={(event) => onChange("type", event.target.value)}
        >
          <option value="">All types</option>
          {typeOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>

          {tab === "payments" ? (
            <>
              <label className="form-label u-margin-0" htmlFor="logs-mode">Mode</label>
              <select
                id="logs-mode"
                className="input u-max-width-180px"
                value={filters.mode}
                onChange={(event) => onChange("mode", event.target.value)}
              >
                <option value="">Live (default)</option>
                <option value="test">Test only</option>
                <option value="all">Live and test</option>
              </select>
            </>
          ) : null}
        </div>
      </FilterBar>
    </div>
  );
}
