import { requireMember } from "@/lib/member-session";
import { MemberTabs } from "./tabs";

export default async function MemberAppLayout({ children }: { children: React.ReactNode }) {
  await requireMember();
  return (
    <>
      <div className="pb-24">{children}</div>
      <MemberTabs />
    </>
  );
}
