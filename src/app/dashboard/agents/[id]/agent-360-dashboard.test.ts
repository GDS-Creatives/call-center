import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ replace: navigation.replace, push: vi.fn() }),
}));

vi.mock("./agent-360-overview", () => ({ default: () => "overview-panel-marker" }));
vi.mock("./agent-360-calls-panel", () => ({ default: () => "calls-panel-marker" }));
vi.mock("./agent-360-payments-panel", () => ({ default: () => "payments-panel-marker" }));
vi.mock("./agent-360-access-logs-panel", () => ({ default: () => "access-logs-panel-marker" }));
vi.mock("./agent-360-webhooks-panel", () => ({ default: () => "webhooks-panel-marker" }));
vi.mock("./agent-360-compliance-panel", () => ({ default: () => "compliance-panel-marker" }));
vi.mock("./agent-360-filter-bar", () => ({
  default: (props: { tab: string }) => `filter-bar-${props.tab}`,
}));

import Agent360Dashboard from "./agent-360-dashboard";
import {
  AGENT_360_EMPTY_STATES,
  AGENT_360_EXPORT_TRUNCATION_NOTICE,
  EMPTY_AGENT360_FILTERS,
  agent360TabUrl,
  buildAgent360ExportUrl,
  buildAgent360ListUrl,
  deliveryCountLabel,
  exportNoticeFor,
  focusAgent360Tab,
  formatMoney,
  formatTimestamp,
  groupAccessSessions,
  markAgent360TabVisited,
  newestOfTotalLabel,
  nextAgent360Tab,
  parseAgent360Tab,
  shouldMountAgent360Panel,
  shouldShowNoConsentEvidence,
} from "./agent-360-view";

function renderDashboard(query = "") {
  navigation.params = new URLSearchParams(query);
  return renderToStaticMarkup(createElement(Agent360Dashboard, { agentId: "agent-uuid" }));
}

beforeEach(() => {
  navigation.replace.mockClear();
});

