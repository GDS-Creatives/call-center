import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());

vi.stubGlobal("fetch", fetchMock);

const { loadAgentOptions, loadAgencyOptions } = await import("./directory-options");

function agent(id: string) {
  return { id, user_name: `Agent ${id}`, user_email: null, display_code: `AG-${id}` };
}

describe("loadAgentOptions", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("pages through the roster instead of stopping at the first page", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://local").searchParams.get("page"));
      if (page === 1) {
        return { ok: true, json: async () => ({ data: Array.from({ length: 100 }, (_, i) => agent(`a${i}`)) }) };
      }
      return { ok: true, json: async () => ({ data: [agent("last")] }) };
    });

    const options = await loadAgentOptions();

    expect(options).toHaveLength(101);
    expect(options[100].id).toBe("last");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops when a page comes back short", async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ data: [agent("only")] }),
    }));

    const options = await loadAgentOptions();

    expect(options).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops on a failed page and keeps what it already has", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://local").searchParams.get("page"));
      if (page === 1) {
        return { ok: true, json: async () => ({ data: Array.from({ length: 100 }, (_, i) => agent(`a${i}`)) }) };
      }
      return { ok: false, json: async () => ({}) };
    });

    const options = await loadAgentOptions();

    expect(options).toHaveLength(100);
  });

  it("never asks for more than the five-page cap", async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ data: Array.from({ length: 100 }, (_, i) => agent(`a${i}`)) }),
    }));

    await loadAgentOptions();

    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe("loadAgencyOptions", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("reads the agency directory", async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ data: [{ id: "ag-1", name: "Acme", slug: null, display_code: "AC-0001" }] }),
    }));

    const options = await loadAgencyOptions();

    expect(options).toHaveLength(1);
    expect(options[0].name).toBe("Acme");
  });

  it("returns nothing when the directory fails", async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, json: async () => ({}) }));

    expect(await loadAgencyOptions()).toEqual([]);
  });
});
