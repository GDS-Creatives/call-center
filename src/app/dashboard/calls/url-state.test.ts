import { describe, it, expect } from "vitest";

import {
  CALL_FILTER_KEYS,
  EMPTY_CALL_FILTERS,
  MANAGED_KEYS,
  buildQuery,
  managedForTab,
  managedQueryFor,
  parseCallFilters,
  readCallsUrlState,
  readPageParam,
  sameCallFilters,
  sameQuery,
  serializeCallFilters,
  tabFromQuery,
  type CallsQueryState,
  type CallsTab,
} from "./url-state";

/**
 * /dashboard/calls used to run three URL-writing effects (one per tab). Each
 * one wrote its OWN hard-coded `tab` value and each one listed `searchParams`
 * in its dependency array, so every `router.replace()` re-triggered all three
 * and the query string ping-ponged forever.
 *
 * These tests pin the pure query-string contract that replaced it:
 *   - one writer owns the URL
 *   - it only ever writes the ACTIVE tab's namespaced params
 *   - the result is stable (a fixed point) instead of oscillating
 */

const FULL_BASE =
  "tab=leads&q=old&state=completed&page=3" +
  "&lq=lead&lstatus=open&lsource=web&lagent=agent-1&lstart=2026-01-01&lend=2026-02-01&lpage=2" +
  "&rq=rec&rpage=4";

const EMPTY_STATE: CallsQueryState = {
  q: "",
  state: "",
  page: 1,
  lq: "",
  lstatus: "",
  lsource: "",
  lagent: "",
  lstart: "",
  lend: "",
  lpage: 1,
  rq: "",
  rpage: 1,
};

describe("MANAGED_KEYS", () => {
  it("is the union of the three tabs' namespaced params", () => {
    expect([...MANAGED_KEYS].sort()).toEqual(
      [
        "account", "agent", "buffer", "campaign", "converted", "caller", "from",
        "lagent", "lend", "lpage", "lq", "lsource", "lstart", "lstatus",
        "page", "publisher", "q", "rpage", "rq", "state", "to",
      ].sort(),
    );
  });
});

describe("Calls Hub filter state", () => {
  it("defines the canonical filter params", () => {
    expect(CALL_FILTER_KEYS).toEqual([
      "from", "to", "caller", "campaign", "agent", "account", "publisher",
      "converted", "buffer", "state",
    ]);
  });

  it("parses every canonical filter param", () => {
    const filters = parseCallFilters(
      "from=2026-12-01&to=2026-12-10&caller=%2B15551234567" +
      "&campaign=campaign-1&agent=agent-1&account=agency-1&publisher=publisher-1" +
      "&converted=true&buffer=not_crossed&state=ended%2Cmissed",
    );

    expect(filters).toEqual({
      from: "2026-12-01",
      to: "2026-12-10",
      caller: "+15551234567",
      campaign: "campaign-1",
      agent: "agent-1",
      account: "agency-1",
      publisher: "publisher-1",
      converted: "true",
      buffer: "not_crossed",
      state: "ended,missed",
    });
  });

  it("normalises the converted boolean and uses canonical buffer values", () => {
    expect(parseCallFilters("converted=yes&buffer=crossed").converted).toBe("true");
    expect(parseCallFilters("converted=yes&buffer=crossed").buffer).toBe("crossed");
    expect(parseCallFilters("converted=perhaps&buffer=maybe")).toEqual(
      expect.objectContaining({ converted: "", buffer: "" }),
    );
  });

  it("ignores malformed dates and normalises comma-separated states", () => {
    const filters = parseCallFilters("from=2026-02-30&to=2026-12-10&state=ended%2Cended%2Cmissed");
    expect(filters.from).toBe("");
    expect(filters.to).toBe("2026-12-10");
    expect(filters.state).toBe("ended,missed");
  });

  it("serialises only non-empty canonical filters", () => {
    expect(serializeCallFilters({
      ...EMPTY_CALL_FILTERS,
      from: " 2026-12-01 ",
      campaign: "campaign-1",
      converted: "true",
    })).toEqual({ from: "2026-12-01", campaign: "campaign-1", converted: "true" });
  });

  it("keeps all nine filter fields in the managed All-tab query", () => {
    const managed = managedForTab("all", {
      q: "call",
      from: "2026-12-01",
      to: "2026-12-10",
      caller: "+15551234567",
      campaign: "campaign-1",
      agent: "agent-1",
      account: "agency-1",
      publisher: "publisher-1",
      converted: "true",
      buffer: "not_crossed",
      state: "ended",
      page: 1,
    });

    expect(Object.keys(managed).sort()).toEqual(
      ["account", "agent", "buffer", "campaign", "converted", "caller", "from", "publisher", "q", "state", "to"].sort(),
    );
  });

  it("never leaks All-tab filters into the Leads or Recordings namespaces", () => {
    const state = { ...EMPTY_CALL_FILTERS, campaign: "campaign-1", converted: "true" };
    expect(Object.keys(managedForTab("leads", state))).toEqual([]);
    expect(Object.keys(managedForTab("recordings", state))).toEqual([]);
  });

  it("compares parsed filter sets by value", () => {
    const a = parseCallFilters("campaign=one&converted=true");
    const b = parseCallFilters("campaign=one&converted=yes");
    expect(sameCallFilters(a, b)).toBe(true);
    expect(sameCallFilters(a, { ...b, campaign: "two" })).toBe(false);
  });
});

