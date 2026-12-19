import { z } from "zod";
import { apiHandler, ok, fail } from "@/server/api-utils";
import { validate } from "@/server/validate";
import {
  getIdentityVerificationAdminView,
  saveIdentityVerificationSettings,
} from "@/server/services/identity-verification-settings";

/**
 * G1 — the Compliance block on Admin › System Settings.
 *
 * Platform admin only. The API key and webhook secret are encrypted at rest
 * before they reach `app.system_settings` and are NEVER returned to the
 * browser — the GET returns a masked tail and a configured flag only. Saving
 * a blank secret field keeps the stored secret unchanged.
 */
const saveSchema = z.object({
  enabled: z.boolean().optional(),
  require_before_go_live: z.boolean().optional(),
  workflow_id: z
    .string()
    .max(128)
    .regex(/^[A-Za-z0-9_-]*$/, "Workflow ID may contain letters, digits, '-' and '_' only")
    .nullable()
    .optional(),
  api_key: z.string().max(512).nullable().optional(),
  webhook_secret: z.string().max(512).nullable().optional(),
});

function requirePlatform(role?: string): boolean {
  return role === "admin";
}

export const GET = apiHandler(async (_req, { user }) => {
  if (!requirePlatform(user?.role)) return fail("Platform admin required", 403);
  return ok(await getIdentityVerificationAdminView());
}, { resource: "settings", action: "view" });

export const PUT = apiHandler(async (req, { user }) => {
  if (!requirePlatform(user?.role)) return fail("Platform admin required", 403);
  const body = validate(saveSchema, await req.json());
  const view = await saveIdentityVerificationSettings(body);
  return ok(view, "Identity verification settings saved");
}, { resource: "settings", action: "manage" });
