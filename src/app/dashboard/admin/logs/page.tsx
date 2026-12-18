import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/server/api-utils";
import { hasPermission, type Role } from "@/server/services/permission-data";
import { ADMIN_LOG_TYPE_OPTIONS } from "@/server/services/admin-logs";
import LogsDashboard from "./logs-dashboard";

/**
 * The log centre is platform-admin only. This check is deliberately on the
 * SERVER, before the client shell renders: hiding a navigation item or
 * relying on the API guard alone would still let an agency head load the
 * page shell.
 */
export default async function AdminLogsPage() {
  const requestHeaders = await headers();
  const auth = await resolveAuth(requestHeaders);

  if (!auth) {
    redirect("/login?redirect=%2Fdashboard%2Fadmin%2Flogs");
  }

  if (!hasPermission(auth.user.role as Role, "logs", "manage")) {
    redirect("/dashboard");
  }

  return (
    <Suspense fallback={<div className="dashboard-page"><div className="skeleton skeleton-text u-height-18px u-width-200px" /></div>}>
      <LogsDashboard typeOptions={ADMIN_LOG_TYPE_OPTIONS} />
    </Suspense>
  );
}
