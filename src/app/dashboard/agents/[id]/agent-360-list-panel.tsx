"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Agent360Filters, Agent360Tab } from "@/domain/agent-360";
import Agent360ExportButtons from "./agent-360-export-buttons";
import { buildAgent360ListUrl } from "./agent-360-view";

export interface Agent360Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Agent360ListRenderState {
  rows: Array<Record<string, unknown>>;
  pagination: Agent360Pagination;
  data: Record<string, unknown>;
  page: number;
  setPage: (page: number) => void;
}

interface Agent360ListPanelProps {
  agentId: string;
  tab: "calls" | "payments" | "access-logs" | "webhooks";
  filters: Agent360Filters;
  title: string;
  description: string;
  emptyMessage: string;
  children: (state: Agent360ListRenderState) => ReactNode;
}

/**
 * Shared fetch/pagination shell for the four canonical list tabs. The tab's
 * own table component renders inside it from the canonical API response; no
 * total or money figure is recomputed here.
 */
export default function Agent360ListPanel({
  agentId,
  tab,
  filters,
  title,
  description,
  emptyMessage,
  children,
}: Agent360ListPanelProps) {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [pagination, setPagination] = useState<Agent360Pagination>({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  });
  const [data, setData] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const listUrl = buildAgent360ListUrl(agentId, tab, filters, page);

  useEffect(() => {
    setPage(1);
  }, [filters]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(listUrl, { signal: controller.signal, cache: "no-store" });
        const body = (await response.json().catch(() => null)) as {
          message?: string;
          data?: Record<string, unknown>;
        } | null;
        if (!response.ok) {
          throw new Error(body?.message ?? "The Agent 360 evidence could not be loaded.");
        }
        if (controller.signal.aborted) return;
        const payload = (body?.data ?? {}) as Record<string, unknown>;
        const nextRows = Array.isArray(payload.rows)
          ? (payload.rows as Array<Record<string, unknown>>)
          : [];
        const nextPagination = (payload.pagination ?? null) as Agent360Pagination | null;
        setRows(nextRows);
        setData(payload);
        setPagination({
          page: nextPagination?.page ?? page,
          limit: nextPagination?.limit ?? 25,
          total: nextPagination?.total ?? nextRows.length,
          totalPages: Math.max(1, nextPagination?.totalPages ?? 1),
        });
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error ? loadError.message : "Network error loading Agent 360.",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [listUrl, page]);

  return (
    <section className="card card--spacious u-padding-18px" aria-labelledby={`agent-360-${tab}-title`}>
      <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap">
        <div>
          <h2 id={`agent-360-${tab}-title`} className="settings-card-title u-font-size-var-text-sm">
            {title}
          </h2>
          <p className="settings-card-sub">{description}</p>
        </div>
        <Agent360ExportButtons agentId={agentId} tab={tab} filters={filters} />
      </div>

      {error ? (
        <div className="empty-state" role="alert">
          <p><strong>Agent 360 evidence could not be loaded</strong></p>
          <p>{error}</p>
        </div>
      ) : loading && rows.length === 0 ? (
        <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3" aria-busy="true">
          <div className="skeleton skeleton-text" />
          <div className="skeleton skeleton-text" />
          <div className="skeleton skeleton-text" />
        </div>
      ) : (
        <div className="u-overflow-x-auto u-margin-top-var-space-3">
          {children({ rows, pagination, data, page, setPage })}
        </div>
      )}
    </section>
  );
}
