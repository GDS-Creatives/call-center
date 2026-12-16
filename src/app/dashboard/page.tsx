import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { resolveAuth } from "@/server/api-utils";
import AgentHome from "./agent-home";

/** Role-aware entry point for /dashboard.
 *
 * Admins and publishers are redirected on the SERVER, before the first paint,
 * so logging in never shows an intermediate "Redirecting to Admin Console…"
 * screen (the client used to render that stub and then bounce). Agents get
 * the agent console, which is the only role allowed to render here.
 *
 * `headers()` opts this route into dynamic rendering — required, because the
 * session cookie decides the destination. */
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const requestHeaders = await headers();
  const ctx = await resolveAuth(requestHeaders);
  const role = ctx?.user.role;

  if (role === "admin") redirect("/dashboard/admin");
  if (role === "publisher") redirect("/dashboard/publisher");

  // PHONE_VERIFICATION_REQUIRED is deliberately opt-in and defaults to OFF.
  // This prevents existing seeded agents from being locked out when the SMS
  // deployment is enabled before the 10DLC brand/campaign is approved.
  const phoneVerificationRequired = ["1", "true", "yes"].includes(
    (process.env.PHONE_VERIFICATION_REQUIRED ?? "").trim().toLowerCase(),
  );
  if (phoneVerificationRequired && role === "agent" && ctx?.user.id) {
    // Loaded lazily on purpose: the phone-OTP service pulls in the Telnyx SDK
    // and the database pool. A static import would load both on every
    // /dashboard render — including for admins, publishers, and for agents
    // while the gate is disabled.
    const { phoneVerificationStatus } = await import("@/server/services/phone-otp");
    const verification = await phoneVerificationStatus(ctx.user.id);
    if (!verification.verified) redirect("/verify-phone");
  }

  return <AgentHome />;
}
