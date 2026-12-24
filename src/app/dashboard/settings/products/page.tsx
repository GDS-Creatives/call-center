import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/server/api-utils";
import AdminProductsPage from "@/app/dashboard/admin/skills/page";

export const dynamic = "force-dynamic";

/**
 * Settings › Products is the admin product catalogue. Agents choose their own
 * products and licensed states from Settings (AgentSkillsCard), so exposing
 * the admin catalogue controls ("Disable" / "All agents") to an agent was both
 * confusing and an unnecessary write surface. Keep the page admin-only and
 * send everyone else back to Settings.
 */
export default async function ProductsSettingsPage() {
  const requestHeaders = await headers();
  const ctx = await resolveAuth(requestHeaders);
  if (!ctx || ctx.user.role !== "admin") {
    redirect("/dashboard/settings");
  }
  return <AdminProductsPage />;
}
