import { describe, expect, it } from "vitest";
import { ValidationError } from "@/server/errors";
import {
  ensureAgentProfile,
  ensureAgentProfileForUser,
  validateSignupProducts,
  validateSignupTerms,
  type AgentOnboardingAgentRow,
  type AgentOnboardingStore,
  type EnsureAgentProfileFetcher,
} from "./agent-onboarding";

const HOUR = 60 * 60 * 1000;

const VALID_PRODUCTS = ["Medicare", "Final Expense", "ACA"];

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    map,
  };
}

function fakeFetcher(options: { ok?: boolean; status?: number; body?: unknown } = {}) {
  const calls: { url: string; body: string }[] = [];
  const fetcher: EnsureAgentProfileFetcher = async (url, init) => {
    calls.push({ url, body: init.body });
    return {
      ok: options.ok ?? true,
      status: options.status ?? 200,
      json: async () =>
        options.body ?? { success: true, message: "ok", data: { id: "agent-1" } },
    };
  };
  return { fetcher, calls };
}

interface FakeStoreOptions {
  membership?: { id: string; agency_id: string } | null;
  /** The membership-scoped agent row (an agency member). */
  membershipAgent?: AgentOnboardingAgentRow | null;
  /** The pending row keyed by login identity (no membership yet). */
  pendingAgent?: AgentOnboardingAgentRow | null;
}

function fakeStore(options: FakeStoreOptions = {}) {
  const state = {
    membershipAgent: options.membershipAgent ?? null,
    pendingAgent: options.pendingAgent ?? null,
    created: [] as {
      agency_id: string | null;
      membership_id: string | null;
      user_id: string;
      skills?: string[];
      states?: string[];
    }[],
    updates: [] as { id: string; data: Record<string, unknown> }[],
  };

  const store: AgentOnboardingStore = {
    findActiveMembership: async () => options.membership ?? null,
    findByMembershipId: async () => state.membershipAgent,
    findByUserId: async () => state.pendingAgent,
    create: async (data) => {
      state.created.push(data);
      const created: AgentOnboardingAgentRow = {
        id: "agent-new",
        agency_id: data.agency_id,
        membership_id: data.membership_id,
        user_id: data.user_id,
        skills: data.skills ?? [],
        states: data.states ?? [],
      };
      state.pendingAgent = created;
      return created;
    },
    update: async (id, data) => {
      state.updates.push({ id, data });
      if (state.membershipAgent && state.membershipAgent.id === id) {
        state.membershipAgent = { ...state.membershipAgent, ...data };
        return state.membershipAgent;
      }
      if (state.pendingAgent && state.pendingAgent.id === id) {
        state.pendingAgent = { ...state.pendingAgent, ...data };
        return state.pendingAgent;
      }
      throw new Error(`no agent row to update: ${id}`);
    },
    assertValidSkills: async (names) => {
      const valid = new Set(VALID_PRODUCTS);
      const invalid = names.filter((name) => !valid.has(name));
      if (invalid.length > 0) {
        throw new ValidationError(`Unknown skills: ${invalid.join(", ")}`);
      }
      return names;
    },
  };

  return { store, state };
}

function storedPreferences(overrides: Partial<{
  products: string[];
  states: string[];
  email: string;
  savedAt: number;
}> = {}) {
  return JSON.stringify({
    products: overrides.products ?? ["Final Expense"],
    states: overrides.states ?? [],
    email: overrides.email ?? "agent@example.com",
    savedAt: overrides.savedAt ?? Date.now(),
  });
}

