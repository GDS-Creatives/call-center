import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/server/api-utils";
import { canViewReports } from "@/server/services/reports";
import ReportsHost from "./reports-host";

/**
 * Reports — Phase F1.
 *
 * The page guard runs on the SERVER before the client shell renders. Admins,
 * agency heads and ordinary agents may open the host (agents hold
 * `reports:view`; their data is scoped to their own calls by the service),
 * and publishers get their own scoped calls-and-payouts read — never a
 * management permission. Every number is still enforced server-side by
 * `resolveReportScope` / `getReport`; this guard only prevents a wrong-role
 * shell from painting.
 */
export default async function ReportsPage() {
  const requestHeaders = await headers();
  const auth = await resolveAuth(requestHeaders);

  if (!auth) {
    redirect("/login?redirect=%2Fdashboard%2Freports");
  }

  if (!canViewReports(auth)) {
    redirect("/dashboard");
  }

  return (
    <Suspense
      fallback={
        <div className="dashboard-page">
          <div className="skeleton skeleton-text u-height-80px" />
        </div>
      }
    >
      <ReportsHost viewerRole={auth.user.role} isHead={auth.isHead} />
    </Suspense>
  );
}
