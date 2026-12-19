import { describe, expect, it } from "vitest";
import { isNavItemActive, navItemMatches, resolveActiveNavHref, stripHrefQuery } from "./nav-active";

/**
 * Regression pins for the visual-QA finding "wrong active nav item":
 * the overview/home item stayed highlighted on every sub-page because
 * "/dashboard" prefix-matched the whole dashboard tree.
 */
describe("sidebar active-state matching", () => {
  it("never lights the index route on a descendant", () => {
    expect(isNavItemActive("/dashboard/campaigns", "/dashboard")).toBe(false);
    expect(isNavItemActive("/dashboard/wallet", "/dashboard")).toBe(false);
    expect(isNavItemActive("/dashboard/admin/payments", "/dashboard/admin")).toBe(false);
    expect(isNavItemActive("/dashboard/publisher/campaigns", "/dashboard/publisher")).toBe(false);
  });

  it("lights an index route only on its exact path", () => {
    expect(isNavItemActive("/dashboard", "/dashboard")).toBe(true);
    expect(isNavItemActive("/dashboard/admin", "/dashboard/admin")).toBe(true);
    expect(isNavItemActive("/dashboard/publisher", "/dashboard/publisher")).toBe(true);
  });

  it("matches a section on itself and on its nested routes", () => {
    expect(isNavItemActive("/dashboard/campaigns", "/dashboard/campaigns")).toBe(true);
    expect(isNavItemActive("/dashboard/campaigns/new", "/dashboard/campaigns")).toBe(true);
    expect(isNavItemActive("/dashboard/agents/abc-123", "/dashboard/agents")).toBe(true);
    expect(isNavItemActive("/dashboard/campaigns-archive", "/dashboard/campaigns")).toBe(false);
  });

  it("never treats a query-string tab link as the active item", () => {
    expect(isNavItemActive("/dashboard/admin/payments", "/dashboard/admin/payments?tab=credits")).toBe(false);
    expect(navItemMatches("/dashboard/admin/payments", "/dashboard/admin/payments?tab=fees")).toBe(false);
    expect(stripHrefQuery("/dashboard/admin/payments?tab=fees")).toBe("/dashboard/admin/payments");
  });

  it("resolves exactly one item: the campaigns page highlights Campaigns, not Overview", () => {
    const adminHrefs = [
      "/dashboard/admin",
      "/dashboard/calls",
      "/dashboard/campaigns",
      "/dashboard/agents",
      "/dashboard/admin/agencies",
      "/dashboard/admin/payments",
      "/dashboard/admin/payments?tab=credits",
    ];
    expect(resolveActiveNavHref("/dashboard/campaigns", adminHrefs)).toBe("/dashboard/campaigns");
    expect(resolveActiveNavHref("/dashboard/admin/payments", adminHrefs)).toBe("/dashboard/admin/payments");
    expect(resolveActiveNavHref("/dashboard/admin", adminHrefs)).toBe("/dashboard/admin");
    expect(resolveActiveNavHref("/dashboard/wallet", adminHrefs)).toBeNull();
  });

  it("prefers the most specific match when a parent section contains a child page", () => {
    const hrefs = ["/dashboard/settings", "/dashboard/settings/products", "/dashboard/admin/products"];
    expect(resolveActiveNavHref("/dashboard/settings", hrefs)).toBe("/dashboard/settings");
    expect(resolveActiveNavHref("/dashboard/settings/products", hrefs)).toBe("/dashboard/settings/products");
    expect(resolveActiveNavHref("/dashboard/settings/members", hrefs)).toBe("/dashboard/settings");
  });

  it("highlights the agent Wallet item on the agent wallet page and nothing on the agency ledger", () => {
    const agentHrefs = ["/dashboard", "/dashboard/take-calls", "/dashboard/calls", "/dashboard/wallet/agent", "/dashboard/scripts"];
    expect(resolveActiveNavHref("/dashboard/wallet/agent", agentHrefs)).toBe("/dashboard/wallet/agent");
    expect(resolveActiveNavHref("/dashboard/wallet", agentHrefs)).toBeNull();
    expect(resolveActiveNavHref("/dashboard/scripts", agentHrefs)).toBe("/dashboard/scripts");
    expect(resolveActiveNavHref("/dashboard", agentHrefs)).toBe("/dashboard");
  });
});
