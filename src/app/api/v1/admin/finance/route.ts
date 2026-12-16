import { apiHandler, paginated } from "@/server/api-utils";
import { listFinance, parseFinanceFilters } from "@/server/services/admin-finance";

/**
 * GET /api/v1/admin/finance — Phase D5 admin money views.
 *
 * This endpoint deliberately requires `wallet:manage`, not `wallet:view`.
 * Agents may view their own wallet, but these views span the platform-wide
 * ledger, invoices, fees, and payments; `view` would leak platform money.
 */
export const GET = apiHandler(async (req) => {
  const url = new URL(req.url);
  const { filters } = parseFinanceFilters(url.searchParams);
  const result = await listFinance(filters);

  return paginated(result.rows, result.pagination);
}, { resource: "wallet", action: "manage" });
