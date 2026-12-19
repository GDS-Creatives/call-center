import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/server/api-utils";
import { hasPermission, type Role } from "@/server/services/permission-data";
import Agent360Dashboard from "./agent-360-dashboard";
import AgentProfilePanel from "./agent-profile-panel";

/**
 * `/dashboard/agents/[id]` — Phase E4 Agent 360.
 *
 * The guard is on the SERVER, before the shell renders:
 *  - no session → login;
 *  - `agents:manage` (platform admin only — `hasPermission`, no head
 *    elevation) → the six-tab Agent 360 shell;
 *  - every other authenticated role → the legacy PROFILE-ONLY fallback
 *    (same URL, same save contract) which never receives Calls, Payments,
 *    Access Logs, Webhooks, Compliance or risk data.
 */
export default async function AgentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const requestHeaders = await headers();
  const auth = await resolveAuth(requestHeaders);

  if (!auth) {
    redirect(`/login?redirect=${encodeURIComponent(`/dashboard/agents/${id}`)}`);
  }

  if (!hasPermission(auth.user.role as Role, "agents", "manage")) {
    return <AgentProfilePanel />;
  }

  return (
    <Suspense
      fallback={
        <div className="dashboard-page">
          <div className="skeleton skeleton-text u-height-18px u-width-200px" />
        </div>
      }
    >
      <Agent360Dashboard agentId={id} />
    </Suspense>
  );
}
