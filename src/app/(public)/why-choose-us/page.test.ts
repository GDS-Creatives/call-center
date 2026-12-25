import { beforeEach, describe, expect, it, vi } from "vitest";

const redirectMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
}));

const { default: WhyChooseUsPage } = await import("./page");

describe("/why-choose-us cleanup redirect", () => {
  beforeEach(() => {
    redirectMock.mockReset();
  });

  it("redirects the retired hidden page to /about", () => {
    WhyChooseUsPage();
    expect(redirectMock).toHaveBeenCalledWith("/about");
  });
});
