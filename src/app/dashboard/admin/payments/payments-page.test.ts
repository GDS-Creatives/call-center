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

vi.mock("./payments-panel", () => ({ default: () => "payments-panel-marker" }));
vi.mock("./fees-panel", () => ({ default: () => "fees-panel-marker" }));
vi.mock("./credits-panel", () => ({ default: () => "credits-panel-marker" }));
vi.mock("./ledger-panel", () => ({ default: () => "ledger-panel-marker" }));
vi.mock("./invoices-panel", () => ({ default: () => "invoices-panel-marker" }));

import AdminPaymentsPage, {
  PAYMENTS_TABS,
  focusPaymentsTab,
  markPaymentsTabVisited,
  nextPaymentsTab,
  parsePaymentsTab,
  shouldMountPaymentsPanel,
} from "./page";

function renderPage(query = "") {
  navigation.params = new URLSearchParams(query);
  return renderToStaticMarkup(createElement(AdminPaymentsPage));
}

function activeTabId(html: string): string | null {
  const match = html.match(/id="([a-z]+-tab)"[^>]*aria-selected="true"/);
  return match?.[1] ?? null;
}

describe("Admin Payments tab host", () => {
  beforeEach(() => {
    navigation.replace.mockClear();
  });

  it("defaults to Payments and accepts a deep-linked Ledger tab", () => {
    expect(parsePaymentsTab(null)).toBe("payments");
    expect(parsePaymentsTab("")).toBe("payments");
    expect(parsePaymentsTab("ledger")).toBe("ledger");
    expect(activeTabId(renderPage())).toBe("payments-tab");
    expect(activeTabId(renderPage("tab=ledger"))).toBe("ledger-tab");
  });

  it("falls back to Payments for an unknown tab without throwing", () => {
    expect(parsePaymentsTab("foo")).toBe("payments");
    expect(() => renderPage("tab=foo")).not.toThrow();
    expect(activeTabId(renderPage("tab=foo"))).toBe("payments-tab");
  });

  it("renders five triggers with stable ids and one roving tab stop", () => {
    const html = renderPage();
    const tabs = html.match(/role="tab"/g) ?? [];
    expect(tabs).toHaveLength(5);

    for (const tab of PAYMENTS_TABS) {
      expect(html).toContain(`id="${tab}-tab"`);
      expect(html).toContain(`aria-controls="${tab}-panel"`);
    }
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html.match(/role="tab"[^>]*tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/role="tab"[^>]*tabindex="-1"/g)).toHaveLength(4);
  });

  it("wires every panel to its trigger and hides inactive panels", () => {
    const html = renderPage();
    for (const tab of PAYMENTS_TABS) {
      expect(html).toContain(`role="tabpanel"`);
      expect(html).toContain(`id="${tab}-panel"`);
      expect(html).toContain(`aria-labelledby="${tab}-tab"`);
    }
    expect(html).toContain('id="payments-panel"');
    expect(html).toMatch(/id="ledger-panel"[^>]*hidden=""/);
    expect(html.match(/role="tabpanel"/g)).toHaveLength(5);
  });

  it("moves and activates tabs with the ARIA keyboard pattern", () => {
    expect(nextPaymentsTab("payments", "ArrowRight")).toBe("fees");
    expect(nextPaymentsTab("payments", "ArrowLeft")).toBe("invoices");
    expect(nextPaymentsTab("fees", "ArrowRight")).toBe("credits");
    expect(nextPaymentsTab("credits", "ArrowRight")).toBe("ledger");
    expect(nextPaymentsTab("ledger", "ArrowRight")).toBe("invoices");
    expect(nextPaymentsTab("invoices", "ArrowRight")).toBe("payments");
    expect(nextPaymentsTab("payments", "Home")).toBe("payments");
    expect(nextPaymentsTab("payments", "End")).toBe("invoices");
    expect(nextPaymentsTab("payments", "Enter")).toBeNull();
  });

  it("moves focus to the newly activated trigger", () => {
    const focused: string[] = [];
    focusPaymentsTab("fees", (id) => focused.push(id));
    expect(focused).toEqual(["fees-tab"]);
  });

  it("mounts a panel only after its tab is visited and keeps it mounted", () => {
    let visited = markPaymentsTabVisited([], "payments");
    expect(shouldMountPaymentsPanel(visited, "payments")).toBe(true);
    expect(shouldMountPaymentsPanel(visited, "ledger")).toBe(false);
    expect(renderPage()).toContain("payments-panel-marker");
    expect(renderPage()).not.toContain("ledger-panel-marker");

    visited = markPaymentsTabVisited(visited, "ledger");
    expect(shouldMountPaymentsPanel(visited, "ledger")).toBe(true);
    visited = markPaymentsTabVisited(visited, "payments");
    expect(shouldMountPaymentsPanel(visited, "ledger")).toBe(true);
    expect(renderPage("tab=ledger")).toContain("ledger-panel-marker");
  });

  it("does not fetch a panel endpoint before that panel is opened", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("Admin Payments export URLs", () => {
  it("keeps the current filters and the requested view", async () => {
    const payments = await vi.importActual<typeof import("./payments-panel")>("./payments-panel");
    const fees = await vi.importActual<typeof import("./fees-panel")>("./fees-panel");
    const ledger = await vi.importActual<typeof import("./ledger-panel")>("./ledger-panel");
    const invoices = await vi.importActual<typeof import("./invoices-panel")>("./invoices-panel");

    const paymentUrl = payments.buildPaymentsExportUrl({
      agency_id: "agency-1",
      agent_id: "agent-1",
      q: "stripe",
      from: "2026-12-01",
      to: "2026-12-15",
      status: "completed",
      mode: "test",
    }, "csv");
    const paymentParams = new URL(paymentUrl, "https://example.test").searchParams;
    expect(paymentParams.get("view")).toBe("payments");
    expect(paymentParams.get("format")).toBe("csv");
    expect(paymentParams.get("agency_id")).toBe("agency-1");
    expect(paymentParams.get("agent_id")).toBe("agent-1");
    expect(paymentParams.get("q")).toBe("stripe");
    expect(paymentParams.get("from")).toBe("2026-12-01");
    expect(paymentParams.get("to")).toBe("2026-12-15");
    expect(paymentParams.get("status")).toBe("completed");
    expect(paymentParams.get("mode")).toBe("test");

    const feeUrl = fees.buildFeesExportUrl({
      agency_id: "agency-2",
      agent_id: "agent-2",
      q: "dialer",
      from: "2026-12-01",
      to: "2026-12-15",
      status: "pending",
      kind: "dialer",
    }, "xlsx");
    expect(new URL(feeUrl, "https://example.test").searchParams.get("view")).toBe("fees");
    expect(new URL(feeUrl, "https://example.test").searchParams.get("kind")).toBe("dialer");

    const ledgerUrl = ledger.buildLedgerExportUrl({
      agency_id: "agency-3",
      agent_id: "agent-3",
      q: "charge",
      from: "2026-12-01",
      to: "2026-12-15",
      type: "charge",
      direction: "out",
    }, "csv");
    const ledgerParams = new URL(ledgerUrl, "https://example.test").searchParams;
    expect(ledgerParams.get("view")).toBe("ledger");
    expect(ledgerParams.get("type")).toBe("charge");
    expect(ledgerParams.get("direction")).toBe("out");

    const invoiceUrl = invoices.buildInvoicesExportUrl({
      agency_id: "agency-4",
      agent_id: "agent-4",
      q: "invoice",
      from: "2026-12-01",
      to: "2026-12-15",
      status: "paid",
    }, "xlsx");
    const invoiceParams = new URL(invoiceUrl, "https://example.test").searchParams;
    expect(invoiceParams.get("view")).toBe("invoices");
    expect(invoiceParams.get("status")).toBe("paid");
  });
});
