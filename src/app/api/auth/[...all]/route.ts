import { toNextJsHandler } from "better-auth/next-js";
import { auth, authConfigurationPresent } from "@/server/auth";
import { createRateLimiter, clientIp } from "@/server/rate-limit";
import { scheduleAccessLog } from "@/server/services/access-log";
import { scheduleSignupConsent } from "@/server/services/signup-consent";
import { queryOne } from "@/server/db";

const handler = toNextJsHandler(auth.handler);
const unavailable = () => Response.json({ error: "Authentication service is not configured" }, { status: 503 });

// Throttle login/register/reset/verify attempts per IP (Redis-backed, memory fallback).
const authLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

function isLoginRequest(request: Request): boolean {
  return new URL(request.url).pathname.includes("/sign-in/");
}

function isSignUpRequest(request: Request): boolean {
  const pathname = new URL(request.url).pathname;
  return pathname.includes("/sign-up/");
}

interface SignupInput {
  termsAccepted: boolean;
  smsOptIn: boolean;
  email: string | null;
  name: string | null;
  phone: string | null;
}

/**
 * Read the signup form flags from a cloned request body. Better Auth's
 * sign-up endpoint accepts JSON (or form-encoded) bodies; the register page
 * always sends JSON with two separate consent flags.
 */
async function readSignupInput(request: Request): Promise<SignupInput> {
  let parsed: unknown = {};
  try {
    parsed = await request.clone().json();
  } catch {
    parsed = {};
  }
  const body: Record<string, unknown> =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const stringOrNull = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  return {
    termsAccepted: body.terms_accepted === true,
    smsOptIn: body.sms_opt_in === true,
    email: stringOrNull(body.email),
    name: stringOrNull(body.name),
    phone: stringOrNull(body.phone_number),
  };
}

interface LoginOutcome {
  failed: boolean;
  userId: string | null;
}

interface SignupOutcome {
  userId: string | null;
}

/**
 * Read the Better Auth outcome without consuming the response body.
 *
 * A successful sign-in identifies the user in the response payload. A failed
 * sign-in must not guess an actor from the submitted email, so it stays null.
 */
async function readLoginOutcome(response: Response): Promise<LoginOutcome> {
  const record = await readJsonRecord(response);
  const user = record?.user && typeof record.user === "object"
    ? (record.user as Record<string, unknown>)
    : null;
  const userId = typeof user?.id === "string" ? user.id : null;
  const failed = !response.ok || (record?.error !== undefined && record.error !== null);

  return { failed, userId };
}

async function readJsonRecord(response: Response): Promise<Record<string, unknown> | null> {
  let payload: unknown = null;
  try {
    payload = await response.clone().json();
  } catch {
    // A non-JSON response still has an HTTP status; that is enough evidence.
  }
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
}

async function readSignupOutcome(response: Response): Promise<SignupOutcome> {
  if (!response.ok) return { userId: null };
  const record = await readJsonRecord(response);
  const user = record?.user && typeof record.user === "object"
    ? (record.user as Record<string, unknown>)
    : null;
  const userId = typeof user?.id === "string" ? user.id : null;
  return { userId };
}

export async function GET(request: Request) { return authConfigurationPresent ? handler.GET(request) : unavailable(); }
export async function POST(request: Request) {
  const startedAt = Date.now();
  if (!authConfigurationPresent) return unavailable();

  const loginRequest = isLoginRequest(request);
  const signupRequest = isSignUpRequest(request);
  const signupInput = signupRequest ? await readSignupInput(request) : null;

  if (!(await authLimiter(clientIp(request)))) {
    if (loginRequest) {
      scheduleAccessLog({
        request,
        event: "login_failure",
        status: 429,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    }
    return Response.json({ error: "Too many requests — try again in a minute" }, { status: 429 });
  }

  // Terms acceptance is a hard server-side gate, not only a disabled button.
  if (signupRequest && signupInput?.termsAccepted !== true) {
    return Response.json(
      {
        code: "TERMS_NOT_ACCEPTED",
        message: "You must accept the Terms of Service and Privacy Policy to create an account.",
      },
      { status: 400 },
    );
  }

  try {
    const response = await handler.POST(request);
    if (loginRequest) {
      const outcome = await readLoginOutcome(response);
      scheduleAccessLog({
        request,
        event: outcome.failed ? "login_failure" : "login_success",
        actor: { userId: outcome.userId },
        status: response.status,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    } else if (signupRequest && signupInput) {
      const outcome = await readSignupOutcome(response);
      if (outcome.userId) {
        // Better Auth returns a synthetic user for a duplicate email when
        // verification is required. Only a real inserted user has a DB row,
        // so a duplicate attempt never writes consent/signup evidence.
        const realUser = await queryOne<{
          id: string;
          email: string | null;
          name: string | null;
          phone_number: string | null;
        }>(
          `SELECT id, email, name, phone_number FROM "user" WHERE id = $1`,
          [outcome.userId],
        ).catch(() => null);

        if (realUser) {
          scheduleAccessLog({
            request,
            event: "signup",
            actor: { userId: realUser.id },
            status: response.status,
            durationMs: Math.max(0, Date.now() - startedAt),
          });
          scheduleSignupConsent({
            request,
            userId: realUser.id,
            email: realUser.email ?? signupInput.email,
            fullName: realUser.name ?? signupInput.name,
            phone: realUser.phone_number ?? signupInput.phone,
            termsAccepted: true,
            smsOptIn: signupInput.smsOptIn,
          });
        }
      }
    }
    return response;
  } catch (error) {
    if (loginRequest) {
      scheduleAccessLog({
        request,
        event: "login_failure",
        status: 500,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    }
    throw error;
  }
}
