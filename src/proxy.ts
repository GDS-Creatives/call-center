import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// ── Redirect map: old URL → new URL ────────────────────────────────────
// Phase A declutter: every removed nav item redirects to its new location.
// Nothing breaks — bookmarks and emails keep working.
const REDIRECTS: Record<string, string> = {
  // Agent removals
  "/dashboard/book-call": "/dashboard/onboarding",
  "/dashboard/campaign-updates": "/dashboard/calls",
  "/dashboard/notifications": "/dashboard/support",
  "/dashboard/feature-requests": "/dashboard/support",
  "/dashboard/agents/subscription": "/dashboard/wallet/agent",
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

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  // ── Access logging (fire-and-forget, never blocks) ──
  // Skip the access-log endpoint itself to avoid recursion, and skip static assets.
  if (!pathname.startsWith("/api/v1/access-log")) {
    void (async () => {
      try {
        const ip =
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          request.headers.get("x-real-ip") ??
          "unknown";
        const ua = request.headers.get("user-agent") ?? "unknown";
        await fetch(new URL("/api/v1/access-log", request.url), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: pathname, ip, userAgent: ua }),
        }).catch(() => {});
      } catch {
        // Never throw
      }
    })();
  }

  // ── Redirects (Phase A declutter) ──
  const target = REDIRECTS[pathname];
  if (target) {
    return NextResponse.redirect(new URL(target, request.url), 302);
  }

  const sessionCookie = request.cookies.get("__Secure-better-auth.session_token")?.value
    ?? request.cookies.get("better-auth.session_token")?.value
    ?? request.cookies.get("__session")?.value;

  const response = NextResponse.next();

  response.headers.set("x-robots-tag", "noindex, nofollow");
  response.headers.set("x-content-type-options", "nosniff");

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
      return NextResponse.redirect(loginUrl);
    }
  }

  if (isAuthPath(pathname) && sessionCookie) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|api/auth|api/v1/health|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
