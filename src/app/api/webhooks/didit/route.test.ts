import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diditCanonicalJson } from "@/domain/providers/didit";

interface RecordedDelivery {
  request: Request;
  source: string;
  errored: boolean;
  actedOn: boolean;
  verified: boolean;
  eventType?: string | null;
  providerEventId?: string | null;
  responseCode?: number | null;
  rawBody?: string | null;
  payload?: unknown;
  headers?: Headers;
  relatedType?: string | null;
  relatedId?: string | null;
  agentId?: string | null;
  agencyId?: string | null;
}

const recordWebhookDeliveryMock = vi.hoisted(() =>
  vi.fn(async (_input: RecordedDelivery) => ({ status: "ok", deliveryCount: 1 })),
);
const findBySessionMock = vi.hoisted(() =>
  vi.fn(async (_sessionId: string): Promise<Record<string, unknown> | null> => null),
);
const applyDecisionMock = vi.hoisted(() =>
  vi.fn(
    async (input: {
      sessionId: string;
      status: string;
      decision: Record<string, unknown> | null;
      eventCreatedAt?: number | null;
    }) => ({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: input.status,
    }),
  ),
);
const getRuntimeMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/webhook-log", () => ({
  recordWebhookDelivery: recordWebhookDeliveryMock,
}));

vi.mock("@/server/repositories/identity-verifications", () => ({
  findVerificationBySessionId: findBySessionMock,
  applyVerificationDecision: applyDecisionMock,
}));

vi.mock("@/server/services/identity-verification-settings", () => ({
  getIdentityVerificationRuntime: getRuntimeMock,
}));

const { POST } = await import("./route");

const ORIGINAL_ENV = { ...process.env };
const SECRET = "whsec_didit_test";
const PREVIOUS_SECRET = "whsec_didit_previous";
const NOW = 1_800_000_000;

function signedRequest(
  body: unknown,
  options: {
    mode?: "v2" | "raw" | "bad" | "missing" | "stale" | "v2-previous" | "raw-previous";
    secret?: string;
    previousSecret?: string;
  } = {},
): Request {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const mode = options.mode ?? "v2";
  const secret = options.secret ?? SECRET;
  const previousSecret = options.previousSecret ?? PREVIOUS_SECRET;
  if (mode === "v2") {
    headers["x-signature-v2"] = crypto
      .createHmac("sha256", secret)
      .update(diditCanonicalJson(body), "utf8")
      .digest("hex");
    headers["x-timestamp"] = String(NOW);
  } else if (mode === "raw") {
    headers["x-signature"] = crypto.createHmac("sha256", secret).update(raw, "utf8").digest("hex");
    headers["x-timestamp"] = String(NOW);
  } else if (mode === "v2-previous") {
    headers["x-signature-v2"] = "0".repeat(64);
    headers["x-signature-v2-previous"] = crypto
      .createHmac("sha256", previousSecret)
      .update(diditCanonicalJson(body), "utf8")
      .digest("hex");
    headers["x-timestamp"] = String(NOW);
  } else if (mode === "raw-previous") {
    headers["x-signature"] = "0".repeat(64);
    headers["x-signature-previous"] = crypto
      .createHmac("sha256", previousSecret)
      .update(raw, "utf8")
      .digest("hex");
    headers["x-timestamp"] = String(NOW);
  } else if (mode === "bad") {
    headers["x-signature-v2"] = "0".repeat(64);
    headers["x-timestamp"] = String(NOW);
  } else if (mode === "stale") {
    headers["x-signature-v2"] = crypto
      .createHmac("sha256", secret)
      .update(diditCanonicalJson(body), "utf8")
      .digest("hex");
    headers["x-timestamp"] = String(NOW - 3600);
  }
  return new Request("http://x/api/webhooks/didit", {
    method: "POST",
    headers,
    body: raw,
  });
}

