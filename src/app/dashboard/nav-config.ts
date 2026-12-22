/**
 * Dashboard sidebar information architecture (pure data, unit-tested).
 *
 * One place for the three role navs so the grouping, order and labels stay
 * consistent and every link is verified reachable (see nav-config.test.ts).
 * Icons are referenced by short codes resolved by `NAV_ICONS` in layout.tsx.
 *
 * Regrouping rules:
 *  - Same links as before, just organised into clear headings.
 *  - Query-string hrefs (payments tabs, Calls-tab links) are real deep links;
 *    `resolveActiveNavHref` never highlights them (their parent page stays
 *    active) — the existing rule in nav-active.ts.
 */

export interface NavLink {
  label: string;
  href: string;
  /** Icon code resolved by layout.tsx's NAV_ICONS map. */
  icon: string;
}

export interface NavGroup {
  label: string;
  items: NavLink[];
}

/**
 * Agent console — Workspace · Money · Resources · Account.
 * Includes Reports (added 2026-12-20) and the three pages that exist but were
 * hidden behind stale Phase-A redirects (Subscriptions / Notifications /
 * Feature Requests — see proxy.ts).
 */
export const agentNavGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { label: "Home", href: "/dashboard", icon: "01" },
      { label: "Take Calls", href: "/dashboard/take-calls", icon: "01b" },
      { label: "Calls", href: "/dashboard/calls", icon: "06" },
      { label: "Campaigns", href: "/dashboard/agent-campaigns", icon: "03" },
      { label: "Reports", href: "/dashboard/reports", icon: "08" },
      { label: "Closed Sales", href: "/dashboard/closed-sales", icon: "trophy" },
    ],
  },
  {
    label: "Money",
    items: [
      { label: "Wallet", href: "/dashboard/wallet/agent", icon: "07b" },
      { label: "Subscriptions", href: "/dashboard/agents/subscription", icon: "sub" },
    ],
  },
  {
    label: "Resources",
    items: [
      { label: "Scripts", href: "/dashboard/scripts", icon: "05c" },
      { label: "Training", href: "/dashboard/tutorials", icon: "05h" },
    ],
  },
  {
    label: "Account",
    items: [
      { label: "Notifications", href: "/dashboard/notifications", icon: "09" },
      { label: "Support", href: "/dashboard/support", icon: "09b" },
      { label: "Settings", href: "/dashboard/settings", icon: "10" },
      { label: "Feature Requests", href: "/dashboard/feature-requests", icon: "11" },
    ],
  },
];

/**
 * Admin console — Command · People · Operations · Money · System.
 * Every link from the previous 14-group nav is preserved; Revenue is a live
 * page that was missing from the rail, and retired pages that redirect away
 * (Admin Calendar → Overview, Admin Fees → Payments tab, Admin Skills →
 * Products) are represented by their live destination only.
 *
 * Leads and Recordings are deliberately NOT separate rail items: both are
 * tabs of the Calls page (`/dashboard/calls?tab=leads|recordings`) and were
 * duplicated next to Calls. The Calls entry owns them; `resolveActiveNavHref`
 * keeps Calls highlighted on a tab deep link.
 */
export const adminNavGroups: NavGroup[] = [
  {
    label: "Command",
    items: [
      { label: "Overview", href: "/dashboard/admin", icon: "01" },
      { label: "Reports", href: "/dashboard/reports", icon: "08" },
    ],
  },
  {
    label: "People",
    items: [
      { label: "Agencies", href: "/dashboard/admin/agencies", icon: "04" },
      { label: "Agents", href: "/dashboard/agents", icon: "usercheck" },
      { label: "Users", href: "/dashboard/admin/users", icon: "04b" },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Campaigns", href: "/dashboard/campaigns", icon: "03" },
      { label: "Publishers", href: "/dashboard/admin/publishers", icon: "03b" },
      { label: "Calls", href: "/dashboard/calls", icon: "06" },
      { label: "Closed Sales", href: "/dashboard/admin/closed-sales", icon: "trophy" },
      { label: "Disputes", href: "/dashboard/admin/disputes", icon: "06c" },
      { label: "Compliance", href: "/dashboard/admin/compliance", icon: "AA" },
      { label: "Logs", href: "/dashboard/admin/logs", icon: "log" },
    ],
  },
  {
    label: "Money",
    items: [
      { label: "Payments", href: "/dashboard/admin/payments", icon: "07c" },
      { label: "Reconciliation", href: "/dashboard/admin/reconciliation", icon: "recon" },
      { label: "Credits", href: "/dashboard/admin/payments?tab=credits", icon: "credit" },
      { label: "Fees", href: "/dashboard/admin/payments?tab=fees", icon: "fee" },
      { label: "Ledger", href: "/dashboard/admin/payments?tab=ledger", icon: "07" },
      { label: "Invoices", href: "/dashboard/admin/payments?tab=invoices", icon: "inv" },
      { label: "Plans", href: "/dashboard/admin/plans", icon: "05f" },
      { label: "Revenue", href: "/dashboard/admin/revenue", icon: "08b" },
    ],
  },
  {
    label: "System",
    items: [
      { label: "CMS", href: "/dashboard/admin/cms", icon: "11b" },
      { label: "Scripts", href: "/dashboard/scripts", icon: "05c" },
      { label: "Tutorials", href: "/dashboard/tutorials", icon: "05h" },
      { label: "Settings", href: "/dashboard/settings", icon: "10" },
      { label: "Products", href: "/dashboard/settings/products", icon: "box" },
      { label: "System Settings", href: "/dashboard/admin/settings", icon: "10b" },
      { label: "Support", href: "/dashboard/admin/support", icon: "09b" },
    ],
  },
];

/** Publisher portal — unchanged flat list (6 links). */
export const publisherNav: NavLink[] = [
  { label: "Overview", href: "/dashboard/publisher", icon: "01" },
  { label: "Campaigns", href: "/dashboard/publisher/campaigns", icon: "03" },
  { label: "Calls", href: "/dashboard/publisher/calls", icon: "06" },
  { label: "Payouts", href: "/dashboard/publisher/payouts", icon: "07" },
  // Scripts removed from the publisher portal (agent/admin-only content).
  { label: "Tutorials", href: "/dashboard/tutorials", icon: "05h" },
  { label: "Settings", href: "/dashboard/publisher/settings", icon: "10" },
];

/** Flatten grouped nav into its links in render order. */
export function flattenNavGroups(groups: NavGroup[]): NavLink[] {
  return groups.flatMap((group) => group.items);
}

/** Every href for a role nav (input to `resolveActiveNavHref`). */
export function navHrefs(groups: NavGroup[] | NavLink[]): string[] {
  return (Array.isArray(groups) && groups.length > 0 && "items" in groups[0]
    ? flattenNavGroups(groups as NavGroup[])
    : (groups as NavLink[])
  ).map((item) => item.href);
}
