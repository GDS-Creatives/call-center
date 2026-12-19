import { afterEach, describe, expect, it } from "vitest";
import {
  DIDIT_API_KEY_ENV,
  DIDIT_SESSION_STATUS_WEBHOOK_TYPE,
  DIDIT_WEBHOOK_SECRET_ENV,
  DIDIT_WEBHOOK_SECRET_PREVIOUS_ENV,
  DIDIT_WORKFLOW_ID_ENV,
  IDENTITY_SETTINGS_KEY,
  IDENTITY_VERIFICATION_ENABLED_ENV,
  canApplyIdentityVerificationEvent,
  diditEnvConfig,
  identityReadForStatus,
  identityVerificationEnabled,
  isIdentitySetupStatus,
  isIdentityVerificationStatus,
  mapDiditStatusToIdentityStatus,
  normalizeIdentityEventCreatedAt,
  normalizeIdentityVerificationSettings,
  parseIdentityVerificationFlag,
  redactDiditDecision,
} from "./identity-verification";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("G1 identity-verification flag", () => {
  it("defaults OFF when unset", () => {
    delete process.env[IDENTITY_VERIFICATION_ENABLED_ENV];
    expect(identityVerificationEnabled()).toBe(false);
  });

  it("enables only for the exact values true and 1", () => {
    for (const value of ["true", "1"]) {
      expect(parseIdentityVerificationFlag(value)).toBe(true);
    }
    for (const value of ["yes", "TRUE ", " true", "on", "0", "false", "", "garbage", undefined, null]) {
      expect(parseIdentityVerificationFlag(value)).toBe(false);
    }
  });

  it("reads the environment flag exactly (malformed values fail closed)", () => {
    process.env[IDENTITY_VERIFICATION_ENABLED_ENV] = "1";
    expect(identityVerificationEnabled()).toBe(true);

    process.env[IDENTITY_VERIFICATION_ENABLED_ENV] = "TRUE";
    expect(identityVerificationEnabled()).toBe(false);

    process.env[IDENTITY_VERIFICATION_ENABLED_ENV] = "true";
    expect(identityVerificationEnabled()).toBe(true);
  });

  it("keeps the settings key and the Didit env names in this one module", () => {
    expect(IDENTITY_SETTINGS_KEY).toBe("identity_verification");
    expect(DIDIT_API_KEY_ENV).toBe("DIDIT_API_KEY");
    expect(DIDIT_WORKFLOW_ID_ENV).toBe("DIDIT_WORKFLOW_ID");
    expect(DIDIT_WEBHOOK_SECRET_ENV).toBe("DIDIT_WEBHOOK_SECRET");
    expect(DIDIT_WEBHOOK_SECRET_PREVIOUS_ENV).toBe("DIDIT_WEBHOOK_SECRET_PREVIOUS");
    expect(DIDIT_SESSION_STATUS_WEBHOOK_TYPE).toBe("status.updated");
  });

  it("reads the Didit env fallback with trimming and nulls", () => {
    process.env.DIDIT_API_KEY = "  key-123  ";
    process.env.DIDIT_WORKFLOW_ID = "wf-123";
    delete process.env.DIDIT_WEBHOOK_SECRET;
    delete process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS;
    expect(diditEnvConfig()).toEqual({
      apiKey: "key-123",
      workflowId: "wf-123",
      webhookSecret: null,
      webhookSecretPrevious: null,
    });

    process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS = "  old-secret-1234  ";
    expect(diditEnvConfig().webhookSecretPrevious).toBe("old-secret-1234");

    process.env.DIDIT_API_KEY = "   ";
    expect(diditEnvConfig().apiKey).toBeNull();
  });
});

