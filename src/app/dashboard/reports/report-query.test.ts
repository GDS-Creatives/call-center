import { describe, expect, it } from "vitest";
import {
  buildReportExportUrl,
  buildReportListUrl,
  buildReportsPageQuery,
  filtersFromSearchParams,
  nextReportTab,
} from "./report-query";

const AGENCY = "10000000-0000-4000-8000-000000000001";
const AGENT = "20000000-0000-4000-8000-000000000002";

describe("Reports URL contract", () => {
  it("parses the tab and filters from the query string", () => {
    const params = new URLSearchParams(`tab=agents&days=7&agency_id=${AGENCY}&agent_id=${AGENT}`);
    expect(filtersFromSearchParams(params)).toEqual({
      days: 7,
      agency_id: AGENCY,
      agent_id: AGENT,
    });
  });

  it("defaults an unknown/invalid range to 30 days and ignores unknown keys", () => {
    const params = new URLSearchParams("days=oops&agent_id=&foo=bar");
    expect(filtersFromSearchParams(params)).toEqual({ days: 30 });
  });

  it("builds a page query that round-trips through the parser (reload + shareable link)", () => {
    const filters = { days: 90, agency_id: AGENCY, agent_id: AGENT };
    const query = buildReportsPageQuery("publishers", filters);
    const parsed = new URLSearchParams(query);
    expect(parsed.get("tab")).toBe("publishers");
    expect(filtersFromSearchParams(parsed)).toEqual(filters);
    expect(query).toBe(`?tab=publishers&days=90&agency_id=${AGENCY}&agent_id=${AGENT}`);
  });

  it("keeps the default tab explicit in the URL", () => {
    expect(buildReportsPageQuery("overview", { days: 30 })).toBe("?tab=overview&days=30");
  });

  it("builds the list and export URLs from the exact same tab and filters", () => {
    const filters = { days: 7, agency_id: AGENCY };
    expect(buildReportListUrl("revenue", filters)).toBe(
      `/api/v1/reports/report?tab=revenue&days=7&agency_id=${AGENCY}`,
    );
    expect(buildReportExportUrl("revenue", filters, "csv")).toBe(
      `/api/v1/reports/export?tab=revenue&format=csv&days=7&agency_id=${AGENCY}`,
    );
    expect(buildReportExportUrl("revenue", filters, "xlsx")).toContain("format=xlsx");
  });

  it("moves between the five tabs with the arrow/Home/End keys", () => {
    expect(nextReportTab("overview", "ArrowRight")).toBe("calls");
    expect(nextReportTab("calls", "ArrowLeft")).toBe("overview");
    expect(nextReportTab("publishers", "ArrowRight")).toBe("overview");
    expect(nextReportTab("overview", "ArrowLeft")).toBe("publishers");
    expect(nextReportTab("revenue", "Home")).toBe("overview");
    expect(nextReportTab("revenue", "End")).toBe("publishers");
    expect(nextReportTab("revenue", "Enter")).toBeNull();
  });
});
