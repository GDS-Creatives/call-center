export const LOG_TABS = ["access", "webhooks", "payments", "calls"] as const;
export type LogTab = (typeof LOG_TABS)[number];

export const LOG_PAGE_SIZE = 25;

export interface LogFilters {
  agent_id: string;
  agency_id: string;
  from: string;
  to: string;
  ip: string;
  type: string;
  /** Payments only: "" = the canonical finance default (live). */
  mode: string;
}

export const EMPTY_LOG_FILTERS: LogFilters = {
  agent_id: "",
  agency_id: "",
  from: "",
  to: "",
  ip: "",
  type: "",
  mode: "",
};

export interface LogTypeOption {
  value: string;
  label: string;
}
