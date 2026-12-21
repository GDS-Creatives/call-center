"use client";

import { Suspense, useState, useEffect } from "react";
import { authClient } from "@/lib/auth-client";
import { showToast } from "@/lib/use-toast";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge, statusVariant } from "@/components/ui/badge";
import EmptyState from "@/components/empty-state";
import { CreditCard } from "lucide-react";

interface AgentPlan {
  id: string;
  name: string;
  price_cents: number;
  call_allowance: number;
  features: Record<string, unknown>;
  active: boolean;
}

interface Subscription {
  id: string;
  plan_id: string;
  status: string;
  calls_used: number;
  start_date: string;
  end_date: string | null;
  auto_renew: boolean;
}

export default function AgentSubscriptionPage() {
  return (
    <Suspense fallback={<div className="dashboard-page"><div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div></div>}>
      <AgentSubscriptionContent />
    </Suspense>
  );
}

function AgentSubscriptionContent() {
  const { data: session } = authClient.useSession();
  const user = session?.user;

  const [plans, setPlans] = useState<AgentPlan[]>([]);
  const [mySubs, setMySubs] = useState<Subscription[]>([]);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [subscribing, setSubscribing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // subscribe=success from Stripe proves payment, NOT activation — the
  // webhook may still be in flight. Verify via reconcile before celebrating.
  const [verifyState, setVerifyState] = useState<"idle" | "verifying" | "active" | "pending">("idle");

  useEffect(() => {
    if (!user) return;
    fetch("/api/v1/me").then(async (res) => {
      if (res.ok) {
        const body = await res.json();
        setAgentId(body.data.agentId ?? null);
      }
    });
  }, [user]);

  const refreshSubs = async (id: string) => {
    const subsBody = await fetch(`/api/v1/agent-subscriptions?agent_id=${id}`).then(r => r.ok ? r.json() : { data: [] });
    setMySubs(subsBody.data ?? []);
  };

  useEffect(() => {
    fetch("/api/v1/agent-plans?active=true").then(r => r.ok ? r.json() : { data: [] }).then((plansBody) => {
      setPlans(plansBody.data ?? []);
      setLoading(false);
    });
    if (agentId) void refreshSubs(agentId);
  }, [agentId]);

  // Post-Stripe verification: ?subscribe=success only proves payment.
  // Reconcile (Stripe-verified) then refetch — the banner tells the truth.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("subscribe") !== "success") return;
    const sessionId = params.get("session_id");
    window.history.replaceState({}, "", "/dashboard/agents/subscription");
    if (!sessionId) {
      setVerifyState("pending");
      return;
    }
    setVerifyState("verifying");
    fetch("/api/v1/payments/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
    }).then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.data?.subscription_active) {
        if (agentId) await refreshSubs(agentId);
        setVerifyState("active");
        showToast("Subscription activated", "success");
      } else {
        setVerifyState("pending");
        showToast(body.message ?? "Payment received — activation pending, refresh shortly", "warning");
      }
    }).catch(() => {
      setVerifyState("pending");
      showToast("Payment received — activation pending, refresh shortly", "warning");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFreeSubscribe = async (planId: string) => {
    setSubscribing(planId);
    setError(null);
    try {
      const res = await fetch("/api/v1/agent-subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id: planId }),
      });
      const body = await res.json();
      if (res.ok) {
        setMySubs((prev) => [body.data, ...prev]);
        showToast("Subscribed", "success");
      } else {
        setError(body.message ?? "Failed to subscribe");
        showToast(body.message ?? "Failed to subscribe", "error");
      }
    } catch {
      setError("Network error");
      showToast("Network error", "error");
    } finally {
      setSubscribing(null);
    }
  };

  const handlePaidSubscribe = async (planId: string) => {
    setSubscribing(planId);
    setError(null);
    try {
      const res = await fetch("/api/v1/agent-subscriptions/create-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id: planId }),
      });
      const body = await res.json();
      if (res.ok && body.data?.url) {
        window.location.href = body.data.url;
      } else {
        setError(body.message ?? "Failed to create checkout");
        showToast(body.message ?? "Failed to create checkout", "error");
        setSubscribing(null);
      }
    } catch {
      setError("Network error");
      showToast("Network error", "error");
      setSubscribing(null);
    }
  };

  if (loading) return (
    <div className="dashboard-page">
      <div className="skeleton skeleton-text u-height-38px u-width-280px" />
      <div className="stack u-gap-var-space-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton skeleton-text" />)}</div>
    </div>
  );

  const activeSub = mySubs.find((s) => s.status === "active");
  const activePlan = activeSub ? plans.find((p) => p.id === activeSub.plan_id) : null;

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Subscriptions"
        title="Subscriptions"
        description="Your plan, call allowance and billing cycle. Upgrade or change plan any time."
        actions={activeSub ? <Badge variant={statusVariant(activeSub.status)}>{activeSub.status}</Badge> : undefined}
      />

      {verifyState === "verifying" && (
        <div className="card u-border-color-var-line u-padding-var-space-5">
          <p className="u-color-var-muted u-font-weight-600 u-margin-0">Verifying payment with Stripe…</p>
        </div>
      )}
      {verifyState === "active" && (
        <div className="card u-border-color-var-accent u-padding-var-space-5">
          <p className="u-color-var-accent u-font-weight-600 u-margin-0">&checkmark; Payment successful! Your subscription is now active.</p>
        </div>
      )}
      {verifyState === "pending" && (
        <div className="card u-padding-var-space-5">
          <p className="u-color-var-orange u-font-weight-600 u-margin-0">Payment received — activation is pending. Refresh this page shortly; no need to pay again.</p>
        </div>
      )}

      {error && <p className="form-error">{error}</p>}

      {activeSub && activePlan ? (
        <section className="card card--spacious" aria-label="Current plan">
          <SectionHeader
            eyebrow="Current plan"
            title={activePlan.name}
            description={`$${(activePlan.price_cents / 100).toFixed(2)} / month · ${activePlan.call_allowance} calls included`}
            actions={<Badge variant={statusVariant(activeSub.status)} className="u-text-transform-uppercase">{activeSub.status}</Badge>}
          />
          <div className="u-margin-top-var-space-5 u-display-grid u-grid-template-columns-repeat-auto-fit-minmax-140px-1fr u-gap-var-space-4">
            <div>
              <p className="text-mono-sm u-margin-0-0-4px u-color-var-muted">CALLS USED</p>
              <p className="u-font-500-22px-var-mono u-margin-0">{activeSub.calls_used} / {activePlan.call_allowance}</p>
              {activePlan.call_allowance > 0 && (
                <progress className="u-margin-top-var-space-2 u-width-100 u-height-4px" value={activeSub.calls_used} max={activePlan.call_allowance} aria-label="Calls used this cycle"></progress>
              )}
            </div>
            <div>
              <p className="text-mono-sm u-margin-0-0-4px u-color-var-muted">START DATE</p>
              <p className="u-font-500-18px-var-mono u-margin-0">{new Date(activeSub.start_date).toLocaleDateString()}</p>
            </div>
            <div>
              <p className="text-mono-sm u-margin-0-0-4px u-color-var-muted">RENEWAL</p>
              <p className="u-font-500-18px-var-mono u-margin-0">{activeSub.auto_renew ? "Auto" : "Manual"}</p>
            </div>
          </div>
        </section>
      ) : (
        <EmptyState
          compact
          icon={<CreditCard size={22} aria-hidden />}
          title="No active subscription"
          message="Choose a plan below to get started."
        />
      )}

      {plans.length > 0 && (
        <section aria-label="Available plans">
          <SectionHeader
            title={activeSub ? "Upgrade or Change Plan" : "Available Plans"}
            description="Plans are billed monthly through Stripe; free plans activate instantly."
          />
          <div className="u-display-grid u-grid-template-columns-repeat-auto-fill-minmax-260px-1fr u-gap-var-space-4 u-margin-top-var-space-4">
            {plans.map((p) => {
              const isCurrentPlan = activeSub?.plan_id === p.id;
              const isFree = p.price_cents === 0;
              return (
                <div
                  key={p.id}
                  className={`card u-padding-var-space-6 u-display-flex u-flex-direction-column u-position-relative${isCurrentPlan ? " u-border-color-var-accent" : ""}`}
                >
                  {isCurrentPlan && (
                    <span className="u-position-absolute u-top-10px u-right-10px u-font-size-var-text-xs u-letter-spacing-1px u-text-transform-uppercase u-color-var-accent">Active</span>
                  )}
                  <h3 className="u-font-500-20px-var-serif u-margin-0-0-var-space-1 u-letter-spacing-0-03em">{p.name}</h3>
                  <p className="u-font-600-36px-1-var-mono u-margin-var-space-3-0-var-space-1 u-letter-spacing-0-05em">
                    ${(p.price_cents / 100).toFixed(2)}
                    <span className="u-font-size-var-text-sm u-font-weight-400 u-color-var-muted u-letter-spacing-0">/mo</span>
                  </p>
                  <p className="text-muted u-margin-0-0-var-space-4">{p.call_allowance.toLocaleString()} calls / month</p>
                  <div className="u-flex-1" />
                  {isCurrentPlan ? (
                    <button className="btn btn-ghost u-width-100" disabled>Current Plan</button>
                  ) : isFree ? (
                    <button
                      className="btn btn-primary u-width-100"
                      onClick={() => handleFreeSubscribe(p.id)}
                      disabled={subscribing === p.id}
                    >
                      {subscribing === p.id ? "Subscribing..." : "Subscribe — Free"}
                    </button>
                  ) : (
                    <button
                      className="btn btn-primary u-width-100"
                      onClick={() => handlePaidSubscribe(p.id)}
                      disabled={subscribing === p.id}
                    >
                      {subscribing === p.id ? "Redirecting..." : `Subscribe — $${(p.price_cents / 100).toFixed(2)}`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
