/**
 * Dashboard sidebar information architecture (pure data, unit-tested).
 *
 * One place for the three role navs so the grouping, order and labels stay
 * consistent and every link is verified reachable (see nav-config.test.ts).
 * Icons are referenced by short codes resolved in `NAV_ICONS` in layout.tsx.
 *
 * Declutter target (Phase F / client G4): agent 9 items, admin 14 items.
 * Features that used to be separate rail entries stay reachable from their
 * owning page: Closed Sales from Reports, Subscriptions from Wallet,
 * Feature Requests from Support, and the admin finance/people/content views
 * from Payments, Reports, Settings and the Content hub.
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

/** Agent console — 9 items across Workspace / Money / Learn / Account. */
export const agentNavGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { label: "Home", href: "/dashboard", icon: "01" },
      { label: "Take Calls", href: "/dashboard/take-calls", icon: "01b" },
      { label: "Calls", href: "/dashboard/calls", icon: "06" },
      { label: "Campaigns", href: "/dashboard/agent-campaigns", icon: "03" },
      { label: "Reports", href: "/dashboard/reports", icon: "08" },
    ],
  },
  {
    label: "Money",
    items: [
      { label: "Wallet", href: "/dashboard/wallet/agent", icon: "07b" },
    ],
  },
  {
    label: "Learn",
    items: [
      { label: "Resources", href: "/dashboard/resources", icon: "05c" },
    ],
  },
  {
    label: "Account",
    items: [
      { label: "Support", href: "/dashboard/support", icon: "09b" },
      { label: "Settings", href: "/dashboard/settings", icon: "10" },
    ],
  },
];

/**
 * Admin console — 14 items across Command / People / Operations / Money /
 * System. Absorbed views remain available from their parent page:
 *   Reports   → Closed Sales, Revenue, Disputes
 *   Payments  → Fees, Credits, Ledger, Invoices tabs + Reconciliation link
 *   Content   → CMS, Scripts, Tutorials hub
 *   Settings  → Users, Products, Dispositions, Reconciliation shortcuts
 */
export const adminNavGroups: NavGroup[] = [
  {
    label: "Command",
    items: [
      { label: "Command", href: "/dashboard/admin", icon: "01" },
      { label: "Reports", href: "/dashboard/reports", icon: "08" },
    ],
  },
  {
    label: "People",
    items: [
      { label: "Agencies", href: "/dashboard/admin/agencies", icon: "04" },
      { label: "Agents", href: "/dashboard/agents", icon: "usercheck" },
      { label: "Publishers", href: "/dashboard/admin/publishers", icon: "03b" },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Calls", href: "/dashboard/calls", icon: "06" },
      { label: "Campaigns", href: "/dashboard/campaigns", icon: "03" },
      { label: "Compliance", href: "/dashboard/admin/compliance", icon: "AA" },
      { label: "Logs", href: "/dashboard/admin/logs", icon: "log" },
    ],
  },
  {
    label: "Money",
    items: [
      { label: "Payments", href: "/dashboard/admin/payments", icon: "07c" },
      { label: "Plans", href: "/dashboard/admin/plans", icon: "05f" },
    ],
  },
  {
    label: "System",
    items: [
      { label: "Content", href: "/dashboard/admin/content", icon: "11b" },
      { label: "Support", href: "/dashboard/admin/support", icon: "09b" },
      { label: "Settings", href: "/dashboard/admin/settings", icon: "10b" },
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
  return (
    Array.isArray(groups) && groups.length > 0 && "items" in groups[0]
      ? flattenNavGroups(groups as NavGroup[])
      : (groups as NavLink[])
  ).map((item) => item.href);
}