const decisionBodies = {
  approved: {
    event_id: "event-1",
    session_id: "session-abc",
    status: "Approved",
    webhook_type: "status.updated",
    created_at: NOW,
    environment: "live",
    workflow_id: "wf-123",
    workflow_version: 1,
    vendor_data: "user-1",
    decision: {
      id_verifications: [
        {
          document_number: "X1234567",
          first_name: "Jane",
          email: "jane@example.com",
          document_image: "data:image/png;base64,AAAA",
        },
      ],
      warnings: [{ text: "Jane Doe mismatch" }],
    },
  },
  declined: {
    event_id: "event-2",
    session_id: "session-abc",
    status: "Declined",
    webhook_type: "status.updated",
    environment: "live",
    workflow_id: "wf-123",
    decision: { id_verifications: [{ first_name: "Jane", document_number: "X1234567" }] },
  },
  inReview: {
    event_id: "event-3",
    session_id: "session-abc",
    status: "In Review",
    webhook_type: "status.updated",
    environment: "live",
  },
  inProgress: {
    event_id: "event-4",
    session_id: "session-abc",
    status: "In Progress",
    webhook_type: "status.updated",
    environment: "live",
  },
  userStatusUpdated: {
    event_id: "event-5",
    session_id: "session-abc",
    status: "Approved",
    webhook_type: "user.status.updated",
    created_at: NOW,
    environment: "live",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  process.env.IDENTITY_VERIFICATION_ENABLED = "true";
  getRuntimeMock.mockResolvedValue({
    envEnabled: true,
    settingEnabled: true,
    enabled: true,
    requireBeforeGoLive: true,
    workflowId: "wf-123",
    apiKey: "didit-key",
    webhookSecret: SECRET,
    webhookSecretPrevious: null,
  });
  findBySessionMock.mockResolvedValue({
    id: "verification-1",
    agent_id: "agent-1",
    agency_id: "agency-1",
    status: "pending",
  });
  applyDecisionMock.mockImplementation(async (input) => ({
    id: "verification-1",
    agent_id: "agent-1",
    agency_id: "agency-1",
    status: input.status,
  }));
  recordWebhookDeliveryMock.mockResolvedValue({ status: "ok", deliveryCount: 1 });
});

afterEach(() => {
  vi.useRealTimers();
  process.env = { ...ORIGINAL_ENV };
});

