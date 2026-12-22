"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, CircleDashed, LockKeyhole, Minus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  isIdentitySetupStatus,
  type IdentitySetupStatus,
} from "@/domain/identity-verification";
import styles from "./setup-card.module.css";

export interface SetupStatusData {
  agent_id: string | null;
  identity_status: IdentitySetupStatus;
  approval_status: string | null;
  wallet_balance_cents: number;
  wallet_funded: boolean;
  /**
   * D8: the computed 14-day funding lock. It is derived from the append-only
   * ledger on every read — never a stored flag — and it lifts by itself the
   * moment funds arrive.
   */
  funding_locked: boolean;
  /** D8: whether the computed lock is APPLIED (the environment flag). */
  funding_lock_enforced: boolean;
  /** D8: when the funding clock started (the last funding, else created_at). */
  funding_locked_since: string | null;
  /** D8: days since the funding clock started (null when unknown). */
  days_since_funding: number | null;
  /** D8: the day-10 warning — past the notice period without funding. */
  funding_warning: boolean;
  onboarding_booked: boolean;
  training_done: boolean;
  /** F2: false when the agency has not published any training yet. */
  training_published: boolean;
  can_go_live: boolean;
  blockers: string[];
  products: string[];
  licensed_states: string[];
}

export type SetupStepStatus = "neutral" | "done" | "action" | "ready" | "locked";

