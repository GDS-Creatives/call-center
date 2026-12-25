import { after } from "next/server";
import { query } from "@/server/db";
import { clientIpDetails } from "@/server/rate-limit";
import { deviceFingerprintForRequest } from "@/server/services/access-log";

export interface SignupConsentInput {
  request: Request;
  userId: string;
  email: string | null;
  fullName: string | null;
  phone: string | null;
  termsAccepted: boolean;
  smsOptIn: boolean;
}

/**
 * Persist the signup consent evidence (terms acceptance + optional SMS opt-in)
 * with the server-resolved IP, user agent and device fingerprint.
 *
 * Append-only by convention: callers insert one row per real signup and never
 * update/delete it. Fire-and-forget — evidence must never fail signup.
 */
export async function recordSignupConsent(input: SignupConsentInput): Promise<void> {
  const ipDetails = clientIpDetails(input.request);
  const resolvedIp = ipDetails.ip === "unknown" ? null : ipDetails.ip;
  const ipTrusted = ipDetails.trusted && resolvedIp !== null;
  const fingerprint = deviceFingerprintForRequest(input.request);

  await query(
    `INSERT INTO app.signup_consents
       (user_id, email, full_name, phone, terms_accepted, sms_opt_in,
        ip, ip_source, ip_trusted, user_agent, device_fingerprint)
     VALUES ($1, $2, $3, $4, $5, $6, $7::inet, $8, $9, $10, $11)`,
    [
      input.userId,
      input.email,
      input.fullName,
      input.phone,
      input.termsAccepted,
      input.smsOptIn,
      resolvedIp,
      ipDetails.source,
      ipTrusted,
      input.request.headers.get("user-agent"),
      fingerprint,
    ],
  );
}

/** Schedule the consent write after the auth response is sent. */
export function scheduleSignupConsent(input: SignupConsentInput): void {
  const work = () =>
    recordSignupConsent(input).catch((error) => {
      console.warn(
        "[signup-consent] evidence write failed:",
        String(error).slice(0, 200),
      );
    });

  try {
    after(work);
  } catch {
    void work();
  }
}
