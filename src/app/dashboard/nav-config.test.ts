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
 * Pins for the decluttered sidebar (client ask G4 / Phase F1): 9 agent items
 * and 14 admin items, with absorbed views reachable from their parent pages.
 */
describe("sidebar nav grouping", () => {
  it("groups the agent nav into 9 items across Workspace / Money / Learn / Account", () => {
    expect(agentNavGroups.map((g) => g.label)).toEqual([
      "Workspace",
      "Money",
      "Learn",
      "Account",
    ]);
    expect(agentNavGroups.map((g) => g.items.map((i) => i.label))).toEqual([
      ["Home", "Take Calls", "Calls", "Campaigns", "Reports"],
      ["Wallet"],
      ["Resources"],
      ["Support", "Settings"],
    ]);
    expect(flattenNavGroups(agentNavGroups).length).toBe(9);
  });

  it("groups the admin nav into 14 items across Command / People / Operations / Money / System", () => {
    expect(adminNavGroups.map((g) => g.label)).toEqual([
      "Command",
      "People",
      "Operations",
      "Money",
      "System",
    ]);
    expect(adminNavGroups.map((g) => g.items.map((i) => i.label))).toEqual([
      ["Command", "Reports"],
      ["Agencies", "Agents", "Publishers"],
      ["Calls", "Campaigns", "Compliance", "Logs"],
      ["Payments", "Plans"],
      ["Content", "Support", "Settings"],
    ]);
    expect(flattenNavGroups(adminNavGroups).length).toBe(14);
  });

  it("does not duplicate absorbed views as rail items", () => {
    const agentHrefs = navHrefs(agentNavGroups);
    for (const absorbed of [
      "/dashboard/closed-sales",
      "/dashboard/agents/subscription",
      "/dashboard/notifications",
      "/dashboard/feature-requests",
    ]) {
      expect(agentHrefs).not.toContain(absorbed);
    }

    const adminHrefs = navHrefs(adminNavGroups);
    for (const absorbed of [
      "/dashboard/calls?tab=leads",
      "/dashboard/calls?tab=recordings",
      "/dashboard/admin/users",
      "/dashboard/admin/closed-sales",
      "/dashboard/admin/disputes",
      "/dashboard/admin/reconciliation",
      "/dashboard/admin/payments?tab=credits",
      "/dashboard/admin/payments?tab=fees",
      "/dashboard/admin/payments?tab=ledger",
      "/dashboard/admin/payments?tab=invoices",
      "/dashboard/admin/revenue",
      "/dashboard/admin/cms",
      "/dashboard/scripts",
      "/dashboard/tutorials",
      "/dashboard/settings/products",
    ]) {
      expect(adminHrefs).not.toContain(absorbed);
    }
    expect(adminHrefs).toContain("/dashboard/admin/settings");
    expect(adminHrefs.filter((h) => h.startsWith("/dashboard/calls"))).toEqual(["/dashboard/calls"]);
  });

  it("keeps every core rail destination reachable", () => {
    const agentHrefs = navHrefs(agentNavGroups);
    for (const href of [
      "/dashboard",
      "/dashboard/take-calls",
      "/dashboard/calls",
      "/dashboard/agent-campaigns",
      "/dashboard/reports",
      "/dashboard/wallet/agent",
      "/dashboard/resources",
      "/dashboard/support",
      "/dashboard/settings",
    ]) {
      expect(agentHrefs).toContain(href);
    }

    const adminHrefs = navHrefs(adminNavGroups);
    for (const href of [
      "/dashboard/admin",
      "/dashboard/reports",
      "/dashboard/admin/agencies",
      "/dashboard/agents",
      "/dashboard/admin/publishers",
      "/dashboard/calls",
      "/dashboard/campaigns",
      "/dashboard/admin/compliance",
      "/dashboard/admin/logs",
      "/dashboard/admin/payments",
      "/dashboard/admin/plans",
      "/dashboard/admin/content",
      "/dashboard/admin/support",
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

  it("still resolves ONE active item per route", () => {
    const adminHrefs = navHrefs(adminNavGroups);
    expect(resolveActiveNavHref("/dashboard/admin", adminHrefs)).toBe("/dashboard/admin");
    expect(resolveActiveNavHref("/dashboard/admin/payments", adminHrefs)).toBe("/dashboard/admin/payments");
    expect(navItemMatches("/dashboard/admin/payments", "/dashboard/admin/payments?tab=credits")).toBe(false);
    expect(resolveActiveNavHref("/dashboard/campaigns", adminHrefs)).toBe("/dashboard/campaigns");
    expect(resolveActiveNavHref("/dashboard/calls", adminHrefs)).toBe("/dashboard/calls");
    expect(navItemMatches("/dashboard/calls", "/dashboard/calls?tab=leads")).toBe(false);
    expect(navItemMatches("/dashboard/calls", "/dashboard/calls?tab=recordings")).toBe(false);
    expect(resolveActiveNavHref("/dashboard/admin/content", adminHrefs)).toBe("/dashboard/admin/content");
    expect(resolveActiveNavHref("/dashboard/admin/settings", adminHrefs)).toBe("/dashboard/admin/settings");

    const agentHrefs = navHrefs(agentNavGroups);
    expect(resolveActiveNavHref("/dashboard", agentHrefs)).toBe("/dashboard");
    expect(resolveActiveNavHref("/dashboard/wallet/agent", agentHrefs)).toBe("/dashboard/wallet/agent");
    expect(resolveActiveNavHref("/dashboard/reports", agentHrefs)).toBe("/dashboard/reports");
    expect(resolveActiveNavHref("/dashboard/resources", agentHrefs)).toBe("/dashboard/resources");
    expect(resolveActiveNavHref("/dashboard/closed-sales", agentHrefs)).toBeNull();
    expect(resolveActiveNavHref("/dashboard/take-calls", agentHrefs)).toBe("/dashboard/take-calls");
    expect(resolveActiveNavHref("/dashboard/agents/subscription", agentHrefs)).toBeNull();
    expect(resolveActiveNavHref("/dashboard/notifications", agentHrefs)).toBeNull();
    expect(resolveActiveNavHref("/dashboard/feature-requests", agentHrefs)).toBeNull();
  });

  it("flattens groups in render order", () => {
    expect(flattenNavGroups(agentNavGroups)[0]).toEqual({
      label: "Home",
      href: "/dashboard",
      icon: "01",
    });
    expect(flattenNavGroups(agentNavGroups).length).toBe(9);
    expect(flattenNavGroups(adminNavGroups).length).toBe(14);
  });
});