describe("ensureAgentProfile (client)", () => {
  it("reads the stored selection and posts product NAMES", async () => {
    const storage = fakeStorage({
      pending_signup_preferences: storedPreferences({
        products: ["Final Expense", "Medicare"],
        states: ["TX"],
      }),
    });
    const { fetcher, calls } = fakeFetcher();

    const result = await ensureAgentProfile({
      storage,
      fetcher,
      signedInEmail: "agent@example.com",
    });

    expect(result.applied).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/v1/signup/preferences");
    expect(JSON.parse(calls[0].body)).toEqual({
      products: ["Final Expense", "Medicare"],
      states: ["TX"],
    });
  });

  it("defaults licensed states to an empty list", async () => {
    const storage = fakeStorage({
      pending_signup_preferences: JSON.stringify({
        products: ["Medicare"],
        email: "agent@example.com",
        savedAt: Date.now(),
      }),
    });
    const { fetcher, calls } = fakeFetcher();

    const result = await ensureAgentProfile({
      storage,
      fetcher,
      signedInEmail: "agent@example.com",
    });

    expect(result.preferences?.states).toEqual([]);
    expect(JSON.parse(calls[0].body).states).toEqual([]);
  });

  it("degrades gracefully when the stored selection is missing, malformed or expired", async () => {
    const { fetcher, calls } = fakeFetcher();

    const missing = await ensureAgentProfile({ storage: fakeStorage(), fetcher });
    expect(missing.applied).toBe(false);
    expect(missing.reason).toBe("missing");

    const malformed = await ensureAgentProfile({
      storage: fakeStorage({ pending_signup_preferences: "{not-json" }),
      fetcher,
    });
    expect(malformed.applied).toBe(false);
    expect(malformed.reason).toBe("malformed");

    const expired = await ensureAgentProfile({
      storage: fakeStorage({
        pending_signup_preferences: storedPreferences({ savedAt: Date.now() - 25 * HOUR }),
      }),
      fetcher,
    });
    expect(expired.applied).toBe(false);
    expect(expired.reason).toBe("expired");

    // Nothing was sent and nothing threw.
    expect(calls).toHaveLength(0);
  });

  it("rejects a selection made for a different account", async () => {
    const storage = fakeStorage({
      pending_signup_preferences: storedPreferences({ email: "one@example.com" }),
    });
    const { fetcher, calls } = fakeFetcher();

    const result = await ensureAgentProfile({
      storage,
      fetcher,
      signedInEmail: "other@example.com",
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("email-mismatch");
    expect(calls).toHaveLength(0);
  });

  it("keeps the local copy when the server has no session yet", async () => {
    const storage = fakeStorage({
      pending_signup_preferences: storedPreferences(),
    });
    const { fetcher } = fakeFetcher({ ok: false, status: 401 });

    const result = await ensureAgentProfile({ storage, fetcher });

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("not-signed-in");
    expect(storage.map.get("pending_signup_preferences")).toBeTruthy();
  });
});

describe("ensureAgentProfileForUser (server write path)", () => {
  it("creates a pending row for a membership-less signup — never an arbitrary agency", async () => {
    const { store, state } = fakeStore();

    const result = await ensureAgentProfileForUser(
      "u-1",
      { products: ["Medicare"], states: ["TX"] },
      store,
    );

    expect(result.created).toBe(true);
    expect(state.created).toHaveLength(1);
    expect(state.created[0]).toMatchObject({
      agency_id: null,
      membership_id: null,
      user_id: "u-1",
      skills: ["Medicare"],
      states: ["TX"],
    });
  });

  it("never creates a second pending row", async () => {
    const { store, state } = fakeStore({
      pendingAgent: {
        id: "agent-pending",
        agency_id: null,
        membership_id: null,
        user_id: "u-1",
        skills: [],
        states: [],
      },
    });

    const result = await ensureAgentProfileForUser("u-1", { products: ["ACA"] }, store);

    expect(result.created).toBe(false);
    expect(state.created).toHaveLength(0);
    expect(result.agent.id).toBe("agent-pending");
    expect(result.agent.skills).toEqual(["ACA"]);
  });

  it("prefers the membership-scoped agent and leaves the pending row alone", async () => {
    const { store, state } = fakeStore({
      membership: { id: "m-1", agency_id: "agency-1" },
      membershipAgent: {
        id: "agent-membership",
        agency_id: "agency-1",
        membership_id: "m-1",
        user_id: "u-1",
        skills: [],
        states: [],
      },
      pendingAgent: {
        id: "agent-pending",
        agency_id: null,
        membership_id: null,
        user_id: "u-1",
        skills: [],
        states: [],
      },
    });

    const result = await ensureAgentProfileForUser("u-1", { products: ["Medicare"] }, store);

    expect(result.agent.id).toBe("agent-membership");
    expect(result.agent.skills).toEqual(["Medicare"]);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].id).toBe("agent-membership");
    // The pending row is untouched.
    expect(state.pendingAgent?.skills).toEqual([]);
    expect(state.created).toHaveLength(0);
  });

  it("adopts the pending row when the account joined an agency later", async () => {
    const { store, state } = fakeStore({
      membership: { id: "m-1", agency_id: "agency-1" },
      pendingAgent: {
        id: "agent-pending",
        agency_id: null,
        membership_id: null,
        user_id: "u-1",
        skills: [],
        states: [],
      },
    });

    const result = await ensureAgentProfileForUser("u-1", { products: ["Medicare"] }, store);

    expect(result.created).toBe(false);
    expect(state.created).toHaveLength(0);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].id).toBe("agent-pending");
    expect(state.updates[0].data).toMatchObject({
      agency_id: "agency-1",
      membership_id: "m-1",
    });
    expect(result.agent.id).toBe("agent-pending");
  });

  it("is idempotent — applying the same selection twice does not duplicate", async () => {
    const { store, state } = fakeStore({
      pendingAgent: {
        id: "agent-pending",
        agency_id: null,
        membership_id: null,
        user_id: "u-1",
        skills: ["Medicare"],
        states: ["TX"],
      },
    });

    const first = await ensureAgentProfileForUser(
      "u-1",
      { products: ["Medicare"], states: ["TX"] },
      store,
    );
    const second = await ensureAgentProfileForUser(
      "u-1",
      { products: ["Medicare"], states: ["TX"] },
      store,
    );

    expect(first.agent.skills).toEqual(["Medicare"]);
    expect(first.agent.states).toEqual(["TX"]);
    expect(second.agent.skills).toEqual(["Medicare"]);
    expect(second.agent.states).toEqual(["TX"]);
    expect(second.updated).toBe(false);
    expect(state.updates).toHaveLength(0);
  });

  it("rejects unknown products and unknown states", async () => {
    const { store } = fakeStore();

    await expect(
      ensureAgentProfileForUser("u-1", { products: ["Not A Product"] }, store),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      ensureAgentProfileForUser("u-1", { products: ["Medicare"], states: ["ZZ"] }, store),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("signup step validation", () => {
  it("requires the Terms + Privacy checkbox on step 1", () => {
    expect(validateSignupTerms(false).ok).toBe(false);
    expect(validateSignupTerms(false).message).toBeTruthy();
    expect(validateSignupTerms(true).ok).toBe(true);
  });

  it("requires at least one product on step 2 (licensed states stay optional)", () => {
    expect(validateSignupProducts([]).ok).toBe(false);
    expect(validateSignupProducts(["Medicare"]).ok).toBe(true);
  });
});
