import { redirect } from "next/navigation";

export default function AdminCalendarRedirect() {
  redirect("/dashboard/admin");
}
