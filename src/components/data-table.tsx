"use client";

import { ReactNode } from "react";
import { Inbox } from "lucide-react";
import EmptyState from "@/components/empty-state";
import Skeleton from "@/components/skeleton";

export interface Column<T> {
  key: string;
  header: string;
  sortable?: boolean;
  render: (row: T) => ReactNode;
  className?: string;
  /** Keep this cell on one line (codes, amounts, dates). */
  nowrap?: boolean;
  align?: "left" | "right" | "center";
}

export interface DataTableEmptyAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  loading?: boolean;
  emptyMessage?: string;
  /** Short heading shown above the empty-state copy (F3). */
  emptyTitle?: string;
  /** Icon node rendered inside the empty-state soft circle (F3). */
  emptyIcon?: ReactNode;
  /** Primary CTA rendered by the empty state (F3). */
  emptyAction?: DataTableEmptyAction;
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
  /** Sorting is opt-in: a column is clickable only when `col.sortable` is true. */
  sortBy?: string;
  order?: "asc" | "desc";
  onSort?: (field: string) => void;
  skeletonRows?: number;
  /** Force every body cell to stay on one line. */
  nowrap?: boolean;
  ariaLabel?: string;
}

function cellClass<T>(col: Column<T>, nowrap?: boolean): string {
  const classes = [col.className ?? ""];
  if (col.nowrap || nowrap) classes.push("cell-nowrap");
  if (col.align === "right") classes.push("cell-right");
  if (col.align === "center") classes.push("cell-center");
  return classes.filter(Boolean).join(" ");
}

function rowSkeleton(cols: number, key: number) {
  return (
    <tr key={key} className="skeleton-row">
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i}>
          <Skeleton variant="text" height={14} />
        </td>
      ))}
    </tr>
  );
}

export default function DataTable<T extends { id: string }>({
  columns,
  data,
  loading,
  // F3 — the default empty state is the shared icon + title + copy surface,
  // never a bare generic line.
  emptyMessage = "Nothing to show yet — new activity will appear here.",
  emptyTitle = "Nothing here yet",
  emptyIcon = <Inbox size={22} aria-hidden />,
  emptyAction,
  page,
  totalPages,
  total,
  onPageChange,
  sortBy = "",
  order = "desc",
  onSort = () => undefined,
  skeletonRows = 6,
  nowrap,
  ariaLabel,
}: DataTableProps<T>) {
  if (loading) {
    return (
      <div className="data-table-wrap">
        <table className="data-table" aria-busy="true" aria-label={ariaLabel}>
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} scope="col">{col.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: skeletonRows }).map((_, i) => rowSkeleton(columns.length, i))}
          </tbody>
        </table>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="data-table-empty">
        <EmptyState
          icon={emptyIcon}
          title={emptyTitle}
          message={emptyMessage}
          action={emptyAction}
        />
      </div>
    );
  }

  return (
    <>
      <div className="data-table-wrap">
        <table className="data-table" aria-label={ariaLabel}>
          <thead>
            <tr>
              {columns.map((col) => {
                const isSorted = col.sortable && sortBy === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={[col.sortable ? "sortable" : "", col.align === "right" ? "cell-right" : col.align === "center" ? "cell-center" : ""].filter(Boolean).join(" ")}
                    aria-sort={isSorted ? (order === "asc" ? "ascending" : "descending") : undefined}
                    tabIndex={col.sortable ? 0 : undefined}
                    onClick={() => col.sortable && onSort(col.key)}
                    onKeyDown={(e) => {
                      if (!col.sortable) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSort(col.key);
                      }
                    }}
                  >
                    {col.header}
                    {isSorted && (
                      <span className="sort-arrow" aria-hidden>{order === "asc" ? " \u2191" : " \u2193"}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.id}>
                {columns.map((col) => (
                  <td key={col.key} className={cellClass(col, nowrap)}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(totalPages > 1 || total > 0) && (
        <div className="data-table-footer">
          <p className="data-table-count">{total} total</p>
          {totalPages > 1 && (
            <nav className="pagination" aria-label="Pagination">
              <button type="button" className="pagination-item" aria-label="Previous page" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>&lsaquo;</button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`pagination-item${p === page ? " active" : ""}`}
                  aria-label={`Page ${p}`}
                  aria-current={p === page ? "page" : undefined}
                  onClick={() => onPageChange(p)}
                >
                  {p}
                </button>
              ))}
              <button type="button" className="pagination-item" aria-label="Next page" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>&rsaquo;</button>
            </nav>
          )}
        </div>
      )}
    </>
  );
}
