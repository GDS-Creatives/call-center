import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthMock = vi.hoisted(() => vi.fn());
const redirectMock = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
}));

vi.mock("@/server/api-utils", () => ({
  resolveAuth: resolveAuthMock,
}));

vi.mock("./reports-host", () => ({
  default: (props: { viewerRole: string; isHead: boolean }) =>
    `reports-host-marker:${props.viewerRole}:${props.isHead ? "head" : "member"}`,
}));

const { default: ReportsPage } = await import("./page");

function auth(role: string, isHead = false) {
  return {
    user: { id: "user-1", email: "user@example.com", name: "User", role },
    session: { id: "session-1" },
    agencyId: "agency-1",
    membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
    isHead,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  redirectMock.mockImplementation((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  });
});

describe("Reports server page guard", () => {
  it("redirects an unauthenticated visitor to login", async () => {
    resolveAuthMock.mockResolvedValue(null);
    await expect(ReportsPage()).rejects.toThrow("REDIRECT:/login");
  });

  it("redirects an unsupported role to the dashboard", async () => {
    resolveAuthMock.mockResolvedValue(auth("other"));
    await expect(ReportsPage()).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("renders the host for a platform admin", async () => {
    resolveAuthMock.mockResolvedValue(auth("admin"));
    const page = await ReportsPage();
    expect(renderToStaticMarkup(page)).toContain("reports-host-marker:admin:member");
  });

  it("allows an ordinary agent's scoped view", async () => {
    resolveAuthMock.mockResolvedValue(auth("agent", false));
    const page = await ReportsPage();
    expect(renderToStaticMarkup(page)).toContain("reports-host-marker:agent:member");
  });

  it("allows an agency head's scoped view", async () => {
    resolveAuthMock.mockResolvedValue(auth("agent", true));
    const page = await ReportsPage();
    expect(renderToStaticMarkup(page)).toContain("reports-host-marker:agent:head");
  });

  it("allows a publisher's scoped read", async () => {
    resolveAuthMock.mockResolvedValue({
      ...auth("publisher"),
      agencyId: null,
      membership: null,
    });
    const page = await ReportsPage();
    expect(renderToStaticMarkup(page)).toContain("reports-host-marker:publisher:member");
  });
});
