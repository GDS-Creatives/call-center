import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * /dashboard/wallet is the agency Ledger. The visual-QA pass found a plain
 * agent landing on it (titled "Ledger", carrying agency copy) while the APIs
 * behind it refuse plain agents. These tests pin the SERVER routing decision:
 * admins and agency heads get the ledger, plain agents get their own
 * "My Wallet" page (/dashboard/wallet/agent), publishers their portal.
 */

const redirectMock = vi.fn((path: string) => {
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

// The ledger is a client component; stub it so this stays a pure routing test.
vi.mock("@/app/dashboard/wallet/ledger-client", () => ({
  default: () => null,
}));

async function loadPage() {
  vi.resetModules();
  const mod = await import("@/app/dashboard/wallet/page");
  return mod.default;
}

describe("/dashboard/wallet role routing", () => {
  beforeEach(() => {
    redirectMock.mockClear();
    resolveAuthMock.mockReset();
  });

  it("sends a plain agent to their own My Wallet page", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "agent" }, agencyId: "a1", membership: { id: "m1" }, isHead: false });
    const Page = await loadPage();
    await expect(Page()).rejects.toThrow("NEXT_REDIRECT:/dashboard/wallet/agent");
    expect(redirectMock).toHaveBeenCalledWith("/dashboard/wallet/agent");
  });

  it("sends a publisher to the publisher portal", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "publisher" }, agencyId: null, membership: null, isHead: false });
    const Page = await loadPage();
    await expect(Page()).rejects.toThrow("NEXT_REDIRECT:/dashboard/publisher");
    expect(redirectMock).toHaveBeenCalledWith("/dashboard/publisher");
  });

  it("renders the agency ledger for an admin", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "admin" }, agencyId: "a1", membership: { id: "m1" }, isHead: false });
    const Page = await loadPage();
    await expect(Page()).resolves.toBeDefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("renders the agency ledger for an agency head (an elevated agent)", async () => {
    resolveAuthMock.mockResolvedValue({ user: { role: "agent" }, agencyId: "a1", membership: { id: "m1" }, isHead: true });
    const Page = await loadPage();
    await expect(Page()).resolves.toBeDefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("renders when there is no session (the proxy guards the route)", async () => {
    resolveAuthMock.mockResolvedValue(null);
    const Page = await loadPage();
    await expect(Page()).resolves.toBeDefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
