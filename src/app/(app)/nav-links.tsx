"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  const active = (href: string) =>
    href === "/customers" ? path === "/customers" || /^\/customers\/\d/.test(path) : path.startsWith(href);
  return (
    <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-3">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm transition ${
            active(i.href) ? "bg-white/10 text-champagne" : "text-ivory/80 hover:bg-white/5"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
