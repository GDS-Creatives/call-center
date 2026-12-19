import fs from "node:fs";
import path from "node:path";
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

vi.mock("./agent-360-dashboard", () => ({
  default: () => "agent-360-dashboard-marker",
}));

vi.mock("./agent-profile-panel", () => ({
  default: () => "agent-profile-legacy-marker",
}));

const { default: AgentDetailPage } = await import("./page");

const AGENT_ID = "00000000-0000-4000-8000-000000000001";

function renderPage(id = AGENT_ID) {
  return AgentDetailPage({ params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  redirectMock.mockImplementation((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  });
});

describe("/dashboard/agents/[id] server page guard", () => {
  it("redirects an unauthenticated visitor to login with the agent path", async () => {
    resolveAuthMock.mockResolvedValue(null);
    await expect(renderPage()).rejects.toThrow("REDIRECT:/login?redirect=");
    const redirectUrl = redirectMock.mock.calls[0][0] as string;
    expect(decodeURIComponent(redirectUrl)).toContain(`/dashboard/agents/${AGENT_ID}`);
  });

  it("gives an ordinary agent only the legacy profile fallback — never Agent 360 evidence", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "agent@example.com", name: "Agent", role: "agent" },
      session: { id: "session-1" },
      agencyId: "agency-1",
      membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
      isHead: false,
    });
    const page = await renderPage();
    const html = renderToStaticMarkup(page);
    expect(html).toContain("agent-profile-legacy-marker");
    expect(html).not.toContain("agent-360-dashboard-marker");
  });

  it("does not elevate an agency head into Agent 360", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "head@example.com", name: "Head", role: "agent" },
      session: { id: "session-1" },
      agencyId: "agency-1",
      membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
      isHead: true,
    });
    const page = await renderPage();
    const html = renderToStaticMarkup(page);
    expect(html).toContain("agent-profile-legacy-marker");
    expect(html).not.toContain("agent-360-dashboard-marker");
  });

  it("gives a publisher only the legacy profile fallback", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "pub@example.com", name: "Publisher", role: "publisher" },
      session: { id: "session-1" },
      agencyId: null,
      membership: null,
      isHead: false,
    });
    const page = await renderPage();
    const html = renderToStaticMarkup(page);
    expect(html).toContain("agent-profile-legacy-marker");
    expect(html).not.toContain("agent-360-dashboard-marker");
  });

  it("renders the six-tab Agent 360 shell for a platform admin", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "admin@example.com", name: "Admin", role: "admin" },
      session: { id: "session-1" },
      agencyId: null,
      membership: null,
      isHead: false,
    });
    const page = await renderPage();
    const html = renderToStaticMarkup(page);
    expect(html).toContain("agent-360-dashboard-marker");
    expect(html).not.toContain("agent-profile-legacy-marker");
  });

  it("is a server guard: no client directive, agents:manage only, no head elevation", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src", "app", "dashboard", "agents", "[id]", "page.tsx"),
      "utf8",
    );
    expect(source).not.toContain('"use client"');
    expect(source).toContain('hasPermission(auth.user.role as Role, "agents", "manage")');
    expect(source).not.toContain("allowHead");
    expect(source).not.toContain("isHead");
  });
});