describe("buildQuery", () => {
  it("removes every managed key from the base query string", () => {
    const result = new URLSearchParams(buildQuery(FULL_BASE, { q: "fresh" }));
    expect(result.get("q")).toBe("fresh");
    for (const key of MANAGED_KEYS) {
      if (key === "q") continue;
      expect(result.has(key)).toBe(false);
    }
  });

  it("removes a stale tab marker so the default tab stays canonical", () => {
    // Without this, switching back to the default tab would leave
    // `?tab=leads` in the URL while the UI showed "all" — and the next render
    // would read that stale value and flip the tab back again.
    const result = new URLSearchParams(buildQuery("?tab=leads&q=old", { q: "new" }));
    expect(result.has("tab")).toBe(false);
    expect(result.get("q")).toBe("new");
  });

  it("removes managed keys that are not part of the active tab", () => {
    const result = new URLSearchParams(
      buildQuery("?tab=recordings&rq=rec&lq=lead&page=4", { tab: "recordings", rq: "rec" }),
    );
    expect(result.get("tab")).toBe("recordings");
    expect(result.get("rq")).toBe("rec");
    expect(result.has("lq")).toBe(false);
    expect(result.has("page")).toBe(false);
  });

  it("preserves unmanaged/unknown params", () => {
    const result = new URLSearchParams(
      buildQuery("utm_source=newsletter&keep=1&q=old", { q: "new" }),
    );
    expect(result.get("utm_source")).toBe("newsletter");
    expect(result.get("keep")).toBe("1");
    expect(result.get("q")).toBe("new");
  });

  it("omits empty values", () => {
    const result = new URLSearchParams(
      buildQuery("?q=old", { q: "", state: "   ", page: "" }),
    );
    expect(result.has("q")).toBe(false);
    expect(result.has("state")).toBe(false);
    expect(result.has("page")).toBe(false);
  });

  it("returns an empty string when nothing is left to write", () => {
    expect(buildQuery("?tab=leads&q=old", {})).toBe("");
  });
});

describe("sameQuery", () => {
  it("is order-insensitive", () => {
    expect(sameQuery("a=1&b=2", "b=2&a=1")).toBe(true);
    expect(sameQuery("?tab=leads&lq=x", "lq=x&tab=leads")).toBe(true);
  });

  it("detects a different value", () => {
    expect(sameQuery("a=1&b=2", "a=1&b=3")).toBe(false);
  });

  it("detects a different key set", () => {
    expect(sameQuery("a=1", "a=1&b=2")).toBe(false);
    expect(sameQuery("", "a=1")).toBe(false);
  });

  it("treats an empty query string and a bare `?` as equal", () => {
    expect(sameQuery("", "?")).toBe(true);
  });
});

describe("managedForTab", () => {
  it("returns only the calls tab's params", () => {
    const managed = managedForTab("all", {
      q: "call",
      state: "completed",
      page: 2,
      lq: "lead",
      rq: "rec",
    });
    expect(managed).toEqual({ q: "call", state: "completed", page: "2" });
  });

  it("returns only the leads tab's params", () => {
    const managed = managedForTab("leads", {
      q: "call",
      state: "completed",
      page: 2,
      lq: "lead",
      lstatus: "open",
      lsource: "web",
      lagent: "agent-1",
      lstart: "2026-01-01",
      lend: "2026-02-01",
      lpage: 3,
      rq: "rec",
    });
    expect(Object.keys(managed).sort()).toEqual(
      ["lagent", "lend", "lpage", "lq", "lsource", "lstart", "lstatus"].sort(),
    );
    expect(managed.lq).toBe("lead");
    expect(managed.lpage).toBe("3");
    expect(managed.q).toBeUndefined();
    expect(managed.rq).toBeUndefined();
  });

  it("returns only the recordings tab's params", () => {
    const managed = managedForTab("recordings", {
      q: "call",
      page: 2,
      lq: "lead",
      lpage: 3,
      rq: "rec",
      rpage: 4,
    });
    expect(managed).toEqual({ rq: "rec", rpage: "4" });
  });

  it("never leaks another tab's namespace", () => {
    const managed = managedForTab("leads", {
      q: "call",
      rq: "rec",
      lq: "lead",
    });
    expect(Object.keys(managed)).toEqual(["lq"]);
  });

  it("omits default page numbers and empty values", () => {
    expect(managedForTab("all", { q: "", state: "", page: 1 })).toEqual({});
    expect(managedForTab("leads", { lq: "", lpage: 1 })).toEqual({});
    expect(managedForTab("recordings", { rq: "", rpage: 1 })).toEqual({});
  });
});

