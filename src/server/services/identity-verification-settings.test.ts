import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const setMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/repositories/system-settings", () => ({
  systemSettings: { get: getMock, set: setMock },
}));

import { decryptSecret, encryptSecret } from "@/server/crypto";
import {
  getIdentityVerificationAdminView,
  getIdentityVerificationRuntime,
  maskSecret,
  saveIdentityVerificationSettings,
} from "./identity-verification-settings";

const ORIGINAL_ENV = { ...process.env };
let stored: unknown = null;

beforeEach(() => {
  vi.clearAllMocks();
  stored = null;
  getMock.mockImplementation(async () => stored);
  setMock.mockImplementation(async (_key: string, value: unknown) => {
    stored = value;
  });
  process.env.ENCRYPTION_KEY = "test-encryption-key-for-identity-settings";
  delete process.env.IDENTITY_VERIFICATION_ENABLED;
  delete process.env.DIDIT_API_KEY;
  delete process.env.DIDIT_WORKFLOW_ID;
  delete process.env.DIDIT_WEBHOOK_SECRET;
  delete process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS;
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("identity verification settings — defaults and effective state", () => {
  it("defaults OFF with no secrets and no Didit config", async () => {
    const runtime = await getIdentityVerificationRuntime();
    expect(runtime).toEqual({
      envEnabled: false,
      settingEnabled: false,
      enabled: false,
      requireBeforeGoLive: false,
      workflowId: null,
      apiKey: null,
      webhookSecret: null,
      webhookSecretPrevious: null,
    });
    expect(getMock).toHaveBeenCalledWith("identity_verification");
  });

  it("is OFF when the stored toggle is ON but the deployment flag is OFF", async () => {
    stored = { enabled: true, require_before_go_live: true };
    const runtime = await getIdentityVerificationRuntime();
    expect(runtime.envEnabled).toBe(false);
    expect(runtime.settingEnabled).toBe(true);
    expect(runtime.enabled).toBe(false);
    expect(runtime.requireBeforeGoLive).toBe(true);
  });

  it("is ON only when BOTH the deployment flag and the stored toggle are ON", async () => {
    stored = { enabled: true };
    process.env.IDENTITY_VERIFICATION_ENABLED = "1";
    expect((await getIdentityVerificationRuntime()).enabled).toBe(true);
  });

  it("falls back to DIDIT_* environment values when the DB has no secrets", async () => {
    process.env.IDENTITY_VERIFICATION_ENABLED = "true";
    process.env.DIDIT_API_KEY = "env-api-key-9999";
    process.env.DIDIT_WORKFLOW_ID = "env-workflow";
    process.env.DIDIT_WEBHOOK_SECRET = "env-webhook-secret-8888";
    process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS = "env-webhook-secret-previous-7777";
    const runtime = await getIdentityVerificationRuntime();
    expect(runtime).toMatchObject({
      enabled: false, // stored toggle still OFF
      workflowId: "env-workflow",
      apiKey: "env-api-key-9999",
      webhookSecret: "env-webhook-secret-8888",
      webhookSecretPrevious: "env-webhook-secret-previous-7777",
    });

    const view = await getIdentityVerificationAdminView();
    expect(view.api_key_configured).toBe(true);
    expect(view.api_key_masked).toBe("••••••••9999");
    expect(view.webhook_secret_masked).toBe("••••••••8888");
    expect(JSON.stringify(view)).not.toContain("env-api-key-9999");
    expect(JSON.stringify(view)).not.toContain("env-webhook-secret-8888");
  });

  it("warns and treats an undecryptable stored secret as not configured", async () => {
    stored = { enabled: true, api_key_encrypted: "not-a-valid-ciphertext", workflow_id: "wf" };
    process.env.IDENTITY_VERIFICATION_ENABLED = "1";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const runtime = await getIdentityVerificationRuntime();
    expect(runtime.apiKey).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("saving the Compliance settings — secrets encrypted at rest, never returned", () => {
  it("encrypts the API key and webhook secret before writing system_settings", async () => {
    await saveIdentityVerificationSettings({
      enabled: true,
      require_before_go_live: true,
      workflow_id: "wf-123",
      api_key: "didit-plaintext-key-1234",
      webhook_secret: "didit-plaintext-secret-5678",
    });

    expect(setMock).toHaveBeenCalledTimes(1);
    const [key, value] = setMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(key).toBe("identity_verification");
    expect(value.enabled).toBe(true);
    expect(value.require_before_go_live).toBe(true);
    expect(value.workflow_id).toBe("wf-123");

    const apiKeyEncrypted = value.api_key_encrypted as string;
    const webhookEncrypted = value.webhook_secret_encrypted as string;
    expect(typeof apiKeyEncrypted).toBe("string");
    expect(apiKeyEncrypted).not.toBe("didit-plaintext-key-1234");
    expect(apiKeyEncrypted).not.toContain("didit-plaintext-key");
    expect(apiKeyEncrypted.split(":")).toHaveLength(3);
    expect(webhookEncrypted).not.toBe("didit-plaintext-secret-5678");
    expect(webhookEncrypted).not.toContain("didit-plaintext-secret");
    expect(decryptSecret(apiKeyEncrypted)).toBe("didit-plaintext-key-1234");
    expect(decryptSecret(webhookEncrypted)).toBe("didit-plaintext-secret-5678");

    // The stored plaintext is never a key in the JSON object.
    const serialised = JSON.stringify(value);
    expect(serialised).not.toContain("didit-plaintext-key-1234");
    expect(serialised).not.toContain("didit-plaintext-secret-5678");
  });

  it("returns a masked view only — the plaintext and ciphertext never reach the browser payload", async () => {
    const view = await saveIdentityVerificationSettings({
      enabled: true,
      api_key: "didit-plaintext-key-1234",
      webhook_secret: "didit-plaintext-secret-5678",
    });

    expect(view.api_key_configured).toBe(true);
    expect(view.api_key_masked).toBe("••••••••1234");
    expect(view.webhook_secret_configured).toBe(true);
    expect(view.webhook_secret_masked).toBe("••••••••5678");

    const serialised = JSON.stringify(view);
    expect(serialised).not.toContain("didit-plaintext-key-1234");
    expect(serialised).not.toContain("didit-plaintext-secret-5678");
    expect(serialised).not.toContain("api_key_encrypted");
    expect(serialised).not.toContain("webhook_secret_encrypted");
    expect(decryptSecret((stored as Record<string, string>).api_key_encrypted)).toBe("didit-plaintext-key-1234");
  });

  it("keeps the existing encrypted secret when the field is blank or omitted", async () => {
    const existingCipher = encryptSecret("existing-key-1234");
    stored = { enabled: true, api_key_encrypted: existingCipher, workflow_id: "wf-1" };

    await saveIdentityVerificationSettings({ enabled: false, api_key: "   " });
    const [, afterBlank] = setMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(afterBlank.api_key_encrypted).toBe(existingCipher);
    expect(afterBlank.enabled).toBe(false);

    stored = { enabled: true, api_key_encrypted: existingCipher, workflow_id: "wf-1" };
    await saveIdentityVerificationSettings({ require_before_go_live: true });
    const [, afterOmit] = setMock.mock.calls[1] as [string, Record<string, unknown>];
    expect(afterOmit.api_key_encrypted).toBe(existingCipher);
    expect(afterOmit.require_before_go_live).toBe(true);
  });

  it("clears the workflow id with null/empty and bounds the stored value", async () => {
    await saveIdentityVerificationSettings({ workflow_id: "  wf-abc  " });
    expect((stored as Record<string, unknown>).workflow_id).toBe("wf-abc");

    await saveIdentityVerificationSettings({ workflow_id: "   " });
    expect((stored as Record<string, unknown>).workflow_id).toBeNull();
  });

  it("masks secrets with a tail only and never echoes a short secret", () => {
    expect(maskSecret(null)).toBeNull();
    expect(maskSecret("")).toBeNull();
    expect(maskSecret("abc")).toBe("••••••••");
    expect(maskSecret("didit-key-1234")).toBe("••••••••1234");
  });
});
