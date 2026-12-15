"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/member", label: "บัตรสมาชิก", icon: "M3 7h18v10H3z M3 10h18" },
  { href: "/member/privileges", label: "สิทธิพิเศษ", icon: "M12 3l2.6 5.6 6 .6-4.5 4 1.3 6L12 16.3 6.6 19.2l1.3-6-4.5-4 6-.6z" },
  { href: "/member/history", label: "ประวัติ", icon: "M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" },
  { href: "/member/profile", label: "โปรไฟล์", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" },
];

export function MemberTabs() {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-md border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="grid grid-cols-4">
        {TABS.map((t) => {
          const active = t.href === "/member" ? path === "/member" : path.startsWith(t.href);
          return (
            <li key={t.href}>
              <Link href={t.href} className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${active ? "text-emerald" : "text-muted"}`}>
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={active ? 2 : 1.5} strokeLinecap="round" strokeLinejoin="round">
                  <path d={t.icon} />
                </svg>
                <span className={active ? "font-semibold" : ""}>{t.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
