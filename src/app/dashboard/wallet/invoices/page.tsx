import { redirect } from "next/navigation";

export default function InvoicesPage() {
  redirect("/dashboard/admin/payments?tab=invoices");
}
