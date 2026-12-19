"use client";

import { UI_COLORS } from "@/lib/ui-colors";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useRef, useEffect } from "react";
import {
  BarChart3, Bell, BookOpen, Building2, Calendar, CalendarPlus, Disc, FileText,
  GraduationCap, Landmark, Layers, LayoutDashboard, LayoutTemplate, LifeBuoy,
  Lightbulb, LogOut, Megaphone, Newspaper, Phone, PhoneCall, PhoneOff, Radio, Receipt, Scale, Settings,
  Shield, SlidersHorizontal, TrendingUp, UserPlus, Users, Wallet, Dot,
  type LucideIcon,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { showToast, useToast } from "@/lib/use-toast";
import { ensureAgentProfile } from "@/server/services/agent-onboarding";
import { useSocket } from "@/lib/use-socket";
import { PRESENCE_HEARTBEAT_MS } from "@/lib/presence";
import Softphone from "@/components/softphone";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Sidebar } from "@/components/ui/sidebar";
import { NavItem } from "@/components/ui/nav-item";
import { resolveActiveNavHref } from "./nav-active";
import "@/styles/dashboard.css";

/** Sidebar icon per legacy nav code (expanded: icon + label, collapsed rail: icon only). */
const NAV_ICONS: Record<string, LucideIcon> = {
  "01": LayoutDashboard, "01b": PhoneCall, "03": Megaphone, "01c": CalendarPlus, "01d": Newspaper,
  "06": Phone, "07b": Wallet, "05f": Layers, "05c": FileText, "05h": GraduationCap,
  "09b": LifeBuoy, "09": Bell, "10": Settings, "11": Lightbulb, "04": Building2,
  "05": Users, "02": UserPlus, "03b": Radio, "06c": Scale, "06b": Disc,
  "05g": Receipt, "08b": TrendingUp, "07": BookOpen, "10c": Calendar,
  "08": BarChart3, "11b": LayoutTemplate, "10b": SlidersHorizontal,
  "07c": Landmark, "AA": Shield, "04b": Users, "05e": SlidersHorizontal,
};

function NavIco({ code }: { code: string }) {
  const Ico = NAV_ICONS[code] ?? Dot;
  return <Ico size={16} strokeWidth={2} className="nav-ico" aria-hidden />;
}

function NotificationBadge({ membershipId }: { membershipId: string | null }) {
  const { socket } = useSocket(membershipId);
  const [count, setCount] = useState(0);

  const refresh = () => {
    fetch("/api/v1/notifications").then((res) => {
      if (!res.ok) return;
      res.json().then((body) => {
        const unread = (body.data ?? []).filter((n: { dispatched_at: string | null }) => !n.dispatched_at).length;
        setCount(unread);
      });
    }).catch(() => {});
  };

  useEffect(refresh, []);
  useEffect(() => {
    if (!socket) return;
    socket.on("notification:new", refresh);
    return () => { socket.off("notification:new", refresh); };
  }, [socket]);

  if (count === 0) return null;
  return <span className="badge badge-danger u-margin-left-6px u-font-size-var-text-xs">{count}</span>;
}

interface BellNotification {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  occurred_at: string;
  dispatched_at: string | null;
}

/**
 * Fixed top-right bell rendered in ALL three dashboards (layout-level). The
 * endpoint is role-scoped server-side, so one component serves every role:
 * unread badge + dropdown with the latest ~10, mark-read on click,
 * mark-all-read, and a "View all" link.
 */
