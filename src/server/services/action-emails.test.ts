import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/server/db", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
}));

vi.mock("@/server/services/notify", () => ({
  notify: vi.fn(),
}));

vi.mock("@/server/email", () => ({
  sendEmail: vi.fn(),
}));

import { queryOne } from "@/server/db";
import { sendEmail } from "@/server/email";
import { AGENT_EFFECTIVE_OWNER_SQL } from "@/server/repositories/agents";
import { notify } from "@/server/services/notify";
import {
  sendAgentApproved,
  sendAgentWelcome,
  sendMemberAdded,
  membershipEmail,
  sendFundingLockNotice,
} from "./action-emails";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("action-emails", () => {
  it("agent approved notifies inbox + agent email", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce({ user_id: "u-1", name: "Arjun" }) // agent row
      .mockResolvedValueOnce({ name: "Acme" }) // agency
      .mockResolvedValueOnce({ email: "arjun@example.com" }); // user email
    await sendAgentApproved({ agencyId: "agency-1", agentId: "agent-1" });
    expect(notify).toHaveBeenCalledOnce();
    const opts = vi.mocked(notify).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(opts).toMatchObject({
      userId: "u-1",
      topic: "agent.approved",
      emailTo: "arjun@example.com",
    });
    expect(opts.emailSubject as string).toContain("approved");
  });

  it("agent welcome resolves the login email for inbox + mail", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce({ user_id: "u-2" }) // membership
      .mockResolvedValueOnce({ name: "Acme" }) // agency
      .mockResolvedValueOnce({ name: "Mei" }) // agent name
      .mockResolvedValueOnce({ email: "mei@example.com" }); // user email
    await sendAgentWelcome({ agencyId: "agency-1", membershipId: "m-1", agentId: "agent-2" });
    expect(notify).toHaveBeenCalledOnce();
    const opts = vi.mocked(notify).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(opts).toMatchObject({ topic: "agent.welcome", emailTo: "mei@example.com" });
  });

  it("member added never throws when the user row is missing", async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce({ name: "Acme" })
      .mockResolvedValueOnce(null);
    await expect(sendMemberAdded({ agencyId: "agency-1", userId: "ghost" })).resolves.toBeUndefined();
    const opts = vi.mocked(notify).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(opts.emailTo).toBeNull();
  });

  it("membershipEmail returns null on missing rows without throwing", async () => {
    vi.mocked(queryOne).mockResolvedValueOnce(null);
    await expect(membershipEmail("nope")).resolves.toBeNull();
  });

  it("resolves an agents.user_id fallback for the funding notice when there is no membership", async () => {
    // A pending-at-sign-up agent can have agents.user_id set and no
    // membership. The old INNER JOINs made that owner unresolvable, so the
    // funding notice was correctly written but no mail was sent.
    vi.mocked(queryOne)
      .mockResolvedValueOnce({ user_id: "fallback-user", name: "Fallback Owner" })
      .mockResolvedValueOnce({ email: "fallback-owner@example.test" });

    await sendFundingLockNotice({
      agencyId: "agency-1",
      agentId: "agent-without-membership",
      daysSinceFunding: 14,
    });

    const [identitySql, identityParams] = vi.mocked(queryOne).mock.calls[0] as [string, unknown[]];
    expect(identitySql).toContain(AGENT_EFFECTIVE_OWNER_SQL);
    expect(identitySql).toContain("LEFT JOIN app.memberships m ON m.id = a.membership_id");
    expect(identitySql).toContain(`LEFT JOIN "user" u ON u.id = ${AGENT_EFFECTIVE_OWNER_SQL}`);
    expect(identitySql).toContain("WHERE a.id = $1");
    expect(identityParams).toEqual(["agent-without-membership"]);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "fallback-owner@example.test" }),
    );
    expect(notify).not.toHaveBeenCalled();
  });
});
