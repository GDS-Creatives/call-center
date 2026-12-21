/**
 * Client-side validation + shape for the public /contact form.
 *
 * Mirrors the server contract in `src/server/validate.ts` (`contactMessageSchema`):
 *   name    1–255   required
 *   email   valid email, ≤255   required
 *   phone   ≤32     optional
 *   agency  ≤255    optional
 *   message 1–5000  required
 *   callVolume / inquiryType are optional selectors (≤64 / ≤100)
 *
 * The client only adds immediate, field-level feedback; the API stays the
 * source of truth and rejects anything it does not like.
 */

export interface ContactFormValues {
  name: string;
  email: string;
  phone: string;
  agency: string;
  callVolume: string;
  inquiryType: string;
  message: string;
}

export type ContactField = "name" | "email" | "phone" | "agency" | "message";

export type ContactErrors = Partial<Record<ContactField, string>>;

export const CONTACT_LIMITS = {
  name: 255,
  email: 255,
  phone: 32,
  agency: 255,
  callVolume: 64,
  inquiryType: 100,
  message: 5000,
} as const;

export const EMPTY_CONTACT_FORM: ContactFormValues = {
  name: "",
  email: "",
  phone: "",
  agency: "",
  callVolume: "1,000 - 5,000",
  inquiryType: "Agency Inbound Calls",
  message: "",
};

/** Same shape zod's `z.string().email()` accepts for the values people type. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateContactField(
  field: ContactField,
  values: ContactFormValues,
): string | undefined {
  const value = values[field].trim();

  if (field === "name") {
    if (!value) return "Enter your full name.";
    if (value.length > CONTACT_LIMITS.name) {
      return `Keep your name under ${CONTACT_LIMITS.name} characters.`;
    }
    return undefined;
  }

  if (field === "email") {
    if (!value) return "Enter your work email.";
    if (!EMAIL_PATTERN.test(value)) return "Enter a valid email address, like name@agency.com.";
    if (value.length > CONTACT_LIMITS.email) {
      return `Keep your email under ${CONTACT_LIMITS.email} characters.`;
    }
    return undefined;
  }

  if (field === "phone") {
    if (value.length > CONTACT_LIMITS.phone) {
      return `Keep your phone number under ${CONTACT_LIMITS.phone} characters.`;
    }
    return undefined;
  }

  if (field === "agency") {
    if (value.length > CONTACT_LIMITS.agency) {
      return `Keep the agency name under ${CONTACT_LIMITS.agency} characters.`;
    }
    return undefined;
  }

  // message
  if (!value) return "Tell us a little about what you need.";
  if (value.length > CONTACT_LIMITS.message) {
    return `Keep your message under ${CONTACT_LIMITS.message.toLocaleString("en-US")} characters.`;
  }
  return undefined;
}

export function validateContactForm(values: ContactFormValues): ContactErrors {
  const errors: ContactErrors = {};
  const fields: ContactField[] = ["name", "email", "phone", "agency", "message"];
  for (const field of fields) {
    const error = validateContactField(field, values);
    if (error) errors[field] = error;
  }
  return errors;
}