describe("G1 out-of-order guard — the pure predicate mirroring the conditional UPDATE", () => {
  const base = {
    currentStatus: "pending",
    storedEventCreatedAt: null as number | null,
    adminOverride: false,
    nextStatus: "approved",
    nextEventCreatedAt: null as number | null,
  };

  it("a newer Declined after an older Approved is allowed (newest event wins)", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "approved",
        storedEventCreatedAt: 1000,
        nextStatus: "declined",
        nextEventCreatedAt: 2000,
      }),
    ).toBe(true);
  });

  it("an older Approved arriving after a newer Declined is NOT allowed to flip it back", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "declined",
        storedEventCreatedAt: 2000,
        nextStatus: "approved",
        nextEventCreatedAt: 1000,
      }),
    ).toBe(false);
  });

  it("an equal timestamp never re-decides a terminal verdict (idempotent duplicate)", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "declined",
        storedEventCreatedAt: 2000,
        nextStatus: "declined",
        nextEventCreatedAt: 2000,
      }),
    ).toBe(false);
  });

  it("a non-terminal update (review) never re-decides an already terminal verdict", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "approved",
        storedEventCreatedAt: 1000,
        nextStatus: "review",
        nextEventCreatedAt: 3000,
      }),
    ).toBe(false);
  });

  it("an open row (pending/review) accepts a non-older event, and rejects an older one", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "review",
        storedEventCreatedAt: 1000,
        nextStatus: "approved",
        nextEventCreatedAt: 1000,
      }),
    ).toBe(true);
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "review",
        storedEventCreatedAt: 1000,
        nextStatus: "approved",
        nextEventCreatedAt: 999,
      }),
    ).toBe(false);
    expect(canApplyIdentityVerificationEvent(base)).toBe(true);
  });

  it("a terminal verdict supersedes only when both timestamps are known", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "approved",
        storedEventCreatedAt: null,
        nextStatus: "declined",
        nextEventCreatedAt: 2000,
      }),
    ).toBe(false);
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "approved",
        storedEventCreatedAt: 1000,
        nextStatus: "declined",
        nextEventCreatedAt: null,
      }),
    ).toBe(false);
  });

  it("an admin override is never rewritten by a provider event", () => {
    expect(
      canApplyIdentityVerificationEvent({
        ...base,
        currentStatus: "review",
        adminOverride: true,
        nextStatus: "declined",
        nextEventCreatedAt: 5000,
      }),
    ).toBe(false);
  });

  it("normalizes a stored created_at from a number or PostgreSQL text", () => {
    expect(normalizeIdentityEventCreatedAt(1627680000)).toBe(1627680000);
    expect(normalizeIdentityEventCreatedAt("1627680000")).toBe(1627680000);
    expect(normalizeIdentityEventCreatedAt(1627680000.9)).toBe(1627680000);
    expect(normalizeIdentityEventCreatedAt("not-a-number")).toBeNull();
    expect(normalizeIdentityEventCreatedAt(-5)).toBeNull();
    expect(normalizeIdentityEventCreatedAt(null)).toBeNull();
  });
});

describe("G1 closed verdict vocabulary", () => {
  it("accepts only the five statuses", () => {
    expect(isIdentityVerificationStatus("pending")).toBe(true);
    expect(isIdentityVerificationStatus("approved")).toBe(true);
    expect(isIdentityVerificationStatus("declined")).toBe(true);
    expect(isIdentityVerificationStatus("review")).toBe(true);
    expect(isIdentityVerificationStatus("expired")).toBe(true);
    expect(isIdentityVerificationStatus("Approved")).toBe(false);
    expect(isIdentityVerificationStatus("verified")).toBe(false);
    expect(isIdentityVerificationStatus(null)).toBe(false);
  });

  it("maps Didit's exact status strings only", () => {
    expect(mapDiditStatusToIdentityStatus("Approved")).toBe("approved");
    expect(mapDiditStatusToIdentityStatus("Declined")).toBe("declined");
    expect(mapDiditStatusToIdentityStatus("In Review")).toBe("review");
    expect(mapDiditStatusToIdentityStatus("Expired")).toBe("expired");
    expect(mapDiditStatusToIdentityStatus("Kyc Expired")).toBe("expired");
    for (const value of ["In Progress", "Not Started", "Abandoned", "Resubmitted", "Awaiting User", "approved", "", null]) {
      expect(mapDiditStatusToIdentityStatus(value)).toBeNull();
    }
  });

  it("validates the setup identity status union", () => {
    expect(isIdentitySetupStatus("not_required")).toBe(true);
    expect(isIdentitySetupStatus("not_configured")).toBe(true);
    expect(isIdentitySetupStatus("not_yet_verified")).toBe(true);
    expect(isIdentitySetupStatus("approved")).toBe(true);
    expect(isIdentitySetupStatus("verified")).toBe(false);
    expect(isIdentitySetupStatus(undefined)).toBe(false);
  });
});

