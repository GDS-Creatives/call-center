import { apiHandler, created, fail } from "@/server/api-utils";
import { validate, createShowcaseAgentSchema } from "@/server/validate";
import { firstNameOnly } from "@/domain/closed-sale";
import { createShowcaseAgent } from "@/server/services/closed-sales";

/** F7-d — admin creates a marketing showcase agent (structured name only). */
export const POST = apiHandler(async (req, { user, membership }) => {
  if (user?.role !== "admin") return fail("Forbidden", 403);
  const body = validate(createShowcaseAgentSchema, await req.json());
  if (!firstNameOnly(body.first_name)) return fail("First name must contain letters", 400);
  const row = await createShowcaseAgent({
    firstName: body.first_name,
    lastName: body.last_name ?? null,
    createdBy: membership?.id ?? null,
  });
  if (!row) return fail("Could not create showcase agent", 500);
  return created(row, "Showcase agent created");
}, { auth: true });
