import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { can } from "@/lib/permissions";

export default async function Home() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  redirect(can(user.role, "dashboard.own") ? "/dashboard" : "/customers");
}
