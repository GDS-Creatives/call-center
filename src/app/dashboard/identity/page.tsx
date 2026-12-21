"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import type { IdentityVerificationRead } from "@/domain/identity-verification";
import EmptyState from "@/components/empty-state";
import ErrorState from "@/components/error-state";
import Skeleton from "@/components/skeleton";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeader } from "@/components/ui/section-header";
import { Badge } from "@/components/ui/badge";
import { describeIdentityState } from "./identity-view";

/**
 * G1 — the agent-facing identity verification step.
 *
 * Reads the canonical status and starts a Didit session on demand. The
 * signed-in agent is resolved server-side (self-only); the API key never
 * reaches this page — the session endpoint returns only Didit's redirect URL.
 */
export default function DashboardIdentityPage() {
  const [read, setRead] = useState<IdentityVerificationRead | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/me/identity", { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: IdentityVerificationRead;
      } | null;
      if (!response.ok || !body?.success || !body.data) {
        throw new Error(body?.message || "Identity status could not be loaded");
      }
      setRead(body.data);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Identity status could not be loaded");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function startVerification() {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/me/identity/session", { method: "POST" });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: { url?: string };
      } | null;
      if (response.status === 404) {
        setError("Identity verification is not enabled right now.");
        return;
      }
      if (!response.ok || !body?.success || !body.data?.url) {
        setError(body?.message || "Identity verification could not be started.");
        return;
      }
      window.location.assign(body.data.url);
    } catch {
      setError("Network error starting identity verification. Try again shortly.");
    } finally {
      setStarting(false);
    }
  }

  const copy = read ? describeIdentityState(read) : null;

  return (
    <div className="dashboard-page">
      <PageHeader
        eyebrow="Setup"
        title="Verify your identity"
        description="Identity verification is handled by Didit. We store only the verdict — never your documents."
        actions={
          <Link href="/dashboard" className="btn btn-ghost btn-sm">Back to setup</Link>
        }
      />

      <section className="card card--spacious" aria-label="Identity verification">
        <SectionHeader title="Identity verification" />

        {loading ? (
          <div className="u-margin-top-var-space-4" aria-busy="true">
            <Skeleton variant="text" count={2} />
          </div>
        ) : copy && read ? (
          <>
            <div className="u-display-flex u-align-items-center u-gap-var-space-2 u-margin-top-var-space-4 u-flex-wrap-wrap">
              <strong className="section-header-title">{copy.title}</strong>
              <Badge variant={copy.badge}>{read.state.replace(/_/g, " ")}</Badge>
            </div>
            <p className="text-muted u-margin-10px-0-0 u-max-width-640px">{copy.detail}</p>
            {read.decided_at && (
              <p className="subtle-meta u-margin-top-var-space-2">
                Recorded {new Date(read.decided_at).toLocaleString()}
              </p>
            )}
            <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-var-space-5 u-flex-wrap-wrap">
              {copy.canVerify && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void startVerification()}
                  disabled={starting}
                >
                  {starting ? "Starting…" : read.state === "declined" ? "Start a new verification" : "Verify identity"}
                </button>
              )}
              {copy.supportLink && (
                <Link href="/dashboard/support" className="btn btn-secondary btn-sm">
                  Contact support
                </Link>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={loading || starting}>
                Refresh status
              </button>
            </div>
            {error && (
              <div className="u-margin-top-var-space-4">
                <ErrorState title="Identity verification could not be started" message={error} />
              </div>
            )}
          </>
        ) : error ? (
          <div className="u-margin-top-var-space-4">
            <ErrorState
              title="Identity status could not be loaded"
              message={error}
              onRetry={() => void refresh()}
            />
          </div>
        ) : (
          <div className="u-margin-top-var-space-4">
            <EmptyState
              icon={<ShieldCheck size={22} strokeWidth={2} />}
              title="No identity status yet"
              message="Check back shortly or refresh the status."
            />
          </div>
        )}
      </section>
    </div>
  );
}