function NotificationBell({ membershipId }: { membershipId: string | null }) {
  const { socket } = useSocket(membershipId);
  const [items, setItems] = useState<BellNotification[]>([]);
  const [open, setOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const refresh = () => {
    fetch("/api/v1/notifications").then((res) => {
      if (!res.ok) return;
      res.json().then((body) => setItems(body.data ?? []));
    }).catch(() => {});
  };

  useEffect(refresh, []);
  useEffect(() => {
    if (!socket) return;
    socket.on("notification:new", refresh);
    return () => { socket.off("notification:new", refresh); };
  }, [socket]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const unread = items.filter((n) => !n.dispatched_at).length;
  // Unread first, then newest — cap the dropdown at ~10.
  const latest = [...items]
    .sort((a, b) => Number(!b.dispatched_at) - Number(!a.dispatched_at) || +new Date(b.occurred_at) - +new Date(a.occurred_at))
    .slice(0, 10);

  async function markRead(id: string) {
    const res = await fetch(`/api/v1/notifications/${id}`, { method: "PATCH" });
    if (res.ok) setItems((prev) => prev.map((n) => n.id === id ? { ...n, dispatched_at: new Date().toISOString() } : n));
  }

  async function markAllRead() {
    const res = await fetch("/api/v1/notifications/mark-all-read", { method: "POST" });
    if (res.ok) setItems((prev) => prev.map((n) => ({ ...n, dispatched_at: new Date().toISOString() })));
  }

  function summary(n: BellNotification): string {
    const p = n.payload ?? {};
    const text = (p.message ?? p.subject ?? p.title ?? "") as string;
    if (typeof text === "string" && text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
    return n.topic;
  }

  return (
    <div ref={bellRef} className="u-position-relative">
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => { setOpen((v) => !v); if (!open) refresh(); }}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        title="Notifications"
        style={{ position: "relative", borderRadius: 9999, width: 36, height: 36, display: "grid", placeItems: "center", background: "transparent", border: "1px solid transparent" }}
      >
        <Bell size={16} aria-hidden />
        {unread > 0 && (
          <span className="badge badge-danger" style={{ position: "absolute", top: -6, right: -6, fontSize: 13, minWidth: 18, height: 18, display: "grid", placeItems: "center", borderRadius: 9999 }}>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="card u-position-absolute u-top-44px u-right-0 u-width-340px u-max-width-calc-100vw-32px u-padding-0 u-overflow-hidden">
          <div className="u-display-flex u-align-items-center u-justify-content-space-between u-padding-12px-14px u-border-bottom-1px-solid-var-line">
            <strong className="u-font-size-var-text-xs">Notifications</strong>
            {unread > 0 && <button type="button" className="btn btn-ghost btn-sm u-font-size-var-text-xs" onClick={markAllRead}>Mark all read</button>}
          </div>
          <div className="u-max-height-360px u-overflow-y-auto">
            {latest.length === 0 ? (
              <p className="text-muted u-font-size-var-text-xs u-padding-16px-14px u-margin-0">No notifications yet.</p>
            ) : (
              latest.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => { if (!n.dispatched_at) void markRead(n.id); }}
                  style={{ display: "flex", gap: 10, width: "100%", textAlign: "left", padding: "10px 14px", background: n.dispatched_at ? "transparent" : UI_COLORS.value_qu3c2z, border: "none", borderBottom: "1px solid var(--line)", cursor: "pointer", color: "var(--ink)" }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: "50%", marginTop: 5, flexShrink: 0, background: n.dispatched_at ? "var(--line)" : "var(--cyan)" }} />
                  <span className="u-min-width-0">
                    <span style={{ display: "block", fontSize: 13, fontWeight: n.dispatched_at ? 400 : 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summary(n)}</span>
                    <span className="text-muted u-display-block u-font-size-var-text-xs u-margin-top-2px">{n.topic} · {new Date(n.occurred_at).toLocaleString()}</span>
                  </span>
                </button>
              ))
            )}
          </div>
          <Link href="/dashboard/notifications" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm u-width-100 u-justify-content-center u-border-radius-0 u-border-top-1px-solid-var-line">
            View all →
          </Link>
        </div>
      )}
    </div>
  );
}

/**
 * Sticky top-right action cluster beside the bell (all dashboards): logout
 * for everyone, Go Online/Offline for agents only. Surfaces the funding-gate
 * 422 message when an unfunded agent tries to go online.
 */
