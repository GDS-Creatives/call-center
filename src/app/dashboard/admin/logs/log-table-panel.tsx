"use client";

import { useEffect, useMemo, useState } from "react";
import DataTable, { type Column } from "@/components/data-table";
import EmptyState from "@/components/empty-state";
import type { LogFilters, LogTab } from "@/domain/logs";
import { buildLogsListUrl } from "./log-query";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, ScrollText } from "lucide-react";

export interface LogTableRow extends Record<string, unknown> {
  id: string;
}

interface LogTablePanelProps {
  tab: LogTab;
  filters: LogFilters;
  columns: Column<LogTableRow>[];
  title: string;
  description: string;
  emptyMessage: string;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export default function LogTablePanel({
  tab,
  filters,
  columns,
  title,
  description,
  emptyMessage,
}: LogTablePanelProps) {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<LogTableRow[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const listUrl = useMemo(() => buildLogsListUrl(tab, filters, page), [tab, filters, page]);

  useEffect(() => {
    setPage(1);
  }, [filters]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(listUrl, { signal: controller.signal });
        const body = await response.json().catch(() => null) as {
          message?: string;
          data?: LogTableRow[];
          pagination?: Pagination;
        } | null;
        if (!response.ok) {
          throw new Error(body?.message ?? "The log rows could not be loaded.");
        }
        if (controller.signal.aborted) return;
        setRows(Array.isArray(body?.data) ? body.data : []);
        setPagination({
          page: body?.pagination?.page ?? page,
          limit: body?.pagination?.limit ?? 25,
          total: body?.pagination?.total ?? body?.data?.length ?? 0,
          totalPages: Math.max(1, body?.pagination?.totalPages ?? 1),
        });
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(loadError instanceof Error ? loadError.message : "Network error loading logs.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [listUrl, page, reloadToken]);

  return (
    <section className="card" aria-label={title}>
      <SectionHeader
        as="h3"
        title={title}
        description={description}
        actions={<Badge variant="info">Platform evidence</Badge>}
      />

      {error ? (
        <div role="alert">
          <EmptyState
            compact
            icon={<AlertTriangle size={22} aria-hidden />}
            title="Logs could not be loaded"
            message={error}
            action={{ label: "Retry", onClick: () => setReloadToken((token) => token + 1) }}
          />
        </div>
      ) : (
        <div className="u-overflow-x-auto u-margin-top-var-space-3">
          <DataTable
            columns={columns}
            data={rows}
            loading={loading}
            emptyTitle="No matching log rows"
            emptyIcon={<ScrollText size={22} aria-hidden />}
            emptyMessage={emptyMessage}
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            onPageChange={setPage}
            sortBy="created_at"
            order="desc"
            ariaLabel={title}
          />
        </div>
      )}
    </section>
  );
}
