import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/server/api-utils";
import { hasPermission, type Role } from "@/server/services/permission-data";
import ComplianceDashboard from "./compliance-dashboard";

/**
 * G1 — the Compliance queue (the nav slot that used to be a dead link).
 *
 * Platform-admin only, checked on the SERVER before the client shell
 * renders — the same guard pattern as the log centre. Agency heads are
 * agents and get no elevation here.
 */
export default async function AdminCompliancePage() {
  const requestHeaders = await headers();
  const auth = await resolveAuth(requestHeaders);

  if (!auth) {
    redirect("/login?redirect=%2Fdashboard%2Fadmin%2Fcompliance");
  }

  if (!hasPermission(auth.user.role as Role, "agents", "manage")) {
    redirect("/dashboard");
  }

  return (
    <Suspense
      fallback={
        <div className="dashboard-page">
          <div className="skeleton skeleton-text u-height-18px u-width-200px" />
        </div>
      }
    >
      <ComplianceDashboard />
    </Suspense>
  );
}
