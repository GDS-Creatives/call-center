"use client";

import type { Agent360Filters, Agent360Tab } from "@/domain/agent-360";
import { AGENT_360_TYPE_OPTIONS } from "@/domain/agent-360";
import { AGENT_360_TAB_LABELS } from "./agent-360-view";
import { FilterBar } from "@/components/ui/filter-bar";

type ListTab = Extract<Agent360Tab, "calls" | "payments" | "access-logs" | "webhooks">;

interface Agent360FilterBarProps {
  tab: ListTab;
  filters: Agent360Filters;
  onChange: <K extends keyof Agent360Filters>(key: K, value: Agent360Filters[K]) => void;
  onClear: () => void;
}

/**
 * One filter bar for the four evidence tabs. It only renders filters the
 * selected tab actually supports, and the URL builder mirrors that rule so a
 * filter the API would reject is never sent.
 */
export default function Agent360FilterBar({
  tab,
  filters,
  onChange,
  onClear,
}: Agent360FilterBarProps) {
  const hasFilters = Boolean(
    filters.from || filters.to || filters.type || filters.ip || filters.direction,
  );
  const supportsIp = tab === "access-logs" || tab === "webhooks";
  const typeOptions = AGENT_360_TYPE_OPTIONS[tab];

  return (
    <div role="region" aria-label="Agent 360 filters">
      <FilterBar
        meta={`${AGENT_360_TAB_LABELS[tab]} · up to 5,000 rows per export`}
        actions={
          hasFilters ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
              Clear
            </button>
          ) : undefined
        }
      >
        <div className="filter-bar__primary">
          <label className="filter-field" htmlFor="agent-360-from">
            <span className="form-label u-margin-0">Date from</span>
            <input
              id="agent-360-from"
              className="input"
              type="date"
              value={filters.from}
              onChange={(event) => onChange("from", event.target.value)}
            />
          </label>

          <label className="filter-field" htmlFor="agent-360-to">
            <span className="form-label u-margin-0">Date to</span>
            <input
              id="agent-360-to"
              className="input"
              type="date"
              value={filters.to}
              onChange={(event) => onChange("to", event.target.value)}
            />
          </label>

          <label className="filter-field" htmlFor="agent-360-type">
            <span className="form-label u-margin-0">Type</span>
            <select
              id="agent-360-type"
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

          {supportsIp ? (
            <label className="filter-field" htmlFor="agent-360-ip">
              <span className="form-label u-margin-0">IP</span>
              <input
                id="agent-360-ip"
                className="input"
                type="text"
                inputMode="numeric"
                placeholder="IP address"
                value={filters.ip}
                onChange={(event) => onChange("ip", event.target.value)}
              />
            </label>
          ) : null}

          {tab === "payments" ? (
            <label className="filter-field" htmlFor="agent-360-direction">
              <span className="form-label u-margin-0">Direction</span>
              <select
                id="agent-360-direction"
                className="select"
                value={filters.direction}
                onChange={(event) => onChange("direction", event.target.value)}
              >
                <option value="">Both</option>
                <option value="in">Money in</option>
                <option value="out">Money out</option>
              </select>
            </label>
          ) : null}
        </div>
      </FilterBar>
    </div>
  );
}