describe("POST /api/webhooks/didit — gate and signature", () => {
  it("OFF → 404 with no evidence row and no state change", async () => {
    delete process.env.IDENTITY_VERIFICATION_ENABLED;
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(404);
    expect(recordWebhookDeliveryMock).not.toHaveBeenCalled();
    expect(findBySessionMock).not.toHaveBeenCalled();
    expect(applyDecisionMock).not.toHaveBeenCalled();
  });

  it("stored toggle OFF → 404 with no writes", async () => {
    getRuntimeMock.mockResolvedValue({
      envEnabled: true,
      settingEnabled: false,
      enabled: false,
      requireBeforeGoLive: false,
      workflowId: null,
      apiKey: null,
      webhookSecret: null,
      webhookSecretPrevious: null,
    });
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(404);
    expect(recordWebhookDeliveryMock).not.toHaveBeenCalled();
    expect(applyDecisionMock).not.toHaveBeenCalled();
  });

  it("missing signature → 401, unverified error delivery with no event id, never touches identity state", async () => {
    const response = await POST(signedRequest(decisionBodies.approved, { mode: "missing" }));
    expect(response.status).toBe(401);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    expect(findBySessionMock).not.toHaveBeenCalled();
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({
      source: "didit",
      errored: true,
      actedOn: false,
      verified: false,
      eventType: null,
      providerEventId: null,
      responseCode: 401,
    });
  });

  it("bad signature → 401 and an unverified error delivery (never claims an event id)", async () => {
    const response = await POST(signedRequest(decisionBodies.approved, { mode: "bad" }));
    expect(response.status).toBe(401);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input.verified).toBe(false);
    expect(input.providerEventId).toBeNull();
    expect(input.errored).toBe(true);
  });

  it("stale timestamp → 400 and an unverified error delivery", async () => {
    const response = await POST(signedRequest(decisionBodies.approved, { mode: "stale" }));
    expect(response.status).toBe(400);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input.verified).toBe(false);
    expect(input.providerEventId).toBeNull();
  });

  it("enabled but no webhook secret → 503, unverified error delivery, no state change", async () => {
    getRuntimeMock.mockResolvedValue({
      envEnabled: true,
      settingEnabled: true,
      enabled: true,
      requireBeforeGoLive: true,
      workflowId: "wf-123",
      apiKey: "didit-key",
      webhookSecret: null,
      webhookSecretPrevious: null,
    });
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(503);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input.verified).toBe(false);
    expect(input.providerEventId).toBeNull();
  });

  it("accepts the raw-byte X-Signature fallback as well as X-Signature-V2", async () => {
    const response = await POST(signedRequest(decisionBodies.approved, { mode: "raw" }));
    expect(response.status).toBe(200);
    expect(applyDecisionMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/webhooks/didit — verdicts and delivery evidence", () => {
  it("writes an approved verdict with a redacted decision and a webhook_events row", async () => {
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(200);

    expect(applyDecisionMock).toHaveBeenCalledTimes(1);
    const applied = applyDecisionMock.mock.calls[0][0] as {
      sessionId: string;
      status: string;
      decision: Record<string, unknown> | null;
    };
    expect(applied.sessionId).toBe("session-abc");
    expect(applied.status).toBe("approved");
    expect(applied.decision).toMatchObject({
      webhook_type: "status.updated",
      provider_status: "Approved",
      status: "approved",
      environment: "live",
      features: ["id_verifications"],
      warnings_count: 1,
    });
    const stored = JSON.stringify(applied.decision);
    for (const forbidden of ["Jane", "jane@example.com", "X1234567", "data:image", "vendor_data", "document_number"]) {
      expect(stored).not.toContain(forbidden);
    }

    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({
      source: "didit",
      errored: false,
      actedOn: true,
      verified: true,
      eventType: "status.updated",
      providerEventId: "event-1",
      responseCode: 200,
      relatedType: "identity_verification",
      relatedId: "verification-1",
      agentId: "agent-1",
      agencyId: "agency-1",
    });
    expect(typeof input.rawBody).toBe("string");
  });

  it("writes a declined verdict AND records the declined delivery as evidence", async () => {
    const response = await POST(signedRequest(decisionBodies.declined));
    expect(response.status).toBe(200);
    expect(applyDecisionMock.mock.calls[0][0].status).toBe("declined");
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({
      source: "didit",
      errored: false,
      actedOn: true,
      verified: true,
      providerEventId: "event-2",
      agentId: "agent-1",
      agencyId: "agency-1",
      relatedType: "identity_verification",
      relatedId: "verification-1",
    });
  });

  it("writes a review verdict", async () => {
    const response = await POST(signedRequest(decisionBodies.inReview));
    expect(response.status).toBe(200);
    expect(applyDecisionMock.mock.calls[0][0].status).toBe("review");
    expect((recordWebhookDeliveryMock.mock.calls[0][0]).actedOn).toBe(true);
  });

  it("an in-flight status (In Progress) never rewrites the row but still records the delivery", async () => {
    const response = await POST(signedRequest(decisionBodies.inProgress));
    expect(response.status).toBe(200);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input.verified).toBe(true);
    expect(input.actedOn).toBe(false);
  });

  it("never rewrites an already decided row (idempotent / out-of-order safe)", async () => {
    findBySessionMock.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
    });
    const response = await POST(signedRequest(decisionBodies.declined));
    expect(response.status).toBe(200);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input.actedOn).toBe(false);
    expect(input.agentId).toBe("agent-1");
  });

  it("a verified delivery for an unknown session is acknowledged and recorded without an agent", async () => {
    findBySessionMock.mockResolvedValue(null);
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(200);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({
      verified: true,
      actedOn: false,
      agentId: null,
      agencyId: null,
      relatedType: null,
      relatedId: null,
    });
  });

  it("a failed verdict write answers 500, records an ERROR delivery and never leaves no evidence", async () => {
    applyDecisionMock.mockRejectedValue(new Error("deadlock detected"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(500);
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({
      source: "didit",
      errored: true,
      verified: true,
      responseCode: 500,
      agentId: "agent-1",
    });
    warn.mockRestore();
  });

  it("M2 — a verified NON-status webhook type (user.status.updated) changes no state and is recorded as ignored", async () => {
    const response = await POST(signedRequest(decisionBodies.userStatusUpdated));
    expect(response.status).toBe(200);
    // No verdict dispatch for any other Didit event family.
    expect(findBySessionMock).not.toHaveBeenCalled();
    expect(applyDecisionMock).not.toHaveBeenCalled();
    expect(recordWebhookDeliveryMock).toHaveBeenCalledTimes(1);
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({
      source: "didit",
      errored: false,
      actedOn: false,
      verified: true,
      eventType: "user.status.updated",
      providerEventId: "event-5",
      responseCode: 200,
    });
  });

  it("M2 — a verified status.updated is the ONLY type that applies a verdict", async () => {
    const response = await POST(signedRequest(decisionBodies.approved));
    expect(response.status).toBe(200);
    expect(applyDecisionMock).toHaveBeenCalledTimes(1);
    expect(recordWebhookDeliveryMock.mock.calls[0][0].actedOn).toBe(true);
  });

  it("M3 — a newer Declined after an older Approved ends 'declined'", async () => {
    findBySessionMock.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
      decision_created_at: 1000,
      admin_override: false,
    });
    const response = await POST(
      signedRequest({ ...decisionBodies.declined, created_at: 2000 }),
    );
    expect(response.status).toBe(200);
    expect(applyDecisionMock).toHaveBeenCalledTimes(1);
    const applied = applyDecisionMock.mock.calls[0][0];
    expect(applied.status).toBe("declined");
    expect(applied.eventCreatedAt).toBe(2000);
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({ actedOn: true, verified: true, agentId: "agent-1" });
  });

  it("M3 — an older Approved arriving after a newer Declined does NOT flip it back", async () => {
    findBySessionMock.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "declined",
      decision_created_at: 2000,
      admin_override: false,
    });
    const response = await POST(
      signedRequest({ ...decisionBodies.approved, created_at: 1000 }),
    );
    expect(response.status).toBe(200);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({ actedOn: false, verified: true, agentId: "agent-1" });
  });

  it("M3 — a non-terminal In Review event never re-decides an already terminal verdict", async () => {
    findBySessionMock.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "approved",
      decision_created_at: 1000,
      admin_override: false,
    });
    const response = await POST(
      signedRequest({ ...decisionBodies.inReview, created_at: 3000 }),
    );
    expect(response.status).toBe(200);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    expect(recordWebhookDeliveryMock.mock.calls[0][0].actedOn).toBe(false);
  });

  it("M3 — an admin override is never rewritten by a newer provider verdict", async () => {
    findBySessionMock.mockResolvedValue({
      id: "verification-1",
      agent_id: "agent-1",
      agency_id: "agency-1",
      status: "declined",
      decision_created_at: 1000,
      admin_override: true,
    });
    const response = await POST(
      signedRequest({ ...decisionBodies.approved, created_at: 5000 }),
    );
    expect(response.status).toBe(200);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    expect(recordWebhookDeliveryMock.mock.calls[0][0].actedOn).toBe(false);
  });

  it("M4 — accepts the -Previous rotation headers when a previous secret is configured", async () => {
    getRuntimeMock.mockResolvedValue({
      envEnabled: true,
      settingEnabled: true,
      enabled: true,
      requireBeforeGoLive: true,
      workflowId: "wf-123",
      apiKey: "didit-key",
      webhookSecret: SECRET,
      webhookSecretPrevious: PREVIOUS_SECRET,
    });
    const response = await POST(
      signedRequest(decisionBodies.approved, { mode: "v2-previous" }),
    );
    expect(response.status).toBe(200);
    expect(applyDecisionMock).toHaveBeenCalledTimes(1);
    expect(recordWebhookDeliveryMock.mock.calls[0][0].verified).toBe(true);
  });

  it("M4 — rejects the -Previous headers when NO previous secret is configured", async () => {
    const response = await POST(
      signedRequest(decisionBodies.approved, { mode: "raw-previous" }),
    );
    expect(response.status).toBe(401);
    expect(applyDecisionMock).not.toHaveBeenCalled();
    const input = recordWebhookDeliveryMock.mock.calls[0][0];
    expect(input).toMatchObject({ verified: false, errored: true, providerEventId: null });
  });
});
