import { redirect } from "next/navigation";

export default function InvoiceDetailPage() {
  redirect("/dashboard/admin/payments?tab=invoices");
}
