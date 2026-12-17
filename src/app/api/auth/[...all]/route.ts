import { toNextJsHandler } from "better-auth/next-js";
import { auth, authConfigurationPresent } from "@/server/auth";
import { createRateLimiter, clientIp } from "@/server/rate-limit";
import { logAccessInBackground } from "@/server/services/access-log";

const handler = toNextJsHandler(auth.handler);
const unavailable = () => Response.json({ error: "Authentication service is not configured" }, { status: 503 });

// Throttle login/register/reset/verify attempts per IP (Redis-backed, memory fallback).
const authLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

function isLoginRequest(request: Request): boolean {
  return new URL(request.url).pathname.includes("/sign-in/");
}

interface LoginOutcome {
  failed: boolean;
  userId: string | null;
}

/**
 * Read the Better Auth outcome without consuming the response body.
 *
 * A successful sign-in identifies the user in the response payload. A failed
 * sign-in must not guess an actor from the submitted email, so it stays null.
 */
async function readLoginOutcome(response: Response): Promise<LoginOutcome> {
  let payload: unknown = null;
  try {
    payload = await response.clone().json();
  } catch {
    // A non-JSON response still has an HTTP status; that is enough evidence.
  }

  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const user = record?.user && typeof record.user === "object"
    ? (record.user as Record<string, unknown>)
    : null;
  const userId = typeof user?.id === "string" ? user.id : null;
  const failed = !response.ok || (record?.error !== undefined && record.error !== null);

  return { failed, userId };
}

export async function GET(request: Request) { return authConfigurationPresent ? handler.GET(request) : unavailable(); }
export async function POST(request: Request) {
  const startedAt = Date.now();
  if (!authConfigurationPresent) return unavailable();

  const loginRequest = isLoginRequest(request);

  if (!(await authLimiter(clientIp(request)))) {
    if (loginRequest) {
      logAccessInBackground({
        request,
        event: "login_failure",
        status: 429,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    }
    return Response.json({ error: "Too many requests — try again in a minute" }, { status: 429 });
  }

  try {
    const response = await handler.POST(request);
    if (loginRequest) {
      const outcome = await readLoginOutcome(response);
      logAccessInBackground({
        request,
        event: outcome.failed ? "login_failure" : "login_success",
        actor: { userId: outcome.userId },
        status: response.status,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    }
    return response;
  } catch (error) {
    if (loginRequest) {
      logAccessInBackground({
        request,
        event: "login_failure",
        status: 500,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    }
    throw error;
  }
}
