import { redirect } from "next/navigation";

export default function AdminNewAgentPage() {
  redirect("/dashboard/agents/new");
}