describe("the E4 seam status matrix (pure mapping)", () => {
  it("maps every stored status one-for-one", () => {
    expect(identityReadForStatus("pending", null)).toEqual({
      state: "pending",
      reason: "provider_pending",
      decided_at: null,
    });
    expect(identityReadForStatus("review", "2026-12-19T10:00:00.000Z")).toEqual({
      state: "review",
      reason: "manual_review",
      decided_at: "2026-12-19T10:00:00.000Z",
    });
    expect(identityReadForStatus("approved", new Date("2026-12-19T10:00:00.000Z"))).toEqual({
      state: "approved",
      reason: "approved",
      decided_at: "2026-12-19T10:00:00.000Z",
    });
    expect(identityReadForStatus("declined", "2026-12-19T10:00:00Z")).toEqual({
      state: "declined",
      reason: "declined",
      decided_at: "2026-12-19T10:00:00.000Z",
    });
    expect(identityReadForStatus("expired", "2026-12-19T10:00:00.000Z")).toEqual({
      state: "expired",
      reason: "expired",
      decided_at: "2026-12-19T10:00:00.000Z",
    });
  });

  it("maps an unknown status to unavailable / unknown_status and exposes nothing", () => {
    const read = identityReadForStatus("in_progress", "2026-12-19T10:00:00.000Z");
    expect(read).toEqual({
      state: "unavailable",
      reason: "unknown_status",
      decided_at: null,
    });
    expect(Object.keys(read).sort()).toEqual(["decided_at", "reason", "state"]);
  });
});

describe("settings shape normalization", () => {
  it("defaults every value to OFF / null for a missing or malformed value", () => {
    for (const value of [null, undefined, {}, "on", 42, []]) {
      expect(normalizeIdentityVerificationSettings(value)).toEqual({
        enabled: false,
        require_before_go_live: false,
        workflow_id: null,
        api_key_encrypted: null,
        webhook_secret_encrypted: null,
      });
    }
  });

  it("accepts a bare boolean and drops unknown keys", () => {
    expect(normalizeIdentityVerificationSettings(true)).toMatchObject({ enabled: true, require_before_go_live: false });
    expect(normalizeIdentityVerificationSettings(false)).toMatchObject({ enabled: false });
    const normalized = normalizeIdentityVerificationSettings({
      enabled: true,
      require_before_go_live: "yes",
      workflow_id: "  wf-123  ",
      api_key_encrypted: "cipher:tag:data",
      webhook_secret_encrypted: 123,
      secret_plaintext: "should-be-dropped",
    });
    expect(normalized).toEqual({
      enabled: true,
      require_before_go_live: false,
      workflow_id: "wf-123",
      api_key_encrypted: "cipher:tag:data",
      webhook_secret_encrypted: null,
    });
  });
});

describe("Didit decision redaction (verdicts, not artifacts)", () => {
  const rawPayload = {
    event_id: "11111111-2222-3333-4444-555555555555",
    session_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    status: "Declined",
    webhook_type: "status.updated",
    created_at: 1627680000,
    environment: "live",
    workflow_id: "99999999-2222-3333-4444-555555555555",
    workflow_version: 3,
    vendor_data: "user-1",
    metadata: { email: "jane@example.com", phone: "+15551234567" },
    decision: {
      id_verifications: [
        {
          document_number: "X1234567",
          first_name: "Jane",
          last_name: "Doe",
          address: "123 Main Street",
          document_image: "data:image/png;base64,AAAA",
        },
      ],
      liveness_checks: [{ face_image: "data:image/jpeg;base64,BBBB" }],
      face_matches: [],
      aml_screenings: [{ hit: true }],
      warnings: [{ text: "Jane Doe mismatch" }, { text: "another" }],
    },
  };

  it("keeps only allowlisted summary fields and never any PII or raw decision", () => {
    const redacted = redactDiditDecision(rawPayload);
    expect(redacted).not.toBeNull();
    expect(redacted).toEqual({
      webhook_type: "status.updated",
      provider_status: "Declined",
      environment: "live",
      workflow_version: 3,
      created_at: 1627680000,
      status: "declined",
      features: ["id_verifications", "liveness_checks", "aml_screenings"],
      warnings_count: 2,
    });

    const serialised = JSON.stringify(redacted);
    for (const forbidden of [
      "Jane",
      "Doe",
      "jane@example.com",
      "+15551234567",
      "X1234567",
      "123 Main Street",
      "data:image",
      "document_number",
      "face_image",
      "vendor_data",
      "session_id",
      "workflow_id",
      "event_id",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });

  it("returns null for non-objects and for an empty object", () => {
    expect(redactDiditDecision(null)).toBeNull();
    expect(redactDiditDecision("text")).toBeNull();
    expect(redactDiditDecision([])).toBeNull();
    expect(redactDiditDecision({})).toBeNull();
  });
});