export interface SetupStep {
  id: "identity" | "wallet" | "onboarding" | "training" | "go-live";
  title: string;
  detail: string;
  status: SetupStepStatus;
  statusLabel: string;
  cta?: {
    href: string;
    label: string;
  };
  blockers?: string[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function isSetupStatusData(value: unknown): value is SetupStatusData {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<SetupStatusData>;

  return (
    (data.agent_id === null || typeof data.agent_id === "string") &&
    isIdentitySetupStatus(data.identity_status) &&
    (data.approval_status === null || typeof data.approval_status === "string") &&
    typeof data.wallet_balance_cents === "number" &&
    Number.isFinite(data.wallet_balance_cents) &&
    typeof data.wallet_funded === "boolean" &&
    typeof data.funding_locked === "boolean" &&
    typeof data.funding_lock_enforced === "boolean" &&
    (data.funding_locked_since === null ||
      typeof data.funding_locked_since === "string") &&
    (data.days_since_funding === null ||
      (typeof data.days_since_funding === "number" &&
        Number.isFinite(data.days_since_funding))) &&
    typeof data.funding_warning === "boolean" &&
    typeof data.onboarding_booked === "boolean" &&
    typeof data.training_done === "boolean" &&
    typeof data.training_published === "boolean" &&
    typeof data.can_go_live === "boolean" &&
    isStringArray(data.blockers) &&
    isStringArray(data.products) &&
    isStringArray(data.licensed_states)
  );
}

/**
 * Reads the documented API envelope without allowing a malformed or failed
 * response to take down the dashboard.
 */
export async function readSetupResponse(response: {
  ok: boolean;
  json(): Promise<unknown>;
}): Promise<SetupStatusData | null> {
  if (!response.ok) return null;

  try {
    const body = await response.json();
    if (!body || typeof body !== "object") return null;

    const envelope = body as { success?: unknown; data?: unknown };
    if (envelope.success !== true || !isSetupStatusData(envelope.data)) return null;

    return envelope.data;
  } catch {
    return null;
  }
}

export function formatSetupCurrency(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

/**
 * G1 — setup step 01. With identity verification OFF the API reports
 * "not_required" and this step is exactly today's neutral step. With it ON
 * the step reflects the real verdict and offers the Verify identity action;
 * a declined agent sees a clear reason and a support link.
 */
function buildIdentityStep(data: SetupStatusData): SetupStep {
  switch (data.identity_status) {
    case "approved":
      return {
        id: "identity",
        title: "Identity",
        detail: "Your identity is verified.",
        status: "done",
        statusLabel: "Verified",
      };
    case "pending":
      return {
        id: "identity",
        title: "Identity",
        detail: "Verification started — finish your identity check.",
        status: "action",
        statusLabel: "Pending",
        cta: { href: "/dashboard/identity", label: "Verify identity" },
      };
    case "review":
      return {
        id: "identity",
        title: "Identity",
        detail: "Your identity verification is being reviewed by our team.",
        status: "action",
        statusLabel: "In review",
        cta: { href: "/dashboard/identity", label: "View status" },
      };
    case "declined":
      return {
        id: "identity",
        title: "Identity",
        detail:
          "Your identity verification was declined. If you believe this is a mistake, contact support.",
        status: "locked",
        statusLabel: "Declined",
        cta: { href: "/dashboard/support", label: "Contact support" },
      };
    case "expired":
      return {
        id: "identity",
        title: "Identity",
        detail: "Your identity verification expired — start a new check.",
        status: "action",
        statusLabel: "Expired",
        cta: { href: "/dashboard/identity", label: "Verify identity" },
      };
    case "not_yet_verified":
      return {
        id: "identity",
        title: "Identity",
        detail: "Verify your identity to go live.",
        status: "action",
        statusLabel: "Action needed",
        cta: { href: "/dashboard/identity", label: "Verify identity" },
      };
    case "not_configured":
      return {
        id: "identity",
        title: "Identity",
        detail: "Identity verification is not available right now.",
        status: "neutral",
        statusLabel: "Unavailable",
      };
    case "unavailable":
      return {
        id: "identity",
        title: "Identity",
        detail: "Identity verification status is temporarily unavailable. You can try again shortly.",
        status: "neutral",
        statusLabel: "Unavailable",
      };
    case "not_required":
    default:
      return {
        id: "identity",
        title: "Identity",
        detail:
          "Identity verification is not part of go-live yet; it arrives in a later phase.",
        status: "neutral",
        statusLabel: "Not required",
      };
  }
}

export function buildSetupSteps(data: SetupStatusData): SetupStep[] {
  const balance = formatSetupCurrency(data.wallet_balance_cents);
  // D8: the wallet step carries the funding-lock state. Only an ENFORCED lock
  // takes the agent out of routing, so only an enforced lock is shown as
  // LOCKED. A computed lock with enforcement off is PENDING: the day-10
  // warning remains accurate, but the agent is not told they are locked out.
  const locked = data.funding_locked && data.funding_lock_enforced;
  const lockPending = data.funding_locked && !data.funding_lock_enforced;
  const warning = data.funding_warning && !locked;

  return [
    buildIdentityStep(data),
    {
      id: "wallet",
      title: "Wallet",
      detail: locked
        ? "Locked — no funding for 14 days. Add funds to unlock automatically."
        : lockPending
          ? `Funding lock pending — not enforced. No funding for ${Math.floor(data.days_since_funding ?? 0)} days — add funds to keep taking calls.`
          : warning
            ? `No funding for ${Math.floor(data.days_since_funding ?? 0)} days — add funds to keep taking calls.`
            : data.wallet_funded
              ? `Wallet funded · ${balance} available.`
              : `${balance} available · Add funds to unlock calls.`,
      status: locked ? "locked" : data.wallet_funded && !warning ? "done" : "action",
      statusLabel: locked
        ? "Locked"
        : lockPending
          ? "Lock pending"
          : data.wallet_funded && !warning
            ? "Done"
            : "Action needed",
      ...(locked || lockPending || !data.wallet_funded || warning
        ? { cta: { href: "/dashboard/wallet/agent", label: "Add funds" } }
        : {}),
    },
    {
      id: "onboarding",
      title: "Onboarding call",
      detail: data.onboarding_booked
        ? "Your onboarding call is booked."
        : "Book a time to get oriented before taking calls.",
      status: data.onboarding_booked ? "done" : "action",
      statusLabel: data.onboarding_booked ? "Done" : "Action needed",
      ...(data.onboarding_booked
        ? {}
        : {
            cta: {
              href: "/dashboard/onboarding",
              label: "Book your onboarding call",
            },
          }),
    },
    data.training_done
      ? {
          id: "training",
          title: "Training",
          detail: "Training complete.",
          status: "done",
          statusLabel: "Done",
        }
      : !data.training_published
        ? {
            // F2 — nothing published yet is "not started", not "done".
            id: "training",
            title: "Training",
            detail:
              "Your agency has not published training yet. Published tutorials will appear here when available.",
            status: "neutral",
            statusLabel: "Not started",
          }
        : {
            id: "training",
            title: "Training",
            detail: "Watch the required training before taking calls.",
            status: "action",
            statusLabel: "Action needed",
            cta: { href: "/dashboard/tutorials", label: "Watch training" },
          },
    {
      id: "go-live",
      title: "Go live",
      detail: data.can_go_live
        ? "You’re ready to take calls."
        : data.blockers.length > 0
          ? "Complete the remaining setup steps before taking calls."
          : "Go-live requirements are not complete.",
      status: data.can_go_live ? "ready" : "locked",
      statusLabel: data.can_go_live ? "Ready" : "Locked",
      ...(data.can_go_live ? {} : { blockers: [...data.blockers] }),
    },
  ];
}

function StepIcon({ status }: { status: SetupStepStatus }) {
  if (status === "done" || status === "ready") {
    return <Check aria-hidden="true" />;
  }
  if (status === "action") {
    return <CircleDashed aria-hidden="true" />;
  }
  if (status === "locked") {
    return <LockKeyhole aria-hidden="true" />;
  }
  return <Minus aria-hidden="true" />;
}

function badgeVariant(status: SetupStepStatus) {
  if (status === "done" || status === "ready") return "success" as const;
  if (status === "action") return "warning" as const;
  if (status === "locked") return "error" as const;
  return "default" as const;
}

export default function SetupCard() {
  const headingId = useId();
  const hasFetched = useRef(false);
  const [data, setData] = useState<SetupStatusData | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  useEffect(() => {
    if (hasFetched.current) return;
    hasFetched.current = true;

    fetch("/api/v1/me/setup", { cache: "no-store" })
      .then(async (response) => {
        const setup = await readSetupResponse(response);
        if (!setup) {
          setLoadState("error");
          return;
        }
        setData(setup);
        setLoadState("ready");
      })
      .catch(() => {
        setLoadState("error");
      });
  }, []);

  const steps = useMemo(() => (data ? buildSetupSteps(data) : []), [data]);

  return (
    <section
      className={styles.card}
      aria-labelledby={headingId}
      aria-busy={loadState === "loading"}
    >
      <header className={styles.header}>
        <div>
          <h2 className={styles.title} id={headingId}>
            Getting set up
          </h2>
          <p className={styles.summary}>
            One checklist for everything you need before taking calls.
          </p>
        </div>
      </header>

      {loadState === "loading" && (
        <div className={styles.emptyState} aria-live="polite">
          <p className={styles.emptyTitle}>Checking your setup status…</p>
          <p className={styles.emptyDetail}>
            Your checklist will appear here in a moment.
          </p>
        </div>
      )}

      {loadState === "error" && (
        <div className={styles.emptyState} aria-live="polite">
          <p className={styles.emptyTitle}>Setup status is unavailable</p>
          <p className={styles.emptyDetail}>
            Refresh the page to try again. Your dashboard is still ready to use.
          </p>
        </div>
      )}

      {loadState === "ready" && data && (
        <ol className={styles.rows}>
          {steps.map((step) => (
            <li className={styles.row} key={step.id}>
              <span
                className={styles.statusIcon}
                data-status={step.status}
                aria-hidden="true"
              >
                <StepIcon status={step.status} />
              </span>

              <div className={styles.copy}>
                <div className={styles.titleRow}>
                  <span className={styles.stepTitle}>{step.title}</span>
                  <Badge
                    variant={badgeVariant(step.status)}
                    className={styles.statusBadge}
                  >
                    {step.statusLabel}
                  </Badge>
                </div>
                <p className={styles.detail}>{step.detail}</p>
                {step.blockers && step.blockers.length > 0 && (
                  <ul className={styles.blockers}>
                    {step.blockers.map((blocker) => (
                      <li key={blocker}>{blocker}</li>
                    ))}
                  </ul>
                )}
              </div>

              {step.cta && (
                <Link
                  href={step.cta.href}
                  className={`${styles.cta} btn btn-ghost btn-sm`}
                >
                  {step.cta.label}
                </Link>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
