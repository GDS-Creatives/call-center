import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/server/api-utils";
import WalletLedgerClient from "./ledger-client";

/**
 * /dashboard/wallet is the AGENCY LEDGER (admin / agency-head only).
 *
 * A plain agent used to land on this page (titled "Ledger", with agency copy)
 * while every API behind it — balance, agents — answers "Heads only" 403 and
 * the ledger lists only their own rows. A plain agent's wallet is
 * /dashboard/wallet/agent ("My Wallet"); route them there on the SERVER,
 * before first paint, exactly like /dashboard routes admins and publishers.
 *
 * `headers()` opts this route into dynamic rendering — the session cookie
 * decides the destination.
 */
export const dynamic = "force-dynamic";

export default async function WalletPage() {
  const requestHeaders = await headers();
  const ctx = await resolveAuth(requestHeaders);
  const role = ctx?.user.role;
  if (ctx && role !== "admin" && !ctx.isHead) {
    redirect(role === "publisher" ? "/dashboard/publisher" : "/dashboard/wallet/agent");
  }
  return <WalletLedgerClient />;
}
