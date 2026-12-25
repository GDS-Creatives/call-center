import { redirect } from "next/navigation";

export default function TopPerformersPage() {
  redirect("/dashboard/reports?tab=agents");
}
