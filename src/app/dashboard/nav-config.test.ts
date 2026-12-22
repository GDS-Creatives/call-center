import { describe, expect, it } from "vitest";
import {
  adminNavGroups,
  agentNavGroups,
  flattenNavGroups,
  navHrefs,
  publisherNav,
  type NavGroup,
} from "./nav-config";
import { navItemMatches, resolveActiveNavHref } from "./nav-active";

/**
 * Pins for the S2 sidebar regroup (UI refresh 2026-12-21):
 * same links, clearer groups; every link keeps resolving to one active item.
 */
describe("sidebar nav grouping", () => {
  it("groups the agent nav into Workspace / Money / Resources / Account", () => {
    expect(agentNavGroups.map((g) => g.label)).toEqual([
      "Workspace",
      "Money",
      "Resources",
      "Account",
    ]);
    expect(agentNavGroups.map((g) => g.items.map((i) => i.label))).toEqual([
      ["Home", "Take Calls", "Calls", "Campaigns", "Reports", "Closed Sales"],
      ["Wallet", "Subscriptions"],
      ["Scripts", "Training"],
      ["Notifications", "Support", "Settings", "Feature Requests"],
    ]);
  });

  it("groups the admin nav into Command / People / Operations / Money / System", () => {
    expect(adminNavGroups.map((g) => g.label)).toEqual([
      "Command",
      "People",
      "Operations",
      "Money",
      "System",
    ]);
    expect(adminNavGroups.map((g) => g.items.map((i) => i.label))).toEqual([
      ["Overview", "Reports"],
      ["Agencies", "Agents", "Users"],
      ["Campaigns", "Publishers", "Calls", "Closed Sales", "Disputes", "Compliance", "Logs"],
      ["Payments", "Reconciliation", "Credits", "Fees", "Ledger", "Invoices", "Plans", "Revenue"],
      ["CMS", "Scripts", "Tutorials", "Settings", "Products", "System Settings", "Support"],
    ]);
  });

  it("does not duplicate the Calls tabs (Leads / Recordings) as rail items", () => {
    const adminHrefs = navHrefs(adminNavGroups);
    expect(adminHrefs).not.toContain("/dashboard/calls?tab=leads");
    expect(adminHrefs).not.toContain("/dashboard/calls?tab=recordings");
    expect(adminHrefs.filter((h) => h.startsWith("/dashboard/calls"))).toEqual(["/dashboard/calls"]);
  });

  it("keeps every link that existed before the regroup (agent + admin)", () => {
    const agentHrefs = navHrefs(agentNavGroups);
    for (const href of [
      "/dashboard",
      "/dashboard/take-calls",
      "/dashboard/calls",
      "/dashboard/wallet/agent",
      "/dashboard/agent-campaigns",
      "/dashboard/scripts",
      "/dashboard/tutorials",
      "/dashboard/reports",
      "/dashboard/closed-sales",
      "/dashboard/support",
      "/dashboard/settings",
    ]) {
      expect(agentHrefs).toContain(href);
    }

    const adminHrefs = navHrefs(adminNavGroups);
    for (const href of [
      "/dashboard/admin",
      "/dashboard/calls",
      "/dashboard/admin/closed-sales",
      "/dashboard/campaigns",
      "/dashboard/agents",
      "/dashboard/admin/agencies",
      "/dashboard/admin/publishers",
      "/dashboard/admin/payments",
      "/dashboard/admin/reconciliation",
      "/dashboard/admin/payments?tab=credits",
      "/dashboard/admin/payments?tab=fees",
      "/dashboard/admin/payments?tab=ledger",
      "/dashboard/admin/payments?tab=invoices",
      "/dashboard/admin/disputes",
      "/dashboard/admin/plans",
      "/dashboard/reports",
      "/dashboard/admin/logs",
      "/dashboard/admin/compliance",
      "/dashboard/admin/cms",
      "/dashboard/scripts",
      "/dashboard/tutorials",
      "/dashboard/admin/support",
      "/dashboard/settings",
      "/dashboard/settings/products",
      "/dashboard/admin/users",
      "/dashboard/admin/settings",
    ]) {
      expect(adminHrefs).toContain(href);
    }
  });

  it("has no empty groups, no duplicate links and only dashboard routes", () => {
    for (const groups of [agentNavGroups, adminNavGroups] as NavGroup[][]) {
      for (const group of groups) {
        expect(group.items.length).toBeGreaterThan(0);
        const hrefs = group.items.map((i) => i.href);
        expect(new Set(hrefs).size).toBe(hrefs.length);
        for (const item of group.items) {
          expect(item.href.startsWith("/dashboard")).toBe(true);
          expect(item.label.length).toBeGreaterThan(0);
          expect(item.icon.length).toBeGreaterThan(0);
        }
      }
    }
    const adminHrefs = navHrefs(adminNavGroups);
    expect(new Set(adminHrefs).size).toBe(adminHrefs.length);
    const agentHrefs = navHrefs(agentNavGroups);
    expect(new Set(agentHrefs).size).toBe(agentHrefs.length);
    expect(publisherNav.length).toBe(6);
  });

  it("still resolves ONE active item per route (including the new tab deep links)", () => {
    const adminHrefs = navHrefs(adminNavGroups);
    expect(resolveActiveNavHref("/dashboard/admin", adminHrefs)).toBe("/dashboard/admin");
    expect(resolveActiveNavHref("/dashboard/admin/payments", adminHrefs)).toBe("/dashboard/admin/payments");
    // a tab deep-link href never claims the highlight — its parent page stays active
    expect(navItemMatches("/dashboard/admin/payments", "/dashboard/admin/payments?tab=credits")).toBe(false);
    expect(resolveActiveNavHref("/dashboard/campaigns", adminHrefs)).toBe("/dashboard/campaigns");
    expect(resolveActiveNavHref("/dashboard/calls", adminHrefs)).toBe("/dashboard/calls");
    // Calls-tab links (Leads / Recordings) never steal the Calls highlight
    expect(navItemMatches("/dashboard/calls", "/dashboard/calls?tab=leads")).toBe(false);
    expect(navItemMatches("/dashboard/calls", "/dashboard/calls?tab=recordings")).toBe(false);
    expect(resolveActiveNavHref("/dashboard/admin/revenue", adminHrefs)).toBe("/dashboard/admin/revenue");
    expect(resolveActiveNavHref("/dashboard/settings/products", adminHrefs)).toBe("/dashboard/settings/products");
    expect(resolveActiveNavHref("/dashboard/settings/members", adminHrefs)).toBe("/dashboard/settings");

    const agentHrefs = navHrefs(agentNavGroups);
    expect(resolveActiveNavHref("/dashboard", agentHrefs)).toBe("/dashboard");
    expect(resolveActiveNavHref("/dashboard/wallet/agent", agentHrefs)).toBe("/dashboard/wallet/agent");
    expect(resolveActiveNavHref("/dashboard/agents/subscription", agentHrefs)).toBe("/dashboard/agents/subscription");
    expect(resolveActiveNavHref("/dashboard/notifications", agentHrefs)).toBe("/dashboard/notifications");
    expect(resolveActiveNavHref("/dashboard/feature-requests", agentHrefs)).toBe("/dashboard/feature-requests");
    expect(resolveActiveNavHref("/dashboard/reports", agentHrefs)).toBe("/dashboard/reports");
    expect(resolveActiveNavHref("/dashboard/closed-sales", agentHrefs)).toBe("/dashboard/closed-sales");
    expect(resolveActiveNavHref("/dashboard/take-calls", agentHrefs)).toBe("/dashboard/take-calls");
  });

  it("flattens groups in render order", () => {
    expect(flattenNavGroups(agentNavGroups)[0]).toEqual({
      label: "Home",
      href: "/dashboard",
      icon: "01",
    });
    expect(flattenNavGroups(adminNavGroups).length).toBe(27);
  });
});