function TopActions({
  showOnline,
  agentId,
  agentAvailability,
  availToggling,
  onToggleAvailability,
  onSignOut,
}: {
  showOnline: boolean;
  agentId: string | null;
  agentAvailability: string;
  availToggling: boolean;
  onToggleAvailability: () => void;
  onSignOut: () => void;
}) {
  const online = agentAvailability === "available";
  const pill: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    borderRadius: 9999,
    height: 36,
    padding: "0 12px",
    fontSize: 13,
    fontWeight: 700,
    background: "transparent",
    border: "1px solid transparent",
    color: "var(--ink)",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
  return (
    <div className="u-display-flex u-gap-var-space-1 u-align-items-center">
      {showOnline && (
        <button
          type="button"
          onClick={onToggleAvailability}
          disabled={availToggling || !agentId}
          title={online ? "Go offline" : "Go online and start receiving calls"}
          aria-label={online ? "Go offline" : "Go online"}
          style={pill}
        >
          <span
            aria-hidden
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: online ? "var(--success)" : "var(--muted)",
              boxShadow: online ? "0 0 6px var(--success)" : "none",
            }}
          />
          {online ? <PhoneOff size={13} aria-hidden /> : <Phone size={13} aria-hidden />}
          {availToggling ? "…" : online ? "Online" : "Go Online"}
        </button>
      )}
      <button
        type="button"
        onClick={onSignOut}
        title="Log out"
        aria-label="Log out"
        style={{ ...pill, width: 36, padding: 0, justifyContent: "center" }}
      >
        <LogOut size={15} aria-hidden />
      </button>
    </div>
  );
}

const agentNav = [
  { label: "Home", href: "/dashboard", icon: "01" },
  { label: "Take Calls", href: "/dashboard/take-calls", icon: "01b" },
  { label: "Calls", href: "/dashboard/calls", icon: "06" },
  { label: "Wallet", href: "/dashboard/wallet/agent", icon: "07b" },
  { label: "Campaigns", href: "/dashboard/agent-campaigns", icon: "03" },
  { label: "Scripts", href: "/dashboard/scripts", icon: "05c" },
  { label: "Training", href: "/dashboard/tutorials", icon: "05h" },
  { label: "Reports", href: "/dashboard/reports", icon: "08" },
  { label: "Support", href: "/dashboard/support", icon: "09b" },
  { label: "Settings", href: "/dashboard/settings", icon: "10" },
];

const adminNavGroups = [
  {
    label: "Command", items: [
      { label: "Overview", href: "/dashboard/admin", icon: "01" },
    ]
  },
  {
    label: "Calls", items: [
      { label: "Calls", href: "/dashboard/calls", icon: "06" },
    ]
  },
  {
    label: "Campaigns", items: [
      { label: "Campaigns", href: "/dashboard/campaigns", icon: "03" },
    ]
  },
  {
    label: "Agents", items: [
      { label: "Agents", href: "/dashboard/agents", icon: "05" },
    ]
  },
  {
    label: "Agencies", items: [
      { label: "Agencies", href: "/dashboard/admin/agencies", icon: "04" },
    ]
  },
  {
    label: "Publishers", items: [
      { label: "Publishers", href: "/dashboard/admin/publishers", icon: "03b" },
    ]
  },
  {
    label: "Payments", items: [
      { label: "Payments", href: "/dashboard/admin/payments", icon: "07c" },
      { label: "Reconciliation", href: "/dashboard/admin/reconciliation", icon: "07c" },
      { label: "Credits", href: "/dashboard/admin/payments?tab=credits", icon: "07" },
      { label: "Fees", href: "/dashboard/admin/payments?tab=fees", icon: "07d" },
      { label: "Ledger", href: "/dashboard/admin/payments?tab=ledger", icon: "07" },
      { label: "Invoices", href: "/dashboard/admin/payments?tab=invoices", icon: "08b" },
      { label: "Disputes", href: "/dashboard/admin/disputes", icon: "06c" },
    ]
  },
  {
    label: "Plans", items: [
      { label: "Plans", href: "/dashboard/admin/plans", icon: "05f" },
    ]
  },
  {
    label: "Reports", items: [
      { label: "Reports", href: "/dashboard/reports", icon: "08" },
    ]
  },
  {
    label: "Logs", items: [
      { label: "Logs", href: "/dashboard/admin/logs", icon: "09" },
    ]
  },
  {
    label: "Compliance", items: [
      { label: "Compliance", href: "/dashboard/admin/compliance", icon: "09c" },
    ]
  },
  {
    label: "Content", items: [
      { label: "Content", href: "/dashboard/admin/cms", icon: "11b" },
      { label: "Scripts", href: "/dashboard/scripts", icon: "05c" },
      { label: "Tutorials", href: "/dashboard/tutorials", icon: "05h" },
    ]
  },
  {
    label: "Support", items: [
      { label: "Support", href: "/dashboard/admin/support", icon: "09b" },
    ]
  },
  {
    label: "Settings", items: [
      { label: "Settings", href: "/dashboard/settings", icon: "10" },
      { label: "Products", href: "/dashboard/settings/products", icon: "05e" },
      { label: "Users", href: "/dashboard/admin/users", icon: "04b" },
      { label: "System Settings", href: "/dashboard/admin/settings", icon: "10b" },
    ]
  },
];

