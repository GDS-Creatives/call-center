import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * /dashboard is the shared entry point for every role. Admins and publishers
 * must be redirected on the SERVER (before first paint) — the old client-side
 * stub painted a "Redirecting to Admin Console…" screen on every login.
 *
 * These tests pin the routing decision, not the visual.
 */

const redirectMock = vi.fn((path: string) => {
  // `redirect()` throws NEXT_REDIRECT in Next.js; mimic that so the caller
  // can be asserted on.
  const error = new Error(`NEXT_REDIRECT:${path}`) as Error & { digest?: string };
  error.digest = `NEXT_REDIRECT;replace;${path};307;`;
  throw error;
});

const resolveAuthMock = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (path: string) => redirectMock(path),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: "session=test" }),
}));

vi.mock("@/server/api-utils", () => ({
  resolveAuth: (...args: unknown[]) => resolveAuthMock(...args),
}));

// The agent console is a client component; stub it so this test stays a pure
// routing test with no React/DOM dependency.
vi.mock("@/app/dashboard/agent-home", () => ({
  default: () => null,
}));

// The phone-OTP service pulls in the Telnyx SDK and the database pool.
// The gate is off by default and is only consulted for agents, so the
// routing test must never depend on it.
const phoneVerificationStatusMock = vi.fn(async (_userId: string) => ({
  verified: true,
  phoneE164: null,
  verifiedAt: null,
  sendsRemaining: 3,
  attemptsRemaining: 0,
}));

vi.mock("@/server/services/phone-otp", () => ({
  phoneVerificationStatus: (userId: string) => phoneVerificationStatusMock(userId),
}));

async function loadPage() {
  vi.resetModules();
  const mod = await import("@/app/dashboard/page");
  return mod.default;
}

describe("/dashboard role routing", () => {
  beforeEach(() => {
    redirectMock.mockClear();
    resolveAuthMock.mockReset();
  });

  it("redirects an admin to the admin console", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "admin" } });
    const Page = await loadPage();
    await expect(Page()).rejects.toThrow("NEXT_REDIRECT:/dashboard/admin");
    expect(redirectMock).toHaveBeenCalledWith("/dashboard/admin");
  });

  it("redirects a publisher to the publisher portal", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "publisher" } });
    const Page = await loadPage();
    await expect(Page()).rejects.toThrow("NEXT_REDIRECT:/dashboard/publisher");
    expect(redirectMock).toHaveBeenCalledWith("/dashboard/publisher");
  });

  it("renders the agent console for an agent", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "agent" } });
    const Page = await loadPage();
    await expect(Page()).resolves.toBeDefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("renders the agent console when there is no session (proxy guards the route)", async () => {
    resolveAuthMock.mockResolvedValue(null);
    const Page = await loadPage();
    await expect(Page()).resolves.toBeDefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