describe("managedQueryFor", () => {
  it("adds the tab marker for the non-default tabs", () => {
    expect(managedQueryFor("leads", { lq: "lead" })).toEqual({ lq: "lead", tab: "leads" });
    expect(managedQueryFor("recordings", { rq: "rec" })).toEqual({ rq: "rec", tab: "recordings" });
  });

  it("omits the tab marker for the default tab so the canonical URL stays bare", () => {
    expect(managedQueryFor("all", { q: "call" })).toEqual({ q: "call" });
    expect(managedQueryFor("all", {})).toEqual({});
  });
});

describe("tabFromQuery", () => {
  it("defaults to `all`", () => {
    expect(tabFromQuery("")).toBe("all");
    expect(tabFromQuery("?q=call")).toBe("all");
    expect(tabFromQuery("?tab=all")).toBe("all");
  });

  it("maps the special tabs", () => {
    expect(tabFromQuery("?tab=leads")).toBe("leads");
    expect(tabFromQuery("?tab=recordings")).toBe("recordings");
    expect(tabFromQuery("tab=leads&lq=x")).toBe("leads");
  });

  it("falls back to `all` for an unknown tab value", () => {
    expect(tabFromQuery("?tab=bogus")).toBe("all");
  });
});

describe("readPageParam", () => {
  it("keeps a valid 1-based page", () => {
    expect(readPageParam("3")).toBe(3);
    expect(readPageParam("1")).toBe(1);
  });

  it("falls back to page 1 for anything unusable", () => {
    expect(readPageParam(null)).toBe(1);
    expect(readPageParam(undefined)).toBe(1);
    expect(readPageParam("")).toBe(1);
    expect(readPageParam("abc")).toBe(1);
    expect(readPageParam("0")).toBe(1);
    expect(readPageParam("-4")).toBe(1);
  });

  it("truncates a fractional page instead of producing an unreachable row", () => {
    expect(readPageParam("2.9")).toBe(2);
  });
});

describe("readCallsUrlState", () => {
  it("reads every URL-backed field of the calls tab", () => {
    const state = readCallsUrlState("?q=call&page=3&caller=555&converted=true&buffer=crossed&state=ended");
    expect(state.tab).toBe("all");
    expect(state.q).toBe("call");
    expect(state.page).toBe(3);
    expect(state.filters.caller).toBe("555");
    expect(state.filters.converted).toBe("true");
    expect(state.filters.buffer).toBe("crossed");
    expect(state.filters.state).toBe("ended");
  });

  it("reads the leads namespace", () => {
    const state = readCallsUrlState(
      "?tab=leads&lq=lead&lstatus=open&lsource=web&lagent=agent-1&lstart=2026-01-01&lend=2026-02-01&lpage=2",
    );
    expect(state.tab).toBe("leads");
    expect(state.lq).toBe("lead");
    expect(state.lstatus).toBe("open");
    expect(state.lsource).toBe("web");
    expect(state.lagent).toBe("agent-1");
    expect(state.lstart).toBe("2026-01-01");
    expect(state.lend).toBe("2026-02-01");
    expect(state.lpage).toBe(2);
  });

  it("reads the recordings namespace", () => {
    const state = readCallsUrlState("?tab=recordings&rq=rec&rpage=4");
    expect(state.tab).toBe("recordings");
    expect(state.rq).toBe("rec");
    expect(state.rpage).toBe(4);
  });

  it("returns a safe default state for an empty query string", () => {
    const state = readCallsUrlState("");
    expect(state.tab).toBe("all");
    expect(state.q).toBe("");
    expect(state.page).toBe(1);
    expect(state.lpage).toBe(1);
    expect(state.rpage).toBe(1);
    expect(state.filters).toEqual(EMPTY_CALL_FILTERS);
  });

  it("rebuilds the whole view state from a shared link", () => {
    // This is the case the reviewer flagged: a shared link opened in this tab
    // keeps the component mounted, so the state must be rebuilt from the URL
    // or the writer would overwrite the URL the user is looking at.
    const state = readCallsUrlState("?tab=leads&lq=lead&lpage=3");
    expect(state.tab).toBe("leads");
    expect(state.lq).toBe("lead");
    expect(state.lpage).toBe(3);
  });
});