const publisherNav = [
  { label: "Overview", href: "/dashboard/publisher", icon: "01" },
  { label: "Campaigns", href: "/dashboard/publisher/campaigns", icon: "03" },
  { label: "Calls", href: "/dashboard/publisher/calls", icon: "06" },
  { label: "Payouts", href: "/dashboard/publisher/payouts", icon: "07" },
  // Scripts removed from the publisher portal (agent/admin-only content).
  { label: "Tutorials", href: "/dashboard/tutorials", icon: "05h" },
  { label: "Settings", href: "/dashboard/publisher/settings", icon: "10" },
];

// Agent-only areas publishers must never sit in (their portal is
// /dashboard/publisher/*; shared pages like scripts/tutorials/
// notifications/support stay open — APIs still enforce per-route).
const AGENT_ONLY_PREFIXES = [
  "/dashboard/calls",
  "/dashboard/agents",
  "/dashboard/recordings",
  "/dashboard/take-calls",
  "/dashboard/agent-campaigns",
  "/dashboard/onboarding",
  "/dashboard/wallet",
  "/dashboard/settings",
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const user = session?.user;
  const [serverRole, setServerRole] = useState<string | null>(null);
  const [isHead, setIsHead] = useState(false);
  const [roleReady, setRoleReady] = useState(false);
  const clientRole = (user as { role?: string } | undefined)?.role;
  // Server truth (DB) wins once loaded. Until roleReady resolves we render NO
  // role-specific nav — previously the agent nav painted first for admins
  // (wrong-role first paint on login). role === null → skeleton.
  const role = roleReady ? (serverRole ?? clientRole ?? null) : null;
  const isAdmin = role === "admin";
  const isPublisher = role === "publisher";
  const initials = user?.name?.split(" ").map((n) => n[0]).join("").toUpperCase() ?? "??";
  const { toasts, dismiss } = useToast();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  // SSR-safe: server renders expanded, the stored preference applies once
  // mounted. Reading localStorage in the initializer mismatches the server
  // HTML and throws a hydration error for stored-collapsed users.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem("cc-sidebar-collapsed") === "1") setSidebarCollapsed(true);
    } catch {
      /* storage unavailable (private mode) — expanded is fine */
    }
  }, []);
  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("cc-sidebar-collapsed", next ? "1" : "0");
      } catch {
        /* storage unavailable (private mode) — collapse still works for the session */
      }
      return next;
    });
  }
  const [membershipId, setMembershipId] = useState<string | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [agentAvailability, setAgentAvailability] = useState<string>("offline");
  const [availToggling, setAvailToggling] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Shared availability toggle (sidebar dropdown + sticky top-bar button).
  // Surfaces the funding-gate 422 so unfunded agents learn why they can't go online.
  // Device gate: going online requires the mic+speaker check (Take Calls
  // checklist), which is verified per-browser and stored under
  // cc-device-ready:<agentId>. Without it the agent would receive calls on
  // a browser with untested audio, so we block + redirect instead.
  function deviceVerified(): boolean {
    if (!agentId) return false;
    try {
      return window.localStorage.getItem(`cc-device-ready:${agentId}`) === "1";
    } catch {
      return false;
    }
  }
  async function toggleAvailability() {
    if (!agentId || availToggling) return;
    const next = agentAvailability === "available" ? "offline" : "available";
    if (next === "available" && !deviceVerified()) {
      showToast("Test your mic & speaker on Take Calls first", "warning");
      setDropdownOpen(false);
      router.push("/dashboard/take-calls");
      return;
    }
    setAvailToggling(true);
    try {
      const res = await fetch(`/api/v1/agents/${agentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ availability: next }),
      });
      if (res.ok) {
        setAgentAvailability(next);
      } else {
        const body = await res.json().catch(() => ({}));
        showToast(body.message ?? "Failed to update availability", "error");
      }
    } catch {
      showToast("Network error updating availability", "error");
    }
    setAvailToggling(false);
  }

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Pending invite from the signup / invite link — one attempt per session,
  // as soon as the session exists. Kept apart from the role bootstrap so a
  // slow invite POST can never hold the sidebar.
  useEffect(() => {
    if (!user) return;
    const pendingInvite = localStorage.getItem("pending_invite");
    if (!pendingInvite) return;
    // Keep the token until the accept succeeds: a 409 SWITCH_REQUIRED
    // (agency member linking as publisher) must stay retryable and VISIBLE
    // instead of dying silently.
    fetch(`/api/v1/invites/${pendingInvite}/accept`, { method: "POST" }).then(async (res) => {
      if (res.ok) {
        localStorage.removeItem("pending_invite");
      } else {
        const body = await res.json().catch(() => ({} as { message?: string }));
        showToast(body.message ?? "Invite could not be accepted — contact support", "error");
      }
    }).catch(() => {
      showToast("Invite accept failed — check connection and reload", "error");
    });
  }, [user]);

  // Role bootstrap — starts on MOUNT (the /api/v1/me cookie is present whether
  // or not the client session hook has resolved yet, so this runs in parallel
  // with useSession instead of behind it).
  //
  // ORDER MATTERS: `setRoleReady(true)` fires the moment `/api/v1/me` has
  // answered — the server role is the truth the sidebar needs. The agent-only
  // follow-up (profile auto-create, availability read) used to run BEFORE
  // it, which held the sidebar skeleton (and the generic "Console" label)
  // for seconds on every full page load. It now continues in the background.
  const ensuredAgentRow = useRef(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let data: {
        user?: { role?: string; email?: string };
        membership?: { id?: string } | null;
        isHead?: boolean;
        agentId?: string | null;
        publisherId?: string | null;
        publisher?: { id?: string } | null;
      } | null = null;
      try {
        const res = await fetch("/api/v1/me");
        if (res.ok) {
          const body = await res.json();
          data = body.data ?? null;
        }
      } catch {
        /* role stays unresolved → the sidebar keeps its skeleton, never a guess */
      }
      if (cancelled) return;

      let resolvedRole: string | null = null;
      let resolvedAgentId: string | null = null;
      if (data) {
        // Prefer explicit publisher linkage over stale role string
        if (data.publisherId) resolvedRole = "publisher";
        else if (data.publisher?.id) resolvedRole = "publisher";
        else if (data.user?.role) resolvedRole = data.user.role;
        setServerRole(resolvedRole);
        setIsHead(data.isHead === true);
        setMembershipId(data.membership?.id ?? null);
        resolvedAgentId = data.agentId ?? null;
        setAgentId(resolvedAgentId);
      }
      // Server truth is known — let the sidebar paint now.
      setRoleReady(true);
      if (!data) return;

      // Ensures a pending agent row exists for fresh signups (membership-less
      // users included) — one shot per session, best-effort. Without this,
      // no-invite signups never appear in Admin -> Agents until they happen to
      // open Take Calls.
      if (resolvedRole === "agent" && !resolvedAgentId && !ensuredAgentRow.current) {
        ensuredAgentRow.current = true;
        try {
          // Signup preferences (products + licensed states) are stashed by
          // the signup wizard and applied to the lazily created agent row
          // here. A selection made for another account is never applied.
          const result = await ensureAgentProfile({
            endpoint: "/api/v1/agents/auto-create",
            signedInEmail: data.user?.email ?? null,
            allowEmpty: true,
            clearOnSuccess: true,
          });
          if (result.agentId && !cancelled) {
            resolvedAgentId = result.agentId;
            setAgentId(result.agentId);
          }
        } catch { /* best-effort; Take Calls button covers the rest */ }
      }
      if (resolvedAgentId && !cancelled) {
        try {
          const agentRes = await fetch(`/api/v1/agents/${resolvedAgentId}`);
          if (agentRes.ok) {
            const agentBody = await agentRes.json();
            if (!cancelled) setAgentAvailability(agentBody.data.availability ?? "offline");
          }
        } catch { /* availability stays "offline" until the next load */ }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!user || sessionPending || !roleReady) return;
    if (isAdmin && pathname === "/dashboard") {
      router.replace("/dashboard/admin");
    } else if (isPublisher && pathname === "/dashboard") {
      router.replace("/dashboard/publisher");
    } else if (isPublisher && AGENT_ONLY_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
      router.replace("/dashboard/publisher");
    } else if (!isAdmin && pathname.startsWith("/dashboard/admin")) {
      router.replace("/dashboard");
    } else if (!isPublisher && pathname.startsWith("/dashboard/publisher")) {
      router.replace("/dashboard");
    }
  }, [user, sessionPending, roleReady, isAdmin, isPublisher, pathname, router]);

  // Self-heal (mirrors Take Calls): an agent left online from an earlier
  // session whose mic+speaker check is missing on THIS browser is forced
  // offline once, so stale online presence can't receive calls with
  // untested audio. Skipped on the Take Calls page itself (it heals there
  // with full checklist context).
  const layoutHealDone = useRef(false);
  useEffect(() => {
    if (layoutHealDone.current) return;
    if (!agentId || isAdmin || isPublisher) return;
    if (agentAvailability !== "available") return;
    if (pathname.startsWith("/dashboard/take-calls")) return;
    let verified = false;
    try {
      verified = window.localStorage.getItem(`cc-device-ready:${agentId}`) === "1";
    } catch { /* storage unavailable — leave presence alone */ return; }
    if (verified) return;
    layoutHealDone.current = true;
    fetch(`/api/v1/agents/${agentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ availability: "offline" }),
    }).then(async (res) => {
      if (res.ok) {
        setAgentAvailability("offline");
        showToast("You were set offline — test mic & speaker on Take Calls to go back online", "warning");
      }
    }).catch(() => {});
  }, [agentId, agentAvailability, isAdmin, isPublisher, pathname]);

  // Presence heartbeat: `availability` alone survives a closed/killed tab, so
  // the server only trusts it while this dashboard keeps beating. Sent from
  // every agent page (not only the toggle) because Take Calls owns its own
  // availability state; the server ignores beats for offline rows. Wake/focus
  // beats close the gap after a suspended tab or laptop sleep.
  useEffect(() => {
    if (!agentId || isAdmin || isPublisher || !roleReady) return;
    let stopped = false;
    const beat = () => {
      if (stopped) return;
      void fetch("/api/v1/agent/presence", { method: "POST" }).catch(() => {});
    };
    beat();
    const timer = window.setInterval(beat, PRESENCE_HEARTBEAT_MS);
    const onWake = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [agentId, isAdmin, isPublisher, roleReady]);

  // PresenceGC: logout / last-tab-close / browser quit drops the agent to
  // offline so stale Online presence stops attracting calls nobody answers.
  // Tab-counted in localStorage: closing one of several tabs keeps the rest
  // live; only the last tab out reports. pagehide also fires on reload —
  // that's accepted (one tap to go back online) because close vs reload is
  // indistinguishable, and a stale Online is worse than a fresh Offline.
  // Only fires while locally available (never downgrades an offline agent).
  useEffect(() => {
    if (!agentId || isAdmin || isPublisher) return;
    const KEY = "cc-open-tabs";
    const count = (delta: number): number => {
      try {
        const n = Math.max(0, (parseInt(localStorage.getItem(KEY) ?? "0", 10) || 0) + delta);
        localStorage.setItem(KEY, String(n));
        return n;
      } catch {
        return 1;
      }
    };
    count(1);
    const goOffline = () => {
      if (agentAvailability !== "available") return;
      try {
        void fetch(`/api/v1/agents/${agentId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ availability: "offline" }),
          keepalive: true,
        });
      } catch { /* last-gasp beacon — never blocks unload */ }
    };
    const onPageHide = () => {
      const remaining = count(-1);
      if (remaining === 0) goOffline();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      count(-1);
    };
  }, [agentId, agentAvailability, isAdmin, isPublisher]);

  async function handleSignOut() {
    setDropdownOpen(false);
    // Leave no stale presence behind: offline first, then sign out.
    try {
      if (agentId && !isAdmin && !isPublisher) {
        await fetch(`/api/v1/agents/${agentId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ availability: "offline" }),
        }).catch(() => undefined);
      }
    } catch { /* sign-out proceeds regardless */ }
    try {
      await authClient.signOut();
    } catch {
      // If the sign-out API call fails (e.g. network error), the httpOnly
      // session cookie persists and middleware would redirect /login back
      // to /dashboard. Force-clear the cookie client-side, then hard reload.
      document.cookie = "better-auth.session_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax";
      document.cookie = "__session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax";
    } finally {
      window.location.href = "/login";
    }
  }

  /** Single brand lockup for the sidebar. Rendered ONCE by the outer
   * <Sidebar> — the previous code rendered a second <Sidebar> inside the nav
   * which produced the duplicated logo, duplicated section label and a
   * floating collapse button in the middle of the rail. */
  const sidebarBrand = (
    <Link href="/" aria-label="Coverage Calls home" className="sidebar-brand">
      <img src="/images/coveragecallsfinal.png" alt="Coverage Calls" className="sidebar-logo-full" />
      <img src="/images/coveragefavicon.png" alt="Coverage Calls" className="sidebar-logo-mark" />
    </Link>
  );

  /** Renders the nav items for the active role. The <Sidebar> chrome (brand,
   * section label, operator, collapse toggle) is owned by the outer shell so
   * it can never be duplicated. */
  function renderNav() {
    // Role unknown (session/server still resolving): skeleton only, never a
    // wrong-role nav. Fixes the login flash where admins briefly saw the
    // agent sidebar.
    if (!roleReady || !role) {
      return (
        <div className="stack u-gap-var-space-2 u-padding-4px-2px" aria-hidden>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton skeleton-text u-height-30px" />
          ))}
        </div>
      );
    }
    if (isPublisher) {
      const activeHref = resolveActiveNavHref(pathname, publisherNav.map((item) => item.href));
      return (
        <>
          {publisherNav.map((item) => (
            <NavItem key={item.href} href={item.href} label={item.label} icon={item.icon} active={activeHref === item.href}>
              {item.href === "/dashboard/notifications" && <NotificationBadge membershipId={membershipId} />}
            </NavItem>
          ))}
        </>
      );
    }
    if (isAdmin) {
      // ONE active item across every group: the most specific match on the
      // real pathname (index routes match only themselves — see nav-active).
      const activeHref = resolveActiveNavHref(
        pathname,
        adminNavGroups.flatMap((group) => group.items.map((item) => item.href)),
      );
      return (
        <>
          {adminNavGroups.map((group) => {
            // Single-item groups render as a plain link: repeating the group
            // name as a heading above an identically named item was the main
            // source of sidebar noise.
            const showHeading = group.items.length > 1;
            return (
              <div key={group.label} className="sidebar-group">
                {showHeading && <span className="nav-section-label">{group.label}</span>}
                {group.items.map((item) => (
                  <NavItem
                    key={item.href}
                    href={item.href}
                    label={item.label}
                    icon={item.icon}
                    active={activeHref === item.href}
                  >
                    {item.href === "/dashboard/notifications" && <NotificationBadge membershipId={membershipId} />}
                  </NavItem>
                ))}
              </div>
            );
          })}
        </>
      );
    }
    const activeHref = resolveActiveNavHref(pathname, agentNav.map((item) => item.href));
    const financeGrouped = new Set(["/dashboard/wallet/agent", "/dashboard/agents/subscription"]);
    const financeItems = agentNav.filter((i) => financeGrouped.has(i.href));
    const mainItems = agentNav.filter((i) => !financeGrouped.has(i.href));
    return (
      <>
        {mainItems.slice(0, 5).map((item) => (
          <NavItem key={item.href} href={item.href} label={item.label} icon={item.icon} active={activeHref === item.href}>
            {item.href === "/dashboard/notifications" && <NotificationBadge membershipId={membershipId} />}
          </NavItem>
        ))}
        <div className="sidebar-billing">
          <span className="nav-section-label">Billing</span>
          {financeItems.map((item) => (
            <NavItem key={item.href} href={item.href} label={item.label} icon={item.icon} active={activeHref === item.href} />
          ))}
        </div>
        {mainItems.slice(5).map((item) => (
          <NavItem key={item.href} href={item.href} label={item.label} icon={item.icon} active={activeHref === item.href}>
            {item.href === "/dashboard/notifications" && <NotificationBadge membershipId={membershipId} />}
          </NavItem>
        ))}
      </>
    );
  }

  function renderOperator() {
    return (
      <button
        className="operator-trigger"
        onClick={() => setDropdownOpen(!dropdownOpen)}
        aria-haspopup="true"
        aria-expanded={dropdownOpen}
      >
        <span className="avatar">{initials}</span>
        <div>
          <strong>{user?.name ?? "Operator"}</strong>
          <small>{user?.email ?? ""}</small>
        </div>
        <span className="online-dot" style={{ background: agentAvailability === "available" ? "var(--accent)" : "var(--muted)" }} />
        <span className={`chevron${dropdownOpen ? " open" : ""}`}>▾</span>
      </button>
    );
  }

  return (
    <div className="console u-position-relative" data-role={isAdmin ? "admin" : isPublisher ? "publisher" : "agent"}>
      <div aria-hidden className="console-topline" />
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={toggleSidebar}
        brand={sidebarBrand}
        agencyLabel={!role ? undefined : isAdmin ? "Admin Console" : isPublisher ? "Publisher Portal" : "Operations Console"}
        operator={renderOperator()}
      >
        {renderNav()}
      </Sidebar>
      <section className="console-main">
        {children}
      </section>
      {/* Single header capsule (all dashboards): online toggle + logout + bell
          share one pill background instead of three floating buttons. */}
      {user && (
        <div className="console-actions">
          <TopActions
            showOnline={!isAdmin && !isPublisher}
            agentId={agentId}
            agentAvailability={agentAvailability}
            availToggling={availToggling}
            onToggleAvailability={toggleAvailability}
            onSignOut={handleSignOut}
          />
          <NotificationBell membershipId={membershipId} />
          <ThemeToggle />
        </div>
      )}
      {!isAdmin && !isPublisher && <Softphone membershipId={membershipId} agentId={agentId} />}
      {toasts.length > 0 && (
        <div style={{ position: "fixed", bottom: "var(--space-6)", right: "var(--space-6)", display: "flex", flexDirection: "column", gap: 8, zIndex: 9999 }}>
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.type === "success" ? "toast-success" : t.type === "error" ? "toast-error" : t.type === "warning" ? "toast-warning" : "toast-info"}`} onClick={() => dismiss(t.id)} style={{ cursor: "pointer" }}>
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
