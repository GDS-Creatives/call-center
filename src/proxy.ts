import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import {
  DEVICE_ID_COOKIE,
  deviceIdFromRequest,
  logAccess,
  newDeviceId,
} from "@/server/services/access-log";

// ── Redirect map: old URL → new URL ────────────────────────────────────
// Phase A declutter: every removed nav item redirects to its new location.
// Nothing breaks — bookmarks and emails keep working.
const REDIRECTS: Record<string, string> = {
  // Agent removals
  "/dashboard/book-call": "/dashboard/onboarding",
  "/dashboard/campaign-updates": "/dashboard/calls",
  // S2 nav regroup (2026-12-21): /dashboard/notifications,
  // /dashboard/feature-requests and /dashboard/agents/subscription are live
  // pages linked from the sidebar — their stale Phase-A redirects were
  // removed so the links and the top-bar bell "View all" actually land.
  // Phase D2: the agency pool page is gone — its money now lives in the
  // agency ledger on /dashboard/wallet.
  "/dashboard/wallet/pool": "/dashboard/wallet",

  // Admin removals
  "/dashboard/leads": "/dashboard/calls?tab=leads",
  "/dashboard/recordings": "/dashboard/calls?tab=recordings",
  "/dashboard/admin/skills": "/dashboard/settings/products",
  // Phase D5: Agent Fees is a tab in the unified Payments screen.
  "/dashboard/admin/fees": "/dashboard/admin/payments?tab=fees",
};

const publicPaths = ["/", "/api/v1/health", "/api/auth"];
const authPaths = ["/login", "/register", "/forgot-password", "/reset-password", "/verify"];

// Paths that REQUIRE a session but must stay reachable while logged in.
// `authPaths` above BOUNCES logged-in users to /dashboard, so /verify-phone
// cannot live there: with the dashboard phone gate enabled that would create
// a /dashboard -> /verify-phone -> /dashboard redirect loop.
const sessionRequiredPaths = ["/verify-phone"];

function isPublicPath(pathname: string): boolean {
  return publicPaths.some((p) => pathname === p || pathname.startsWith(p));
}

function isAuthPath(pathname: string): boolean {
  // Segment-aware: match the path itself or a sub-path, never an arbitrary
  // string prefix. A plain startsWith() made "/verify-phone" look like
  // "/verify" and bounced logged-in users to /dashboard — which would also
  // deadlock the phone gate (/dashboard -> /verify-phone -> /dashboard).
  return authPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isSessionRequiredPath(pathname: string): boolean {
  return sessionRequiredPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isStaticAsset(pathname: string): boolean {
  return pathname.startsWith("/_next") || pathname.startsWith("/favicon") || pathname.includes(".");
}

/**
 * Record the page-navigation/access decision made by the proxy.
 *
 * The proxy runs before the downstream route, so it deliberately records no
 * response status: it knows the request and the decision, not the route's
 * final HTTP result. API requests are excluded because `apiHandler` records
 * their final status and duration instead.
 *
 * The write is handed to `event.waitUntil()`, the lifecycle hook Next.js 16
 * documents for Proxy background work: it extends the invocation's lifetime
 * until the promise settles, so the evidence is not dropped when the
 * response completes. A detached promise is not enough on a serverless
 * runtime.
 */
function logProxyAccess(request: NextRequest, event: NextFetchEvent): void {
  if (request.nextUrl.pathname.startsWith("/api/")) return;
  const work = logAccess({ request, event: "request" }).catch((error) => {
    console.warn("[access-log] evidence write failed:", String(error).slice(0, 200));
  });
  try {
    event.waitUntil(work);
  } catch {
    // A caller without a lifecycle event (a test): keep the write attempted.
    void work;
  }
}

/**
 * Give the browser a first-party device identifier.
 *
 * The id is 128 bits of OUR randomness, kept by the browser — not derived
 * from anything the browser advertises. It is what E4's shared-device signal
 * is built on: a header-derived "fingerprint" would be a COHORT identifier
 * (every Chrome-on-Windows browser is the same), which would flag ordinary
 * unrelated users as sharing a device.
 *
 * The stored value is an HMAC of this id (see the access-log service), so
 * the raw id never reaches the evidence table.
 */
function ensureDeviceCookie(request: NextRequest, response: NextResponse): void {
  if (deviceIdFromRequest(request)) return;
  response.cookies.set({
    name: DEVICE_ID_COOKIE,
    value: newDeviceId(),
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl;

  if (isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  // ── Redirects (Phase A declutter) ──
  const target = REDIRECTS[pathname];
  if (target) {
    logProxyAccess(request, event);
    const redirect = NextResponse.redirect(new URL(target, request.url), 302);
    ensureDeviceCookie(request, redirect);
    return redirect;
  }

  const sessionCookie = request.cookies.get("__Secure-better-auth.session_token")?.value
    ?? request.cookies.get("better-auth.session_token")?.value
    ?? request.cookies.get("__session")?.value;

  const response = NextResponse.next();

  response.headers.set("x-robots-tag", "noindex, nofollow");
  response.headers.set("x-content-type-options", "nosniff");

  ensureDeviceCookie(request, response);

  if (sessionCookie) {
    response.headers.set("x-authenticated", "true");
  }

  if (
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/agent") ||
    pathname.startsWith("/agency") ||
    isSessionRequiredPath(pathname)
  ) {
    if (!sessionCookie) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      logProxyAccess(request, event);
      const redirect = NextResponse.redirect(loginUrl);
      ensureDeviceCookie(request, redirect);
      return redirect;
    }
  }

  if (isAuthPath(pathname) && sessionCookie) {
    logProxyAccess(request, event);
    const redirect = NextResponse.redirect(new URL("/dashboard", request.url));
    ensureDeviceCookie(request, redirect);
    return redirect;
  }

  logProxyAccess(request, event);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|api/auth|api/v1/health|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
