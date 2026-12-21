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
          <label className="form-label u-margin-0" htmlFor="agent-360-from">Date from</label>
        <input
          id="agent-360-from"
          className="input u-max-width-180px"
          type="date"
          value={filters.from}
          onChange={(event) => onChange("from", event.target.value)}
        />

        <label className="form-label u-margin-0" htmlFor="agent-360-to">Date to</label>
        <input
          id="agent-360-to"
          className="input u-max-width-180px"
          type="date"
          value={filters.to}
          onChange={(event) => onChange("to", event.target.value)}
        />

        <label className="form-label u-margin-0" htmlFor="agent-360-type">Type</label>
        <select
          id="agent-360-type"
          className="input u-max-width-180px"
          value={filters.type}
          onChange={(event) => onChange("type", event.target.value)}
        >
          <option value="">All types</option>
          {typeOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>

        {supportsIp ? (
          <>
            <label className="form-label u-margin-0" htmlFor="agent-360-ip">IP</label>
            <input
              id="agent-360-ip"
              className="input u-max-width-180px"
              type="text"
              inputMode="numeric"
              placeholder="IP address"
              value={filters.ip}
              onChange={(event) => onChange("ip", event.target.value)}
            />
          </>
        ) : null}

          {tab === "payments" ? (
            <>
              <label className="form-label u-margin-0" htmlFor="agent-360-direction">Direction</label>
              <select
                id="agent-360-direction"
                className="input u-max-width-140px"
                value={filters.direction}
                onChange={(event) => onChange("direction", event.target.value)}
              >
                <option value="">Both</option>
                <option value="in">Money in</option>
                <option value="out">Money out</option>
              </select>
            </>
          ) : null}
        </div>
      </FilterBar>
    </div>
  );
}
