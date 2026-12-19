"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { showToast } from "@/lib/use-toast";

interface IdentityVerificationAdminView {
  enabled: boolean;
  require_before_go_live: boolean;
  workflow_id: string | null;
  api_key_configured: boolean;
  api_key_masked: string | null;
  webhook_secret_configured: boolean;
  webhook_secret_masked: string | null;
  env_flag_enabled: boolean;
  effective_enabled: boolean;
}

/**
 * G1 — the Compliance block on Admin › System Settings.
 *
 * The API key and webhook secret are encrypted at rest and are NEVER returned
 * here: only a masked tail + a configured flag. A blank secret field keeps
 * the saved secret unchanged.
 */
export default function IdentityVerificationSettingsCard() {
  const baseId = useId();
  const [view, setView] = useState<IdentityVerificationAdminView | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [requireBeforeGoLive, setRequireBeforeGoLive] = useState(false);
  const [workflowId, setWorkflowId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/settings/identity-verification", { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: IdentityVerificationAdminView;
      } | null;
      if (!response.ok || !body?.success || !body.data) {
        throw new Error(body?.message || "Identity verification settings could not be loaded.");
      }
      setView(body.data);
      setEnabled(body.data.enabled);
      setRequireBeforeGoLive(body.data.require_before_go_live);
      setWorkflowId(body.data.workflow_id ?? "");
      setApiKey("");
      setWebhookSecret("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Identity verification settings could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        enabled,
        require_before_go_live: requireBeforeGoLive,
        workflow_id: workflowId.trim() || null,
      };
      if (apiKey.trim()) payload.api_key = apiKey.trim();
      if (webhookSecret.trim()) payload.webhook_secret = webhookSecret.trim();

      const response = await fetch("/api/v1/settings/identity-verification", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: IdentityVerificationAdminView;
      } | null;
      if (!response.ok || !body?.success || !body.data) {
        showToast(body?.message || "Identity verification settings could not be saved.", "error");
        return;
      }
      setView(body.data);
      setEnabled(body.data.enabled);
      setRequireBeforeGoLive(body.data.require_before_go_live);
      setWorkflowId(body.data.workflow_id ?? "");
      setApiKey("");
      setWebhookSecret("");
      showToast(body.message || "Identity verification settings saved", "success");
    } catch {
      showToast("Network error saving identity verification settings.", "error");
    } finally {
      setSaving(false);
    }
  }

  const envId = `${baseId}-enabled`;
  const requireId = `${baseId}-require`;
  const workflowInputId = `${baseId}-workflow`;
  const apiKeyId = `${baseId}-api-key`;
  const webhookId = `${baseId}-webhook`;

  const statusBadge = view?.effective_enabled
    ? { className: "badge badge-success", label: "Active" }
    : view?.env_flag_enabled
      ? { className: "badge badge-warning", label: "Deployment flag on — toggle is off" }
      : { className: "badge badge-danger", label: "Deployment flag OFF" };

  return (
    <section className="card card--spacious u-padding-22px" aria-labelledby={`${baseId}-title`}>
      <div className="u-display-flex u-align-items-flex-start u-justify-content-space-between u-gap-var-space-4 u-flex-wrap-wrap">
        <div className="u-min-width-0">
          <h2 className="settings-card-title" id={`${baseId}-title`}>Compliance — Identity verification (didit.me)</h2>
          <p className="settings-card-sub">
            Blocks go-live until an agent&apos;s identity is approved when required. The API key and webhook secret are encrypted at rest and never shown again. Nothing is sent to Didit until both the deployment flag and this toggle are ON.
          </p>
        </div>
        <span className={statusBadge.className} title="Effective state: deployment flag AND the stored toggle">
          {statusBadge.label}
        </span>
      </div>

      {error ? (
        <p className="u-color-var-danger u-font-size-var-text-xs u-margin-top-var-space-3" role="alert">{error}</p>
      ) : null}

      {loading ? (
        <div className="u-display-flex u-flex-direction-column u-gap-var-space-2 u-margin-top-var-space-4" aria-busy="true">
          <div className="skeleton skeleton-text" />
          <div className="skeleton skeleton-text" />
        </div>
      ) : (
        <>
          <div className="u-display-flex u-flex-direction-column u-gap-10px u-margin-top-var-space-4">
            <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap u-padding-12px-14px u-border-1px-solid-var-line u-border-radius-8px">
              <div>
                <label className="settings-label u-margin-0" htmlFor={envId}>Identity verification (didit.me)</label>
                <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">
                  {view?.env_flag_enabled
                    ? "Deployment flag IDENTITY_VERIFICATION_ENABLED is ON. This toggle decides whether verification runs."
                    : "Deployment flag IDENTITY_VERIFICATION_ENABLED is OFF — turning this on has no effect until the server flag is enabled."}
                </p>
              </div>
              <label className="toggle u-flex-shrink-0">
                <input
                  id={envId}
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                  disabled={saving}
                />
                <span>{enabled ? "On" : "Off"}</span>
              </label>
            </div>

            <div className="u-display-flex u-align-items-center u-justify-content-space-between u-gap-var-space-3 u-flex-wrap-wrap u-padding-12px-14px u-border-1px-solid-var-line u-border-radius-8px">
              <div>
                <label className="settings-label u-margin-0" htmlFor={requireId}>Require before going live</label>
                <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">
                  When checked, an agent cannot go live until their identity is approved. A provider outage fails open and never locks agents out.
                </p>
              </div>
              <label className="toggle u-flex-shrink-0">
                <input
                  id={requireId}
                  type="checkbox"
                  checked={requireBeforeGoLive}
                  onChange={(event) => setRequireBeforeGoLive(event.target.checked)}
                  disabled={saving}
                />
                <span>{requireBeforeGoLive ? "Required" : "Not required"}</span>
              </label>
            </div>
          </div>

          <div className="u-display-grid u-grid-template-columns-repeat-auto-fit-minmax-240px-1fr u-gap-14px u-margin-top-18px">
            <div>
              <label className="settings-label" htmlFor={workflowInputId}>Workflow ID</label>
              <input
                id={workflowInputId}
                className="input u-min-height-42px"
                type="text"
                value={workflowId}
                onChange={(event) => setWorkflowId(event.target.value)}
                placeholder="Didit workflow UUID"
                autoComplete="off"
                maxLength={128}
                disabled={saving}
              />
              <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">Falls back to DIDIT_WORKFLOW_ID when blank.</p>
            </div>
            <div>
              <label className="settings-label" htmlFor={apiKeyId}>API key</label>
              <input
                id={apiKeyId}
                className="input u-min-height-42px"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={view?.api_key_configured ? `${view.api_key_masked ?? "••••••••"} (saved)` : "Paste the Didit API key"}
                autoComplete="off"
                disabled={saving}
              />
              <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">Encrypted at rest. Leave blank to keep the saved key. Server-side only — never sent to the browser.</p>
            </div>
            <div>
              <label className="settings-label" htmlFor={webhookId}>Webhook secret</label>
              <input
                id={webhookId}
                className="input u-min-height-42px"
                type="password"
                value={webhookSecret}
                onChange={(event) => setWebhookSecret(event.target.value)}
                placeholder={view?.webhook_secret_configured ? `${view.webhook_secret_masked ?? "••••••••"} (saved)` : "Paste the Didit webhook signing secret"}
                autoComplete="off"
                disabled={saving}
              />
              <p className="text-muted u-font-size-var-text-xs u-margin-2px-0-0">Encrypted at rest. Leave blank to keep the saved secret. Webhook endpoint: /api/webhooks/didit</p>
            </div>
          </div>

          <div className="u-display-flex u-justify-content-flex-end u-gap-var-space-2 u-flex-wrap-wrap u-margin-top-var-space-4">
            <button
              type="button"
              className="btn btn-primary btn-sm u-min-height-36px u-min-width-140px"
              onClick={() => void save()}
              disabled={saving}
            >
              {saving ? "Saving…" : "Save Compliance settings"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
