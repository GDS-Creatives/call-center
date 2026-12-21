"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { LogEvidenceTable, LogStorageStatus } from "@/server/services/log-maintenance";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { AlertTriangle, HardDrive } from "lucide-react";

/**
 * Phase E5 — the storage panel on the admin logs page.
 *
 * Read-only: it shows the measured size of the partitioned log tables
 * (`pg_total_relation_size` via the storage API), the configured budget and
 * the used percentage, and the retention window. When no storage budget is
 * configured it says so plainly — PostgreSQL does not expose host free disk
 * space, so without a configured budget there is no denominator and no
 * percentage is invented.
 */

const STORAGE_URL = "/api/v1/admin/logs/storage";

const TABLE_LABELS: Record<LogEvidenceTable, string> = {
  access_logs: "Access evidence",
  webhook_events: "Webhook evidence",
};

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? String(Math.round(value)) : value.toFixed(value >= 10 ? 1 : 2);
  return `${rounded} ${units[unit]}`;
}

interface StorageBadge {
  variant: BadgeVariant;
  label: string;
}

function StorageSection({
  badge,
  children,
}: {
  badge?: StorageBadge;
  children: ReactNode;
}) {
  return (
    <section
      className="card u-margin-top-var-space-3"
      aria-label="Evidence storage"
    >
      <SectionHeader
        as="h3"
        title="Evidence storage"
        description="Size of the partitioned log tables and the configured storage guard."
        actions={badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : undefined}
      />
      {children}
    </section>
  );
}

/** Pure view for a known storage status — exported for the UI test. */
export function StorageStatusView({ status }: { status: LogStorageStatus }) {
  const badge: StorageBadge = !status.budget_configured
    ? { variant: "warning", label: "Budget not configured" }
    : status.alert
      ? {
          variant: "danger",
          label: `At or above ${status.threshold_percent}% of budget`,
        }
      : { variant: "success", label: "Within budget" };

  return (
    <StorageSection badge={badge}>
      <div className="u-display-grid u-grid-template-columns-1fr-1fr-1fr u-gap-var-space-3 u-margin-top-var-space-3">
        {status.tables.map((entry) => (
          <div key={entry.table}>
            <p className="text-muted u-font-size-var-text-xs u-text-transform-uppercase u-margin-0">
              {TABLE_LABELS[entry.table]}
            </p>
            <p className="text-mono-sm u-font-size-var-text-sm u-margin-0">
              {formatStorageBytes(entry.bytes)}
            </p>
          </div>
        ))}
        <div>
          <p className="text-muted u-font-size-var-text-xs u-text-transform-uppercase u-margin-0">
            Total
          </p>
          <p className="text-mono-sm u-font-size-var-text-sm u-margin-0">
            {formatStorageBytes(status.total_bytes)}
          </p>
        </div>
      </div>

      {status.budget_configured && status.budget_bytes !== null && status.percentage !== null ? (
        <div className="u-margin-top-var-space-3">
          <p className="text-muted u-font-size-var-text-xs u-text-transform-uppercase u-margin-0">
            Storage budget
          </p>
          <p className="u-font-size-var-text-sm u-margin-0">
            <strong>{status.percentage}%</strong> of {formatStorageBytes(status.budget_bytes)} used
            {" · "}alert at {status.threshold_percent}%
          </p>
          <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-2">
            {status.alert
              ? "The daily worker has raised a storage alert in the outbox because usage is at or above the threshold."
              : "No alert is raised while usage stays below the threshold."}
          </p>
        </div>
      ) : (
        <EmptyState
          compact
          className="u-margin-top-var-space-3"
          icon={<HardDrive size={22} aria-hidden />}
          title="Storage budget not configured"
          message=""
        >
          <p className="u-font-size-var-text-sm">
            PostgreSQL does not expose the host&apos;s free disk space, so the{" "}
            {status.threshold_percent}% alert needs a configured denominator. Set{" "}
            <span className="text-mono-sm">logs.storage_budget_bytes</span> in{" "}
            <span className="text-mono-sm">app.system_settings</span> to enable the alert. No alert is
            emitted without a budget.
          </p>
        </EmptyState>
      )}

      <p className="text-muted u-font-size-var-text-xs u-margin-top-var-space-2">
        Retention window: <strong>{status.retention_days} days</strong> (
        {status.retention_source === "configured"
          ? "configured in logs.retention_days"
          : "default"}
        ). The daily worker drops expired partitions and purges the boundary partition.
      </p>
    </StorageSection>
  );
}

export default function StoragePanel() {
  const [status, setStatus] = useState<LogStorageStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(STORAGE_URL, { signal: controller.signal });
        const body = (await response.json().catch(() => null)) as {
          message?: string;
          data?: LogStorageStatus;
        } | null;
        if (!response.ok) {
          throw new Error(body?.message ?? "The storage status could not be loaded.");
        }
        if (controller.signal.aborted) return;
        if (!body?.data) {
          setError("The storage status response was empty.");
          return;
        }
        setStatus(body.data);
        setError(null);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Network error loading the storage status.",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  if (loading) {
    return (
      <StorageSection>
        <div className="skeleton skeleton-text u-margin-top-var-space-3 u-height-18px u-width-200px" />
      </StorageSection>
    );
  }

  if (error || !status) {
    return (
      <StorageSection>
        <div role="alert">
          <EmptyState
            compact
            icon={<AlertTriangle size={22} aria-hidden />}
            title="Storage status could not be loaded"
            message={error ?? "No storage status was returned."}
          />
        </div>
      </StorageSection>
    );
  }

  return <StorageStatusView status={status} />;
}
