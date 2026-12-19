"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import type { IdentityVerificationRead } from "@/domain/identity-verification";
import { describeIdentityState, identityBadgeClass } from "./identity-view";

/**
 * G1 — the agent-facing identity verification step.
 *
 * Reads the canonical status and starts a Didit session on demand. The
 * signed-in agent is resolved server-side (self-only); the API key never
 * reaches this page — the session endpoint returns only Didit's redirect URL.
 */
export default function DashboardIdentityPage() {
  const headingId = useId();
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
      <div className="dashboard-page-header">
        <div>
          <p className="eyebrow"><i /> SETUP · IDENTITY</p>
          <h1 className="u-margin-8px-0-0">Verify your identity</h1>
          <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0 u-max-width-640px">
            Identity verification is handled by Didit. We store only the verdict — never your documents.
          </p>
        </div>
        <Link href="/dashboard" className="btn btn-secondary btn-sm">Back to setup</Link>
      </div>

      <section className="card card--spacious u-padding-22px" aria-labelledby={headingId}>
        <h2 className="settings-card-title" id={headingId}>Identity verification</h2>

        {loading ? (
          <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-3" aria-busy="true">
            <div className="skeleton skeleton-text" />
            <div className="skeleton skeleton-text" />
          </div>
        ) : copy && read ? (
          <>
            <div className="u-display-flex u-align-items-center u-gap-var-space-2 u-margin-top-var-space-3 u-flex-wrap-wrap">
              <strong className="settings-card-title u-font-size-var-text-sm u-margin-0">{copy.title}</strong>
              <span className={identityBadgeClass(copy.badge)}>{read.state.replace(/_/g, " ")}</span>
            </div>
            <p className="text-muted u-margin-10px-0-0 u-max-width-640px">{copy.detail}</p>
            {read.decided_at && (
              <p className="text-muted u-font-size-var-text-xs u-margin-6px-0-0">
                Recorded {new Date(read.decided_at).toLocaleString()}
              </p>
            )}
            <div className="u-display-flex u-gap-var-space-2 u-align-items-center u-margin-top-var-space-4 u-flex-wrap-wrap">
              {copy.canVerify && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm u-min-height-36px"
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
          </>
        ) : null}

        {error && (
          <div className="u-margin-top-var-space-3" role="alert">
            <p className="u-color-var-danger u-font-size-var-text-xs u-margin-0">{error}</p>
          </div>
        )}
      </section>
    </div>
  );
}
