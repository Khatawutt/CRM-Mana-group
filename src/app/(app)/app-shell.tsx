"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { NavLinks } from "./nav-links";

type SidebarMode = "normal" | "expanded" | "hidden";

const STORAGE_KEY = "mana-crm-sidebar-mode";
const SIDEBAR_EVENT = "mana-crm-sidebar-change";

function readSidebarMode(): SidebarMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "normal" || saved === "expanded" || saved === "hidden") return saved;
  } catch {
    // Ignore storage errors (e.g., private browsing).
  }
  return "normal";
}

function subscribeSidebarMode(callback: () => void): () => void {
  const handler = () => callback();
  window.addEventListener("storage", handler);
  window.addEventListener(SIDEBAR_EVENT, handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener(SIDEBAR_EVENT, handler);
  };
}

export function AppShell({
  nav,
  userName,
  roleLabel,
  branchName,
  isProductionMode,
  logoutAction,
  children,
}: {
  nav: { href: string; label: string }[];
  userName: string;
  roleLabel: string;
  branchName: string;
  isProductionMode: boolean;
  logoutAction: () => Promise<void>;
  children: React.ReactNode;
}) {
  const sidebarMode = useSyncExternalStore(subscribeSidebarMode, readSidebarMode, () => "normal");
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const updateMode = (next: SidebarMode) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
      window.dispatchEvent(new Event(SIDEBAR_EVENT));
    } catch {
      // Ignore storage errors.
    }
  };

  const toggleExpand = () => {
    updateMode(sidebarMode === "expanded" ? "normal" : "expanded");
  };

  const toggleHide = () => {
    updateMode(sidebarMode === "hidden" ? "normal" : "hidden");
  };

  const desktopSidebarWidth =
    sidebarMode === "hidden" ? "lg:w-0 lg:overflow-hidden lg:border-0" : sidebarMode === "expanded" ? "lg:w-80" : "lg:w-60";
  const desktopContentMargin =
    sidebarMode === "hidden" ? "lg:ml-0" : sidebarMode === "expanded" ? "lg:ml-80" : "lg:ml-60";

  return (
    <div className="min-h-screen lg:flex">
      {/* Mobile / Tablet backdrop */}
      {mobileOpen && (
        <button
          type="button"
          aria-label="ปิดแถบเมนู"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] print:hidden lg:hidden"
        />
      )}

      {/* Left Sidebar (Desktop collapsible/expandable + Mobile/Tablet slide-out drawer) */}
      <aside
        aria-label="เมนูหลัก"
        className={`fixed inset-y-0 left-0 z-50 flex flex-col bg-gradient-to-b from-emerald via-[#15392f] to-[#1c4639] text-ivory transition-all duration-200 ease-out pt-safe pb-safe print:hidden ${
          mobileOpen ? "translate-x-0 w-72 sm:w-80 shadow-2xl" : "-translate-x-full w-72 lg:translate-x-0"
        } ${desktopSidebarWidth}`}
      >
        <div className="flex items-start justify-between gap-2 px-5 py-5">
          <div className="min-w-0">
            <p className="font-display text-2xl leading-none tracking-[0.3em]">MANA</p>
            <p className="mt-1 text-[9px] tracking-[0.28em] text-champagne">CUSTOMER RELATIONSHIP</p>
            {!isProductionMode && <span className="chip mt-3 bg-champagne text-emerald">DEV · DEMO DATA</span>}
          </div>

          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="ซ่อนแถบเมนู"
            className="flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-xl bg-white/10 text-ivory hover:bg-white/20 lg:hidden"
          >
            ✕
          </button>

          <div className="hidden shrink-0 items-center gap-1 lg:flex">
            <button
              type="button"
              onClick={toggleExpand}
              title={sidebarMode === "expanded" ? "ย่อความกว้างแถบด้านซ้าย" : "ขยายแถบด้านซ้าย"}
              aria-label={sidebarMode === "expanded" ? "ย่อความกว้างแถบด้านซ้าย" : "ขยายแถบด้านซ้าย"}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-xs text-ivory/90 hover:bg-white/20"
            >
              {sidebarMode === "expanded" ? "⇤" : "⇥"}
            </button>
            <button
              type="button"
              onClick={toggleHide}
              title="ซ่อนแถบด้านซ้าย"
              aria-label="ซ่อนแถบด้านซ้าย"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-xs text-ivory/90 hover:bg-white/20"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          <NavLinks items={nav} onNavigate={() => setMobileOpen(false)} />
        </div>

        <div className="border-t border-white/10 px-5 py-4 text-xs">
          <p className="truncate font-medium">{userName}</p>
          <p className="truncate text-champagne">
            {roleLabel} · {branchName}
          </p>
          <form action={logoutAction} className="mt-3">
            <button className="min-h-[36px] touch-manipulation text-ivory/80 underline-offset-2 hover:text-ivory hover:underline">
              ออกจากระบบ
            </button>
          </form>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className={`flex min-h-screen min-w-0 flex-1 flex-col transition-all duration-200 ease-out print:ml-0 ${desktopContentMargin}`}>
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line bg-white/90 px-3 py-2 backdrop-blur-md pt-safe print:hidden sm:px-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="เปิดแถบเมนู"
              className="inline-flex min-h-[40px] touch-manipulation items-center gap-2 rounded-xl border border-line bg-white px-3 text-sm font-medium text-emerald hover:bg-ivory lg:hidden"
            >
              <span aria-hidden="true">☰</span>
              <span>เมนู</span>
            </button>

            <div className="hidden items-center gap-2 lg:flex">
              <button
                type="button"
                onClick={toggleHide}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-white px-3 text-xs font-medium text-emerald hover:border-champagne-700 hover:bg-ivory"
              >
                <span>{sidebarMode === "hidden" ? "☰ แสดงแถบเมนู" : "◧ ซ่อนแถบด้านซ้าย"}</span>
              </button>
              {sidebarMode !== "hidden" && (
                <button
                  type="button"
                  onClick={toggleExpand}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-white px-3 text-xs font-medium text-charcoal hover:border-champagne-700 hover:bg-ivory"
                >
                  <span>{sidebarMode === "expanded" ? "⇤ ลดขนาดแถบ" : "⇥ ขยายแถบด้านซ้าย"}</span>
                </button>
              )}
            </div>

            <span className="truncate font-display text-lg tracking-[0.2em] text-emerald lg:hidden">MANA</span>
          </div>

          <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
            <span className="hidden truncate sm:inline">
              {userName} · {roleLabel} · {branchName}
            </span>
            <span className="truncate sm:hidden">{branchName}</span>
            <form action={logoutAction} className="lg:hidden">
              <button className="min-h-[36px] touch-manipulation rounded-lg px-2 text-xs font-medium text-charcoal underline underline-offset-2">
                ออก
              </button>
            </form>
          </div>
        </header>

        <main
          className={`mx-auto w-full min-w-0 flex-1 px-3 py-4 print:max-w-none print:p-0 sm:px-5 sm:py-6 lg:px-8 lg:py-8 ${
            sidebarMode === "hidden" ? "max-w-[1600px]" : "max-w-7xl"
          }`}
        >
          {children}
        </main>

        <footer className="px-4 pb-6 text-center text-[11px] text-muted pb-safe print:hidden lg:px-8">
          {isProductionMode
            ? "MANA Group · Customer Intelligence & Privilege"
            : "Development build · ข้อมูลทั้งหมดเป็นข้อมูลจำลอง · ไม่เชื่อมระบบจริงและไม่ส่งข้อความถึงลูกค้า"}
        </footer>
      </div>
    </div>
  );
}
