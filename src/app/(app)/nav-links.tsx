"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks({
  items,
  onNavigate,
}: {
  items: { href: string; label: string }[];
  onNavigate?: () => void;
}) {
  const path = usePathname();
  const active = (href: string) =>
    href === "/customers" ? path === "/customers" || /^\/customers\/\d/.test(path) : path.startsWith(href);
  return (
    <nav className="flex flex-col gap-1 px-3 pb-4">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          onClick={onNavigate}
          className={`flex min-h-[44px] touch-manipulation items-center rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
            active(i.href)
              ? "bg-white/15 text-champagne shadow-xs"
              : "text-ivory/85 hover:bg-white/10 hover:text-ivory"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
