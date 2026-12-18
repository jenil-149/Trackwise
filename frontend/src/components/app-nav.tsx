"use client";

import {
  ChartBar,
  ChatCircleDots,
  Code,
  Fire,
  Gauge,
  GearSix,
  List,
  ListChecks,
  SignOut,
  Target,
  UploadSimple,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useId, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: Gauge },
  { href: "/workout", label: "Workout", icon: Fire },
  { href: "/analytics", label: "Analytics", icon: ChartBar },
  { href: "/readiness", label: "Readiness", icon: Target },
  { href: "/mentor", label: "RAG Chat", icon: ChatCircleDots },
  { href: "/problems", label: "Catalogue", icon: ListChecks },
  { href: "/submissions", label: "Submissions", icon: UploadSimple },
  { href: "/mistakes", label: "Mistakes", icon: WarningOctagon },
  { href: "/settings", label: "Settings", icon: GearSix },
];

export function AppNav({ userEmail }: { userEmail?: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const mobileMenuId = useId();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="border-b border-[var(--border)] bg-[var(--surface)]">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-4 lg:gap-6">
          <Link
            href="/dashboard"
            className="flex shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-[var(--text)]"
          >
            <Code size={18} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-[var(--surface-muted)] text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {userEmail ? (
            <span className="hidden max-w-[180px] truncate font-mono text-xs text-[var(--text-muted)] xl:inline">
              {userEmail}
            </span>
          ) : null}
          <button
            type="button"
            onClick={handleSignOut}
            className="hidden min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)] active:scale-[0.98] sm:inline-flex"
          >
            <SignOut size={15} aria-hidden="true" />
            <span>Sign out</span>
          </button>

          <button
            type="button"
            aria-expanded={mobileOpen}
            aria-controls={mobileMenuId}
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)] lg:hidden"
          >
            {mobileOpen ? (
              <X size={16} aria-hidden="true" />
            ) : (
              <List size={16} aria-hidden="true" />
            )}
            <span>Menu</span>
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <nav
          id={mobileMenuId}
          aria-label="Mobile navigation"
          className="border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 lg:hidden"
        >
          <ul className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={`flex min-h-[40px] items-center gap-2 rounded-md px-3 py-2 text-sm font-medium ${
                      active
                        ? "bg-[var(--surface-muted)] text-[var(--text)]"
                        : "text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            {userEmail ? (
              <span className="truncate font-mono text-xs text-[var(--text-muted)]">{userEmail}</span>
            ) : null}
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              <SignOut size={15} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </nav>
      ) : null}
    </header>
  );
}
