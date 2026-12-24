import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
}));

import {
  FeeConsentCard,
  consentRequestBody,
  groupDailyEarnings,
  readConsentState,
  splitConsentText,
  type FeeConsentPolicyView,
} from "./page";

const policy: FeeConsentPolicyView = {
  active: true,
  version: "2026-12-15",
  text: "I agree that Coverage Calls may automatically charge my subscription and other fees when they become due. I have read and agree to the Privacy Policy (version 2026-12-15).",
  url: "/privacy",
  reason: null,
};

function renderCard(overrides: Partial<Parameters<typeof FeeConsentCard>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(FeeConsentCard, {
      policy,
      consented: false,
      saving: false,
      error: null,
      onToggle: () => {},
      ...overrides,
    }),
  );
}

describe("the agent auto-charge consent card", () => {
  it("starts OFF — no consent is implied before the agent ticks the box", () => {
    const html = renderCard();

    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain("checked=");
  });

  it("shows the policy link and the version next to the checkbox", () => {
    const html = renderCard();

    expect(html).toContain('href="/privacy"');
    expect(html).toContain("2026-12-15");
    expect(html).toContain(
      "I agree that Coverage Calls may automatically charge my subscription and other fees when they become due.",
    );
    expect(html).toContain("Privacy Policy");
  });

  it("is disabled while the policy is not active (fail closed)", () => {
    const html = renderCard({ policy: { ...policy, active: false, reason: "not published" } });

    expect(html).toContain("disabled=");
    expect(html).toContain("Auto-charge consent is unavailable");
  });

  it("shows the granted state and what revoking means", () => {
    const html = renderCard({ consented: true });

    expect(html).toContain("checked=");
    expect(html).toContain("future fees will remain pending until they are charged manually");
  });

  it("splits the sentence around the policy phrase without changing the words", () => {
    const { before, after } = splitConsentText(policy.text);

    expect(`${before}Privacy Policy${after}`).toBe(policy.text);
  });
});

describe("agent wallet earnings grouping", () => {
  it("adds string amounts as numbers instead of concatenating them", () => {
    const days = groupDailyEarnings([
      { id: "1", type: "manual_adjustment", amount_cents: "200" as unknown as number, created_at: "2026-12-24T05:53:15.000Z", call_id: null },
      { id: "2", type: "manual_adjustment", amount_cents: "123" as unknown as number, created_at: "2026-12-24T05:53:15.000Z", call_id: null },
      { id: "3", type: "top_up", amount_cents: "1000" as unknown as number, created_at: "2026-12-24T05:53:02.000Z", call_id: null },
    ]);
    expect(days).toEqual([{ date: "2026-12-24", earnings_cents: 1323 }]);
  });
});

describe("grant and revoke", () => {
  it("sends a grant as consented=true and a revoke as consented=false", () => {
    expect(consentRequestBody(true)).toEqual({ consented: true });
    expect(consentRequestBody(false)).toEqual({ consented: false });
  });

  it("reads the agent's consent state out of the API response", () => {
    expect(readConsentState({ data: { consent: { consented: true } } }).consented).toBe(true);
    expect(readConsentState({ data: { consent: { consented: false } } }).consented).toBe(false);
    // No state at all means no consent — the safe direction.
    expect(readConsentState({ data: {} }).consented).toBe(false);
    expect(readConsentState(null).consented).toBe(false);
  });
});
