"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import CreditsPanel from "./credits-panel";
import FeesPanel from "./fees-panel";
import InvoicesPanel from "./invoices-panel";
import LedgerPanel from "./ledger-panel";
import PaymentsPanel from "./payments-panel";
import { PageHeader } from "@/components/ui/page-header";

export const PAYMENTS_TABS = ["payments", "fees", "credits", "ledger", "invoices"] as const;
export type PaymentsTab = (typeof PAYMENTS_TABS)[number];

const TAB_LABELS: Record<PaymentsTab, string> = {
  payments: "Payments",
  fees: "Fees",
  credits: "Credits",
  ledger: "Ledger",
  invoices: "Invoices",
};

export function parsePaymentsTab(value: string | null): PaymentsTab {
  return PAYMENTS_TABS.includes(value as PaymentsTab)
    ? (value as PaymentsTab)
    : "payments";
}

export function nextPaymentsTab(
  current: PaymentsTab,
  key: string,
): PaymentsTab | null {
  const index = PAYMENTS_TABS.indexOf(current);
  if (key === "ArrowRight") return PAYMENTS_TABS[(index + 1) % PAYMENTS_TABS.length];
  if (key === "ArrowLeft") return PAYMENTS_TABS[(index - 1 + PAYMENTS_TABS.length) % PAYMENTS_TABS.length];
  if (key === "Home") return PAYMENTS_TABS[0];
  if (key === "End") return PAYMENTS_TABS[PAYMENTS_TABS.length - 1];
  return null;
}

export function focusPaymentsTab(
  tab: PaymentsTab,
  focus: (id: string) => void = (id) => document.getElementById(id)?.focus(),
) {
  focus(`${tab}-tab`);
}

export function markPaymentsTabVisited(
  visited: readonly PaymentsTab[],
  tab: PaymentsTab,
): PaymentsTab[] {
  return visited.includes(tab) ? (visited as PaymentsTab[]) : [...visited, tab];
}

export function shouldMountPaymentsPanel(
  visited: readonly PaymentsTab[],
  tab: PaymentsTab,
): boolean {
  return visited.includes(tab);
}

function paymentsTabUrl(currentQuery: string, tab: PaymentsTab): string {
  const params = new URLSearchParams(currentQuery);
  if (tab === "payments") params.delete("tab");
  else params.set("tab", tab);
  const query = params.toString();
  return query ? `?${query}` : window.location.pathname;
}

function AdminPaymentsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const initialTab = parsePaymentsTab(searchParams.get("tab"));
  const [activeTab, setActiveTab] = useState<PaymentsTab>(initialTab);
  const [visited, setVisited] = useState<PaymentsTab[]>([initialTab]);

  // A URL change can come from the browser's back button, a shared link, or
  // a manual address-bar edit. The URL is the source of truth in those cases.
  useEffect(() => {
    const tab = parsePaymentsTab(searchParams.get("tab"));
    setActiveTab(tab);
    setVisited((current) => markPaymentsTabVisited(current, tab));
  }, [queryString, searchParams]);

  function selectTab(tab: PaymentsTab) {
    setActiveTab(tab);
    setVisited((current) => markPaymentsTabVisited(current, tab));
    router.replace(paymentsTabUrl(queryString, tab), { scroll: false });
  }

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, current: PaymentsTab) {
    const next = nextPaymentsTab(current, event.key);
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    focusPaymentsTab(next);
  }

  return (
    <div className="dashboard-page cc-payments-page">
      <PageHeader
        eyebrow="Finance"
        title="Payments"
        description="Stripe top-ups, agent fees, manual credits, the platform ledger and invoices — each view keeps its own filters and exports the exact set on screen."
        actions={
          <>
            <Link href="/dashboard/admin/reconciliation" className="btn btn-secondary btn-sm">
              Reconciliation
            </Link>
            <Link href="/dashboard/admin" className="btn btn-ghost btn-sm">Back to Admin</Link>
          </>
        }
        tabs={
          <div className="tabs" role="tablist" aria-label="Payments views">
            {PAYMENTS_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`${tab}-tab`}
                aria-selected={activeTab === tab}
                aria-controls={`${tab}-panel`}
                tabIndex={activeTab === tab ? 0 : -1}
                className={`tab-trigger${activeTab === tab ? " tab-trigger--active" : ""}`}
                onClick={() => selectTab(tab)}
                onKeyDown={(event) => moveTab(event, tab)}
              >
                {TAB_LABELS[tab]}
              </button>
            ))}
          </div>
        }
      />

      <div className="cc-tabs">
        <div
          role="tabpanel"
          id="payments-panel"
          aria-labelledby="payments-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "payments"}
          tabIndex={0}
        >
          {shouldMountPaymentsPanel(visited, "payments") ? <PaymentsPanel /> : null}
        </div>

        <div
          role="tabpanel"
          id="fees-panel"
          aria-labelledby="fees-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "fees"}
          tabIndex={0}
        >
          {shouldMountPaymentsPanel(visited, "fees") ? <FeesPanel /> : null}
        </div>

        <div
          role="tabpanel"
          id="credits-panel"
          aria-labelledby="credits-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "credits"}
          tabIndex={0}
        >
          {shouldMountPaymentsPanel(visited, "credits") ? <CreditsPanel /> : null}
        </div>

        <div
          role="tabpanel"
          id="ledger-panel"
          aria-labelledby="ledger-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "ledger"}
          tabIndex={0}
        >
          {shouldMountPaymentsPanel(visited, "ledger") ? <LedgerPanel /> : null}
        </div>

        <div
          role="tabpanel"
          id="invoices-panel"
          aria-labelledby="invoices-tab"
          className="cc-tabpanel"
          hidden={activeTab !== "invoices"}
          tabIndex={0}
        >
          {shouldMountPaymentsPanel(visited, "invoices") ? <InvoicesPanel /> : null}
        </div>
      </div>
    </div>
  );
}

export default function AdminPaymentsPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-height-18px u-width-200px" /></div>}>
      <AdminPaymentsInner />
    </Suspense>
  );
}
