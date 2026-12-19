import { decryptSecret, encryptSecret } from "@/server/crypto";
import { systemSettings } from "@/server/repositories/system-settings";
import {
  IDENTITY_SETTINGS_KEY,
  diditEnvConfig,
  identityVerificationEnabled,
  normalizeIdentityVerificationSettings,
  type IdentityVerificationSettingsShape,
} from "@/domain/identity-verification";

/**
 * G1 — the identity-verification Compliance settings.
 *
 * Stored in `app.system_settings` under the one key `identity_verification`
 * (the same key/value pattern as `allow_agent_agency_creation`):
 *
 *   {
 *     enabled: boolean,
 *     require_before_go_live: boolean,
 *     workflow_id: string | null,
 *     api_key_encrypted: string | null,       // AES-256-GCM ciphertext
 *     webhook_secret_encrypted: string | null // AES-256-GCM ciphertext
 *   }
 *
 * THE SECRETS ARE ENCRYPTED AT REST (via `@/server/crypto`) and are NEVER
 * returned to the browser: the admin view exposes presence + a masked tail
 * only. The deployment flag `IDENTITY_VERIFICATION_ENABLED` (default OFF) is
 * the rollout switch: the effective state is ON only when BOTH the
 * deployment flag and the stored `enabled` toggle are ON.
 */

/** The stored state, with defaults. Throws when the settings read fails. */
export async function readIdentityVerificationSettingState(): Promise<IdentityVerificationSettingsShape> {
  const stored = await systemSettings.get(IDENTITY_SETTINGS_KEY);
  return normalizeIdentityVerificationSettings(stored);
}

function decryptOrNull(value: string | null, label: string): string | null {
  if (!value) return null;
  try {
    return decryptSecret(value);
  } catch {
    console.warn(
      `[identity-verification] stored ${label} could not be decrypted — treating it as not configured`,
    );
    return null;
  }
}

export interface IdentityVerificationRuntime {
  /** The deployment flag `IDENTITY_VERIFICATION_ENABLED`. */
  envEnabled: boolean;
  /** The stored ON/OFF toggle. */
  settingEnabled: boolean;
  /** Effective state: env flag AND stored toggle. OFF by default. */
  enabled: boolean;
  requireBeforeGoLive: boolean;
  workflowId: string | null;
  /** SERVER-ONLY plaintext secret. Never return this to a browser. */
  apiKey: string | null;
  /** SERVER-ONLY plaintext secret. Never return this to a browser. */
  webhookSecret: string | null;
  /**
   * SERVER-ONLY PREVIOUS signing secret, accepted only through the
   * `X-Signature*-Previous` headers during a Didit secret rotation.
   * Env-only (`DIDIT_WEBHOOK_SECRET_PREVIOUS`) — never stored or shown.
   */
  webhookSecretPrevious: string | null;
}

/**
 * Resolve the runtime configuration. DB-stored (encrypted) secrets take
 * precedence; the DIDIT_* environment variables are the fallback. Secret
 * decryption failures are warned about and treated as not configured.
 */
export async function getIdentityVerificationRuntime(): Promise<IdentityVerificationRuntime> {
  const envEnabled = identityVerificationEnabled();
  const state = await readIdentityVerificationSettingState();
  const env = diditEnvConfig();
  const dbApiKey = decryptOrNull(state.api_key_encrypted, "API key");
  const dbWebhookSecret = decryptOrNull(state.webhook_secret_encrypted, "webhook secret");

  return {
    envEnabled,
    settingEnabled: state.enabled,
    enabled: envEnabled && state.enabled,
    requireBeforeGoLive: state.require_before_go_live === true,
    workflowId: state.workflow_id ?? env.workflowId,
    apiKey: dbApiKey ?? env.apiKey,
    webhookSecret: dbWebhookSecret ?? env.webhookSecret,
    // Rotation only: env-only, never stored in the DB settings block.
    webhookSecretPrevious: env.webhookSecretPrevious,
  };
}

/** Masked display form: eight dots plus the last four characters. */
export function maskSecret(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length < 8) return "••••••••";
  return `••••••••${trimmed.slice(-4)}`;
}

/** What the admin Settings page receives — never a plaintext secret. */
export interface IdentityVerificationAdminView {
  enabled: boolean;
  require_before_go_live: boolean;
  workflow_id: string | null;
  api_key_configured: boolean;
  api_key_masked: string | null;
  webhook_secret_configured: boolean;
  webhook_secret_masked: string | null;
  /** The deployment flag state, so the UI can explain why nothing is active. */
  env_flag_enabled: boolean;
  /** env flag AND stored toggle. */
  effective_enabled: boolean;
}

export async function getIdentityVerificationAdminView(): Promise<IdentityVerificationAdminView> {
  const runtime = await getIdentityVerificationRuntime();
  return {
    enabled: runtime.settingEnabled,
    require_before_go_live: runtime.requireBeforeGoLive,
    workflow_id: runtime.workflowId,
    api_key_configured: Boolean(runtime.apiKey),
    api_key_masked: maskSecret(runtime.apiKey),
    webhook_secret_configured: Boolean(runtime.webhookSecret),
    webhook_secret_masked: maskSecret(runtime.webhookSecret),
    env_flag_enabled: runtime.envEnabled,
    effective_enabled: runtime.enabled,
  };
}

export interface SaveIdentityVerificationSettingsInput {
  enabled?: boolean;
  require_before_go_live?: boolean;
  /** Empty string / null clears the stored workflow id (env fallback still applies). */
  workflow_id?: string | null;
  /** Plaintext. Omit or leave blank to keep the stored secret unchanged. */
  api_key?: string | null;
  /** Plaintext. Omit or leave blank to keep the stored secret unchanged. */
  webhook_secret?: string | null;
}

/**
 * Persist the Compliance block. New secrets are encrypted with the repo's
 * existing crypto helper BEFORE they reach `app.system_settings`. A blank
 * secret field keeps the existing encrypted value (so saving the ON/OFF
 * toggle never wipes a key).
 */
export async function saveIdentityVerificationSettings(
  input: SaveIdentityVerificationSettingsInput,
): Promise<IdentityVerificationAdminView> {
  const current = await readIdentityVerificationSettingState();
  const next: IdentityVerificationSettingsShape = { ...current };

  if (typeof input.enabled === "boolean") next.enabled = input.enabled;
  if (typeof input.require_before_go_live === "boolean") {
    next.require_before_go_live = input.require_before_go_live;
  }
  if (input.workflow_id !== undefined) {
    const trimmed = typeof input.workflow_id === "string" ? input.workflow_id.trim() : "";
    next.workflow_id = trimmed ? trimmed.slice(0, 128) : null;
  }
  if (typeof input.api_key === "string" && input.api_key.trim()) {
    next.api_key_encrypted = encryptSecret(input.api_key.trim());
  }
  if (typeof input.webhook_secret === "string" && input.webhook_secret.trim()) {
    next.webhook_secret_encrypted = encryptSecret(input.webhook_secret.trim());
  }

  await systemSettings.set(IDENTITY_SETTINGS_KEY, next);
  return getIdentityVerificationAdminView();
}
