import { describe, expect, it } from "vitest";
import {
  CONTACT_LIMITS,
  EMPTY_CONTACT_FORM,
  validateContactField,
  validateContactForm,
  type ContactFormValues,
} from "./contact-validation";

const VALID: ContactFormValues = {
  ...EMPTY_CONTACT_FORM,
  name: "Eleanor Vance",
  email: "e.vance@agency.com",
  phone: "+1 (555) 019-2834",
  agency: "Pinnacle Direct Benefits",
  message: "Medicare and Final Expense inbound calls for a team of 12 agents.",
};

describe("contact form validation (mirrors contactMessageSchema)", () => {
  it("requires name, email and message but not phone or agency", () => {
    const errors = validateContactForm(EMPTY_CONTACT_FORM);
    expect(Object.keys(errors).sort()).toEqual(["email", "message", "name"]);
    expect(errors.phone).toBeUndefined();
    expect(errors.agency).toBeUndefined();
  });

  it("accepts a complete form", () => {
    expect(validateContactForm(VALID)).toEqual({});
  });

  it("treats whitespace-only name and message as missing", () => {
    const errors = validateContactForm({ ...VALID, name: "   ", message: " \n\t " });
    expect(errors.name).toBe("Enter your full name.");
    expect(errors.message).toBe("Tell us a little about what you need.");
  });

  it("rejects malformed emails", () => {
    for (const email of ["eleanor", "eleanor@", "@agency.com", "eleanor@agency"]) {
      expect(validateContactForm({ ...VALID, email }).email).toBe(
        "Enter a valid email address, like name@agency.com.",
      );
    }
    expect(validateContactForm({ ...VALID, email: "e.vance@agency.com" }).email).toBeUndefined();
  });

  it("enforces the same length caps as the server schema", () => {
    expect(validateContactField("phone", { ...VALID, phone: "1".repeat(CONTACT_LIMITS.phone + 1) })).toContain(
      "phone number",
    );
    expect(validateContactField("agency", { ...VALID, agency: "a".repeat(CONTACT_LIMITS.agency + 1) })).toContain(
      "agency name",
    );
    expect(validateContactField("name", { ...VALID, name: "a".repeat(CONTACT_LIMITS.name + 1) })).toContain(
      "name",
    );
    expect(
      validateContactField("message", { ...VALID, message: "a".repeat(CONTACT_LIMITS.message + 1) }),
    ).toContain("5,000");
  });

  it("allows empty optional fields and a trimmed valid email", () => {
    expect(validateContactField("phone", { ...VALID, phone: "" })).toBeUndefined();
    expect(validateContactField("agency", { ...VALID, agency: "" })).toBeUndefined();
    expect(validateContactForm({ ...VALID, email: "  e.vance@agency.com  " }).email).toBeUndefined();
  });

  it("keeps the default selectors the API expects", () => {
    expect(EMPTY_CONTACT_FORM.inquiryType).toBe("Agency Inbound Calls");
    expect(EMPTY_CONTACT_FORM.callVolume).toBe("1,000 - 5,000");
  });
});
