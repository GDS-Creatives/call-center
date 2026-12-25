import { describe, expect, it } from "vitest";
import { notificationMessage, notificationSummary, notificationTopicLabel } from "./notification-text";

describe("notificationMessage", () => {
  it("formats a closed_sale.closed row from the three safe fields", () => {
    expect(
      notificationMessage({
        topic: "closed_sale.closed",
        payload: { first_name: "Jordan", policy_type: "FE", carrier: "AP" },
      }),
    ).toBe("Jordan closed an FE policy with AP");
  });

  it("uses the payload message when present (lead + support rows)", () => {
    expect(
      notificationMessage({
        topic: "lead.assigned",
        payload: { message: "Lead assigned to an agent" },
      }),
    ).toBe("Lead assigned to an agent");
    expect(
      notificationMessage({
        topic: "support.reply",
        payload: { subject: "helo test" },
      }),
    ).toBe("helo test");
  });

  it("falls back to the topic when closed-sale fields are malformed", () => {
    expect(
      notificationMessage({
        topic: "closed_sale.closed",
        payload: { first_name: "Jordan", policy_type: "NOPE", carrier: "AP" },
      }),
    ).toBe("closed_sale.closed");
  });

  it("falls back to the topic when nothing is present", () => {
    expect(notificationMessage({ topic: "call.new", payload: null })).toBe("call.new");
  });
});

describe("notificationSummary", () => {
  it("truncates long messages with an ellipsis", () => {
    const long = "x".repeat(100);
    expect(notificationSummary({ topic: "t", payload: { message: long } }, 80)).toBe(`${"x".repeat(80)}…`);
  });
  it("keeps short messages untouched", () => {
    expect(
      notificationSummary({ topic: "closed_sale.closed", payload: { first_name: "John", policy_type: "TERM", carrier: "MOO" } }),
    ).toBe("John closed a TERM policy with MOO");
  });
});

describe("notificationTopicLabel", () => {
  it("maps known topics to readable labels", () => {
    expect(notificationTopicLabel("closed_sale.closed")).toBe("Closed sale");
    expect(notificationTopicLabel("funding.warning")).toBe("Funding reminder");
  });
  it("humanises unknown dot topics instead of showing raw keys", () => {
    expect(notificationTopicLabel("call.missed")).toBe("Missed call");
    expect(notificationTopicLabel("custom.event_name")).toBe("Custom Event Name");
  });
});
