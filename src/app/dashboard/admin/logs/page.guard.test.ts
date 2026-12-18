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

vi.mock("@/server/services/admin-logs", () => ({
  ADMIN_LOG_TYPE_OPTIONS: {
    access: [],
    webhooks: [],
    payments: [],
    calls: [],
  },
}));

vi.mock("./logs-dashboard", () => ({
  default: () => "logs-dashboard-marker",
}));

const { default: AdminLogsPage } = await import("./page");

beforeEach(() => {
  vi.clearAllMocks();
  redirectMock.mockImplementation((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  });
});

describe("Admin Logs server page guard", () => {
  it("redirects an unauthenticated visitor to login", async () => {
    resolveAuthMock.mockResolvedValue(null);
    await expect(AdminLogsPage()).rejects.toThrow("REDIRECT:/login");
  });

  it("redirects an agent, including an agency head", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "agent@example.com", name: "Agent", role: "agent" },
      session: { id: "session-1" },
      agencyId: "agency-1",
      membership: { id: "membership-1", agency_id: "agency-1", role: "agent" },
      isHead: true,
    });
    await expect(AdminLogsPage()).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("redirects a publisher", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "publisher@example.com", name: "Publisher", role: "publisher" },
      session: { id: "session-1" },
      agencyId: null,
      membership: null,
      isHead: false,
    });
    await expect(AdminLogsPage()).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("renders the log shell for a platform admin", async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: "user-1", email: "admin@example.com", name: "Admin", role: "admin" },
      session: { id: "session-1" },
      agencyId: null,
      membership: null,
      isHead: false,
    });
    const page = await AdminLogsPage();
    expect(renderToStaticMarkup(page)).toContain("logs-dashboard-marker");
  });
});
