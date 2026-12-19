import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LogStorageStatus } from "@/server/services/log-maintenance";
import { StorageStatusView, formatStorageBytes } from "./storage-panel";

function status(overrides: Partial<LogStorageStatus> = {}): LogStorageStatus {
  return {
    tables: [
      { table: "access_logs", bytes: 1024 },
      { table: "webhook_events", bytes: 2048 },
    ],
    total_bytes: 3072,
    budget_bytes: 1_000_000,
    budget_configured: true,
    percentage: 0.3,
    threshold_percent: 70,
    alert: false,
    retention_days: 180,
    retention_source: "default",
    checked_at: "2026-12-20T03:00:00.000Z",
    ...overrides,
  };
}

function render(value: LogStorageStatus): string {
  return renderToStaticMarkup(createElement(StorageStatusView, { status: value }));
}

describe("the logs storage panel", () => {
  it("shows both log-table sizes, the total, the budget, the percentage and retention", () => {
    const html = render(status());
    expect(html).toContain("Evidence storage");
    expect(html).toContain("Access evidence");
    expect(html).toContain("Webhook evidence");
    expect(html).toContain("1.00 KB");
    expect(html).toContain("2.00 KB");
    expect(html).toContain("3.00 KB");
    expect(html).toContain("0.3%");
    expect(html).toContain("alert at 70%");
    expect(html).toContain("Within budget");
    expect(html).toContain("180 days");
    expect(html).toContain("default");
    expect(html).not.toContain("Storage budget not configured");
  });

  it("shows the alert state at or above 70% of the configured budget", () => {
    const html = render(status({ percentage: 70, alert: true }));
    expect(html).toContain("At or above 70% of budget");
    expect(html).toContain("70%");
    expect(html).not.toContain("Within budget");
  });

  it("is honest when no storage budget is configured — no percentage, no alert", () => {
    const html = render(
      status({
        budget_bytes: null,
        budget_configured: false,
        percentage: null,
        alert: false,
        total_bytes: 999_999_999,
      }),
    );
    expect(html).toContain("Budget not configured");
    expect(html).toContain("Storage budget not configured");
    expect(html).toContain("logs.storage_budget_bytes");
    expect(html).toContain("No alert is emitted without a budget");
    expect(html).not.toContain("At or above");
    expect(html).not.toContain("Within budget");
    expect(html).not.toContain("used");
  });

  it("labels a configured retention window as configured", () => {
    const html = render(status({ retention_days: 90, retention_source: "configured" }));
    expect(html).toContain("90 days");
    expect(html).toContain("configured in logs.retention_days");
  });

  it("formats byte sizes for display", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(1024)).toBe("1.00 KB");
    expect(formatStorageBytes(1024 * 1024)).toBe("1.00 MB");
    expect(formatStorageBytes(1024 * 1024 * 1024)).toBe("1.00 GB");
  });
});
