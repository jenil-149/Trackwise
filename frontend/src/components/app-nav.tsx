"use client";

import {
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
  { href: "/readiness", label: "Readiness", icon: Target },
  { href: "/mentor", label: "Trackwise Mentor", icon: ChatCircleDots },
  { href: "/problems", label: "Catalogue", icon: ListChecks },
  { href: "/submissions", label: "Submissions", icon: UploadSimple },
  { href: "/mistakes", label: "Mistakes", icon: WarningOctagon },
  { href: "/settings", label: "Settings", icon: GearSix },
];

export function AppNav({ userEmail: _userEmail }: { userEmail?: string | null }) {
  void _userEmail;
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
    <header className="bg-[var(--surface)]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-4 lg:gap-6">
          <Link
            href="/dashboard"
            className="flex shrink-0 items-center gap-2 text-[17px] font-[500] tracking-tight text-[var(--ink)]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
              <Code size={15} weight="bold" aria-hidden="true" />
            </span>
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
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition ${
                    active
                      ? "bg-[var(--surface-chip)] font-[540] text-[var(--ink-black)]"
                      : "font-normal text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/70 hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon
                    size={16}
                    weight={active ? "fill" : "regular"}
                    className={active ? "text-[var(--link)]" : undefined}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleSignOut}
            className="tw-pill-chip hidden min-h-[36px] items-center gap-1.5 px-3.5 py-1.5 text-[13px] sm:inline-flex"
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
            className="tw-pill-chip inline-flex min-h-[36px] items-center gap-1.5 px-3.5 py-1.5 text-[13px] lg:hidden"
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
          className="bg-[var(--surface)] px-4 py-3 shadow-[var(--shadow-card)] lg:hidden"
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
                    className={`flex min-h-[40px] items-center gap-2.5 rounded-full px-3.5 py-2 text-[14px] ${
                      active
                        ? "bg-[var(--surface-chip)] font-[540] text-[var(--ink-black)]"
                        : "text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/70 hover:text-[var(--ink)]"
                    }`}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleSignOut}
              className="tw-pill-chip inline-flex min-h-[38px] items-center gap-1.5 px-4 py-1.5 text-[13px]"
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
