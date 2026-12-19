import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ replace: navigation.replace, push: vi.fn() }),
}));

vi.mock("../payments/directory-options", () => ({
  loadAgentOptions: vi.fn(async () => []),
  loadAgencyOptions: vi.fn(async () => []),
}));

vi.mock("./access-panel", () => ({ default: () => "access-panel-marker" }));
vi.mock("./webhooks-panel", () => ({ default: () => "webhooks-panel-marker" }));
vi.mock("./payments-panel", () => ({ default: () => "payments-panel-marker" }));
vi.mock("./calls-panel", () => ({ default: () => "calls-panel-marker" }));
vi.mock("./storage-panel", () => ({ default: () => "storage-panel-marker" }));

import LogsDashboard, {
  focusLogsTab,
  markLogsTabVisited,
  nextLogsTab,
  parseLogsTab,
  shouldMountLogsPanel,
} from "./logs-dashboard";
import { buildLogsExportUrl, buildLogsListUrl } from "./log-query";
import { EMPTY_LOG_FILTERS, type LogTab, type LogTypeOption } from "@/domain/logs";

const typeOptions: Record<LogTab, LogTypeOption[]> = {
  access: [{ value: "request", label: "Request" }],
  webhooks: [{ value: "error", label: "Error" }],
  payments: [{ value: "completed", label: "Completed" }],
  calls: [{ value: "ended", label: "ended" }],
};

function renderDashboard(query = "") {
  navigation.params = new URLSearchParams(query);
  return renderToStaticMarkup(createElement(LogsDashboard, { typeOptions }));
}

beforeEach(() => {
  navigation.replace.mockClear();
});

describe("Admin Logs tab host", () => {
  it("renders four accessible tabs and defaults to Access", () => {
    expect(parseLogsTab(null)).toBe("access");
    expect(parseLogsTab("unknown")).toBe("access");
    const html = renderDashboard();
    expect(html.match(/role="tab"/g)).toHaveLength(4);
    expect(html).toContain('id="access-tab"');
    expect(html).toContain('id="webhooks-tab"');
    expect(html).toContain('id="payments-tab"');
    expect(html).toContain('id="calls-tab"');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    // The storage surface sits beside the four tabs, always mounted.
    expect(html).toContain("storage-panel-marker");
  });

  it("keeps one shared filter bar and mounts only a visited panel", () => {
    const html = renderDashboard("tab=payments");
    expect(html.match(/aria-label="Log filters"/g)).toHaveLength(1);
    expect(html).toContain("payments-panel-marker");
    expect(html).not.toContain("access-panel-marker");
    expect(html).toContain('id="webhooks-panel"');
    expect(html).toContain('id="calls-panel"');
  });

  it("uses the established keyboard tab pattern", () => {
    expect(nextLogsTab("access", "ArrowRight")).toBe("webhooks");
    expect(nextLogsTab("access", "ArrowLeft")).toBe("calls");
    expect(nextLogsTab("payments", "Home")).toBe("access");
    expect(nextLogsTab("payments", "End")).toBe("calls");
    expect(nextLogsTab("payments", "Enter")).toBeNull();

    const focused: string[] = [];
    focusLogsTab("webhooks", (id) => focused.push(id));
    expect(focused).toEqual(["webhooks-tab"]);
  });

  it("mounts a panel after its tab is visited", () => {
    let visited = markLogsTabVisited([], "access");
    expect(shouldMountLogsPanel(visited, "access")).toBe(true);
    expect(shouldMountLogsPanel(visited, "calls")).toBe(false);
    visited = markLogsTabVisited(visited, "calls");
    expect(shouldMountLogsPanel(visited, "calls")).toBe(true);
  });
});

describe("Admin Logs query URLs", () => {
  it("carries the shared filters into the list and export URLs", () => {
    const filters = {
      agent_id: "agent-1",
      agency_id: "agency-1",
      from: "2026-12-01",
      to: "2026-12-18",
      ip: "203.0.113.10",
      type: "completed",
      mode: "all",
    };
    const list = new URL(buildLogsListUrl("payments", filters, 2), "https://example.test");
    expect(list.pathname).toBe("/api/v1/admin/logs");
    expect(list.searchParams.get("tab")).toBe("payments");
    expect(list.searchParams.get("page")).toBe("2");
    expect(list.searchParams.get("agent_id")).toBe("agent-1");
    expect(list.searchParams.get("agency_id")).toBe("agency-1");
    expect(list.searchParams.get("ip")).toBe("203.0.113.10");
    expect(list.searchParams.get("type")).toBe("completed");
    expect(list.searchParams.get("mode")).toBe("all");

    const exportUrl = new URL(buildLogsExportUrl("webhooks", filters, "xlsx"), "https://example.test");
    expect(exportUrl.pathname).toBe("/api/v1/admin/logs/export");
    expect(exportUrl.searchParams.get("format")).toBe("xlsx");
    expect(exportUrl.searchParams.get("tab")).toBe("webhooks");
    expect(exportUrl.searchParams.get("ip")).toBe("203.0.113.10");
  });

  it("never sends a payment mode to a tab that does not support it", () => {
    const filters = { ...EMPTY_LOG_FILTERS, mode: "all" };
    const exportUrl = new URL(buildLogsExportUrl("access", filters, "csv"), "https://example.test");
    expect(exportUrl.searchParams.get("mode")).toBeNull();
  });
});