describe("Agent 360 six-tab shell", () => {
  it("renders exactly six accessible tabs and defaults to Overview for an unknown tab", () => {
    expect(parseAgent360Tab(null)).toBe("overview");
    expect(parseAgent360Tab("unknown")).toBe("overview");
    expect(parseAgent360Tab("compliance")).toBe("compliance");

    const html = renderDashboard();
    expect(html.match(/role="tab"/g)).toHaveLength(6);
    for (const id of [
      "overview-tab",
      "calls-tab",
      "payments-tab",
      "access-logs-tab",
      "webhooks-tab",
      "compliance-tab",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain("overview-panel-marker");
    expect(html).not.toContain("payments-panel-marker");
  });

  it("selects the tab from ?tab= and mounts only a visited panel", () => {
    const html = renderDashboard("tab=payments");
    expect(html).toContain("payments-panel-marker");
    expect(html).toContain("filter-bar-payments");
    expect(html).not.toContain("overview-panel-marker");
    // Every tabpanel container exists; only the visited panel is mounted.
    expect(html).toContain('id="overview-panel"');
    expect(html).toContain('id="compliance-panel"');
    expect(html).not.toContain("compliance-panel-marker");
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
  });

  it("does not render the filter bar on overview or compliance", () => {
    expect(renderDashboard("tab=overview")).not.toContain("filter-bar-");
    expect(renderDashboard("tab=compliance")).not.toContain("filter-bar-");
    expect(renderDashboard("tab=compliance")).toContain("compliance-panel-marker");
  });

  it("uses the established keyboard tab pattern across all six tabs", () => {
    expect(nextAgent360Tab("overview", "ArrowRight")).toBe("calls");
    expect(nextAgent360Tab("overview", "ArrowLeft")).toBe("compliance");
    expect(nextAgent360Tab("calls", "ArrowLeft")).toBe("overview");
    expect(nextAgent360Tab("payments", "Home")).toBe("overview");
    expect(nextAgent360Tab("payments", "End")).toBe("compliance");
    expect(nextAgent360Tab("payments", "Enter")).toBeNull();

    const focused: string[] = [];
    focusAgent360Tab("compliance", (id) => focused.push(id));
    expect(focused).toEqual(["compliance-tab"]);
  });

  it("mounts a panel after its tab is visited", () => {
    let visited = markAgent360TabVisited([], "overview");
    expect(shouldMountAgent360Panel(visited, "overview")).toBe(true);
    expect(shouldMountAgent360Panel(visited, "calls")).toBe(false);
    visited = markAgent360TabVisited(visited, "calls");
    expect(shouldMountAgent360Panel(visited, "calls")).toBe(true);
  });
});

describe("Agent 360 URL contract", () => {
  it("stores the selected tab in ?tab= and preserves the other query values", () => {
    expect(agent360TabUrl("tab=overview&type=ended", "calls")).toBe("?tab=calls&type=ended");
    expect(agent360TabUrl("", "compliance")).toBe("?tab=compliance");
  });

  it("builds the list URL with the path agent and the active tab's filters only", () => {
    const filters = {
      ...EMPTY_AGENT360_FILTERS,
      from: "2026-12-01",
      to: "2026-12-18",
      type: "login_success",
      ip: "203.0.113.10",
      direction: "out",
    };

    const access = new URL(
      buildAgent360ListUrl("agent-1", "access-logs", filters, 2),
      "https://example.test",
    );
    expect(access.pathname).toBe("/api/v1/admin/agents/agent-1/360");
    expect(access.searchParams.get("tab")).toBe("access-logs");
    expect(access.searchParams.get("page")).toBe("2");
    expect(access.searchParams.get("limit")).toBe("25");
    expect(access.searchParams.get("from")).toBe("2026-12-01");
    expect(access.searchParams.get("to")).toBe("2026-12-18");
    expect(access.searchParams.get("type")).toBe("login_success");
    expect(access.searchParams.get("ip")).toBe("203.0.113.10");
    expect(access.searchParams.get("direction")).toBeNull();
    expect(access.searchParams.get("agent_id")).toBeNull();
    expect(access.searchParams.get("agency_id")).toBeNull();

    const calls = new URL(buildAgent360ListUrl("agent-1", "calls", filters), "https://example.test");
    expect(calls.searchParams.get("ip")).toBeNull();
    expect(calls.searchParams.get("direction")).toBeNull();

    const payments = new URL(
      buildAgent360ListUrl("agent-1", "payments", filters),
      "https://example.test",
    );
    expect(payments.searchParams.get("direction")).toBe("out");
    expect(payments.searchParams.get("ip")).toBeNull();
    expect(payments.searchParams.get("type")).toBe("login_success");
  });

  it("builds the export URL from the same filters and never sends agent_id / agency_id", () => {
    const filters = { ...EMPTY_AGENT360_FILTERS, ip: "203.0.113.10", type: "error" };
    const url = new URL(
      buildAgent360ExportUrl("agent-1", "webhooks", filters, "xlsx"),
      "https://example.test",
    );
    expect(url.pathname).toBe("/api/v1/admin/agents/agent-1/360/export");
    expect(url.searchParams.get("tab")).toBe("webhooks");
    expect(url.searchParams.get("format")).toBe("xlsx");
    expect(url.searchParams.get("ip")).toBe("203.0.113.10");
    expect(url.searchParams.get("type")).toBe("error");
    expect(url.searchParams.get("agent_id")).toBeNull();
    expect(url.searchParams.get("agency_id")).toBeNull();
  });
});

describe("presentation helpers", () => {
  it("shows the exact truncation feedback only when the export was truncated", () => {
    expect(exportNoticeFor(true)).toBe(AGENT_360_EXPORT_TRUNCATION_NOTICE);
    expect(exportNoticeFor(true)).toContain("Export truncated at 5,000 rows");
    expect(exportNoticeFor(false)).toBeNull();
  });

  it("groups access rows into a session timeline and keeps unrecorded sessions explicit", () => {
    const groups = groupAccessSessions([
      { id: "a1", session_id: "s1", event: "login_success" },
      { id: "a2", session_id: "s2", event: "request" },
      { id: "a3", session_id: "s1", event: "request" },
      { id: "a4", session_id: null, event: "logout" },
    ]);
    expect(groups.map((group) => group.session_id)).toEqual(["s1", "s2", null]);
    expect(groups[0].rows.map((row) => row.id)).toEqual(["a1", "a3"]);
    expect(groups[2].rows.map((row) => row.id)).toEqual(["a4"]);
  });

  it("formats cents and timestamps without recomputing money", () => {
    expect(formatMoney(25000)).toBe("$250.00");
    expect(formatMoney(-1600)).toBe("-$16.00");
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("not-a-date")).toBe("not-a-date");
    expect(formatTimestamp("2026-12-18T10:00:00.000Z")).toContain("2026");
  });

  it("keeps the honest empty-state strings in the client helpers", () => {
    expect(AGENT_360_EMPTY_STATES.calls).toBe("No calls match the selected filters.");
    expect(AGENT_360_EMPTY_STATES.payments).toBe("No wallet activity matches the selected filters.");
    expect(AGENT_360_EMPTY_STATES["access-logs"]).toBe(
      "No access evidence matches the selected filters.",
    );
    expect(AGENT_360_EMPTY_STATES.webhooks).toBe(
      "No agent-attributed webhook deliveries match the selected filters.",
    );
  });

  it("never prints 'No fee-consent evidence recorded' while the policy is inactive or history exists", () => {
    // Active policy + no event + no history → the honest empty state.
    expect(
      shouldShowNoConsentEvidence({ reason: "no_event", event: null }, 0),
    ).toBe(true);

    // Inactive policy: feeConsentReasonCopy("policy_not_active") carries the
    // copy, even when no history rows exist.
    expect(
      shouldShowNoConsentEvidence({ reason: "policy_not_active", event: null }, 0),
    ).toBe(false);
    expect(
      shouldShowNoConsentEvidence({ reason: "policy_not_active", event: null }, 2),
    ).toBe(false);

    // Older-version history rows exist: never say "no evidence recorded".
    expect(
      shouldShowNoConsentEvidence({ reason: "no_event", event: null }, 1),
    ).toBe(false);

    // Granted / revoked reasons have their own resolver copy.
    expect(
      shouldShowNoConsentEvidence({ reason: "granted", event: { id: "e1" } }, 1),
    ).toBe(false);
    expect(
      shouldShowNoConsentEvidence({ reason: "revoked", event: { id: "e2" } }, 1),
    ).toBe(false);
  });

  it("shows the webhook delivery count on every row and formats newest-of-total", () => {
    expect(deliveryCountLabel(1)).toBe("1");
    expect(deliveryCountLabel(2)).toBe("2");
    expect(deliveryCountLabel("3")).toBe("3");
    expect(deliveryCountLabel(null)).toBe("1");
    expect(deliveryCountLabel(0)).toBe("1");

    expect(newestOfTotalLabel({ page: 1, limit: 25, total: 60 }, 25)).toBe("Newest 25 of 60");
    expect(newestOfTotalLabel({ page: 2, limit: 25, total: 60 }, 25)).toBe("Newest 50 of 60");
    expect(newestOfTotalLabel({ page: 3, limit: 25, total: 60 }, 10)).toBe("Newest 60 of 60");
    expect(newestOfTotalLabel({ page: 1, limit: 25, total: 0 }, 0)).toBe("No rows");
    expect(newestOfTotalLabel(null, 0)).toBe("No rows");
  });
});

describe("UI source guarantees", () => {
  const dir = path.resolve(process.cwd(), "src", "app", "dashboard", "agents", "[id]");

  it("renders the editable profile inside Overview and keeps the other tabs read-only", () => {
    const overview = fs.readFileSync(path.join(dir, "agent-360-overview.tsx"), "utf8");
    expect(overview).toContain("AgentProfilePanel");
    expect(overview).toContain("<AgentProfilePanel embedded />");

    const profile = fs.readFileSync(path.join(dir, "agent-profile-panel.tsx"), "utf8");
    expect(profile).toContain('method: "PATCH"');
    expect(profile).toContain("/api/v1/agents/${id}");

    for (const readOnly of [
      "agent-360-calls-panel.tsx",
      "agent-360-payments-panel.tsx",
      "agent-360-access-logs-panel.tsx",
      "agent-360-webhooks-panel.tsx",
      "agent-360-compliance-panel.tsx",
    ]) {
      const source = fs.readFileSync(path.join(dir, readOnly), "utf8");
      expect(source).not.toContain('method: "PATCH"');
      expect(source).not.toContain('method: "POST"');
      expect(source).not.toContain('method: "DELETE"');
    }
  });

  it("adds no Card primitives, no inline styles and uses a responsive table overflow wrapper", () => {
    for (const file of [
      "agent-360-dashboard.tsx",
      "agent-360-overview.tsx",
      "agent-360-list-panel.tsx",
      "agent-360-filter-bar.tsx",
      "agent-360-export-buttons.tsx",
      "agent-360-calls-panel.tsx",
      "agent-360-payments-panel.tsx",
      "agent-360-access-logs-panel.tsx",
      "agent-360-webhooks-panel.tsx",
      "agent-360-compliance-panel.tsx",
    ]) {
      const source = fs.readFileSync(path.join(dir, file), "utf8");
      expect(source).not.toContain("<Card");
      expect(source).not.toContain("style={{");
    }
    const listPanel = fs.readFileSync(path.join(dir, "agent-360-list-panel.tsx"), "utf8");
    expect(listPanel).toContain("u-overflow-x-auto");
    const accessPanel = fs.readFileSync(
      path.join(dir, "agent-360-access-logs-panel.tsx"),
      "utf8",
    );
    expect(accessPanel).toContain("groupAccessSessions");
    expect(accessPanel).toContain("IP Trusted =");
    expect(accessPanel).toContain("unknown");
    const webhooksPanel = fs.readFileSync(
      path.join(dir, "agent-360-webhooks-panel.tsx"),
      "utf8",
    );
    expect(webhooksPanel).toContain("Provider delivery IP");
    expect(webhooksPanel).not.toContain("checkout_ip");
    // §6.5: delivery count is a visible field on EVERY row, not only on a
    // duplicate; the panel uses the shared formatter and no dead sort handler.
    expect(webhooksPanel).toContain("delivery_count");
    expect(webhooksPanel).toContain("deliveryCountLabel");
    for (const panel of [
      "agent-360-calls-panel.tsx",
      "agent-360-payments-panel.tsx",
      "agent-360-webhooks-panel.tsx",
    ]) {
      const source = fs.readFileSync(path.join(dir, panel), "utf8");
      expect(source).not.toContain("onSort={() => {}}");
    }
    const compliancePanel = fs.readFileSync(
      path.join(dir, "agent-360-compliance-panel.tsx"),
      "utf8",
    );
    expect(compliancePanel).toContain("shouldShowNoConsentEvidence");
    expect(compliancePanel).toContain("newestOfTotalLabel");
    expect(compliancePanel).toContain("page=${page}");
    expect(compliancePanel).not.toContain("COMPLIANCE_LIMIT = 100");
  });
});