describe("regression: the tab ping-pong", () => {
  /**
   * Mirrors the single writer effect in page.tsx exactly:
   *   managed = managedQueryFor(activeTab, state)
   *   qs     = buildQuery(current, managed)
   *   replace only when !sameQuery(qs, current)
   */
  function applyWriter(current: string, activeTab: CallsTab, state: CallsQueryState): string {
    const qs = buildQuery(current, managedQueryFor(activeTab, state));
    return sameQuery(qs, current) ? current : qs;
  }

  it("keeps the query string stable when the tab flips all -> recordings -> all", () => {
    const state: CallsQueryState = { ...EMPTY_STATE, rq: "rec" };

    let url = applyWriter("", "all", state);
    expect(url).toBe("");
    // Applying it again is a no-op: the writer reached a fixed point.
    expect(applyWriter(url, "all", state)).toBe(url);

    url = applyWriter(url, "recordings", state);
    expect(sameQuery(url, "tab=recordings&rq=rec")).toBe(true);
    expect(applyWriter(url, "recordings", state)).toBe(url);

    url = applyWriter(url, "all", state);
    expect(url).toBe("");
    expect(applyWriter(url, "all", state)).toBe(url);
  });

  it("reaches a fixed point with the full Calls Hub filter set", () => {
    const state: CallsQueryState = {
      ...EMPTY_STATE,
      from: "2026-12-01",
      to: "2026-12-10",
      caller: "+15551234567",
      campaign: "campaign-1",
      agent: "agent-1",
      account: "agency-1",
      publisher: "publisher-1",
      converted: "true",
      buffer: "not_crossed",
      state: "ended,missed",
    };

    const url = applyWriter("", "all", state);
    const params = new URLSearchParams(url);
    expect(params.get("from")).toBe("2026-12-01");
    expect(params.get("buffer")).toBe("not_crossed");
    expect(params.get("state")).toBe("ended,missed");
    expect(applyWriter(url, "all", state)).toBe(url);
  });

  it("always keeps the URL's tab in sync with the active tab", () => {
    const tabs: CallsTab[] = ["all", "recordings", "all", "leads", "recordings", "all"];
    let url = "";
    for (const tab of tabs) {
      url = applyWriter(url, tab, EMPTY_STATE);
      expect(tabFromQuery(url)).toBe(tab);
      // The writer is idempotent: re-running it never changes the URL again.
      expect(applyWriter(url, tab, EMPTY_STATE)).toBe(url);
    }
  });

  it("never writes another tab's params", () => {
    const state: CallsQueryState = { ...EMPTY_STATE, q: "call", lq: "lead", rq: "rec" };

    const leadsUrl = applyWriter("", "leads", state);
    expect(new URLSearchParams(leadsUrl).get("tab")).toBe("leads");
    expect(new URLSearchParams(leadsUrl).has("q")).toBe(false);
    expect(new URLSearchParams(leadsUrl).has("rq")).toBe(false);

    const recordingsUrl = applyWriter(leadsUrl, "recordings", state);
    expect(new URLSearchParams(recordingsUrl).get("tab")).toBe("recordings");
    expect(new URLSearchParams(recordingsUrl).has("lq")).toBe(false);
    expect(new URLSearchParams(recordingsUrl).has("q")).toBe(false);
  });

  it("does not oscillate the way the three old per-tab effects did", () => {
    // The old implementation ran one effect per tab, each forcing its own
    // `tab` value. Emulating that shows the ping-pong this fix removes.
    const legacyWriters: Array<(current: string) => string> = [
      (current) => buildQuery(current, { tab: "all", q: "call" }),
      (current) => buildQuery(current, { tab: "leads", lq: "lead" }),
      (current) => buildQuery(current, { tab: "recordings", rq: "rec" }),
    ];

    const legacyUrl = legacyWriters.reduce(
      (current, writer) => writer(current),
      "",
    );
    expect(tabFromQuery(legacyUrl)).toBe("recordings");

    // The single writer reaches a fixed point instead.
    let url = "";
    for (let i = 0; i < 5; i += 1) {
      const next = applyWriter(url, "all", EMPTY_STATE);
      expect(next).toBe(url);
      url = next;
    }
    expect(url).toBe("");
  });
});
