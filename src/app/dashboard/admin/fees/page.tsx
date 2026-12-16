import { redirect } from "next/navigation";

/** Agent Fees now lives in the Payments tab host so every money view has the
 *  same filters and export behaviour. */
export default function AdminFeesPage() {
  redirect("/dashboard/admin/payments?tab=fees");
}
