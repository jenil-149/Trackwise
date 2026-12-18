"use client";

import {
  ChartBar,
  ChatCircleDots,
  Code,
  Fire,
  Gauge,
  List,
  ListChecks,
  SignOut,
  Target,
  UploadSimple,
  UserCircle,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useId, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const NAV_GROUPS = [
  {
    group: "Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: Gauge },
      { href: "/workout", label: "Workout", icon: Fire },
      { href: "/problems", label: "Catalogue", icon: ListChecks },
      { href: "/readiness", label: "Readiness", icon: Target },
      { href: "/mentor", label: "RAG Chat", icon: ChatCircleDots },
    ],
  },
  {
    group: "Review",
    items: [
      { href: "/submissions", label: "Submissions", icon: UploadSimple },
      { href: "/mistakes", label: "Mistakes", icon: WarningOctagon },
      { href: "/analytics", label: "Analytics", icon: ChartBar },
    ],
  },
];

export function AppShell({
  userEmail,
  children,
}: {
  userEmail?: string | null;
  children: ReactNode;
}) {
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

  function renderLinks(onNavigate?: () => void) {
    return (
      <div className="space-y-5">
        {NAV_GROUPS.map((section) => (
          <div key={section.group} className="space-y-1.5">
            <p className="px-2.5 text-[length:var(--text-xs)] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {section.group}
            </p>
            <ul className="space-y-1">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={onNavigate}
                      className={`flex min-h-[var(--control-sm)] items-center gap-3 rounded-[var(--radius-sm)] px-2.5 py-2 text-[length:var(--text-sm)] transition ${
                        active
                          ? "bg-[var(--surface)] font-semibold text-[var(--text)] ring-1 ring-[var(--border-strong)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      <Icon
                        size={20}
                        weight={active ? "fill" : "regular"}
                        className={active ? "text-[var(--accent)]" : undefined}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    );
  }

  const settingsActive = pathname === "/settings" || pathname.startsWith("/settings/");

  function renderAccountFooter(onNavigate?: () => void) {
    return (
      <div className="shrink-0 space-y-1.5 border-t border-[var(--border)] pt-3">
        <p className="px-2 text-[length:var(--text-xs)] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Account
        </p>
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/settings"
            aria-current={settingsActive ? "page" : undefined}
            aria-label="User profile and settings"
            title={userEmail ?? "User profile & settings"}
            onClick={onNavigate}
            className={`flex min-h-[var(--control-sm)] min-w-0 flex-1 items-center gap-2.5 rounded-[var(--radius-sm)] px-2 py-1.5 text-[length:var(--text-sm)] transition ${
              settingsActive
                ? "bg-[var(--surface)] font-semibold text-[var(--text)] ring-1 ring-[var(--border-strong)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
            }`}
          >
            <UserCircle
              size={22}
              weight={settingsActive ? "fill" : "regular"}
              className={settingsActive ? "shrink-0 text-[var(--accent)]" : "shrink-0"}
              aria-hidden="true"
            />
            <span className="truncate">{userEmail ?? "Settings"}</span>
          </Link>

          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="inline-flex min-h-[var(--control-sm)] shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[length:var(--text-sm)] text-[var(--text-secondary)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
          >
            <SignOut size={18} aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Logout</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] text-[var(--text)] lg:flex">
      {/* Desktop sticky left side panel: navigation + single User icon + Logout */}
      <aside className="hidden w-[var(--sidebar-w)] shrink-0 flex-col justify-between border-r border-[var(--border)] bg-[var(--sidebar)] px-[var(--space-3)] py-[var(--space-4)] lg:sticky lg:top-0 lg:flex lg:h-[100dvh]">
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto">
          <Link
            href="/dashboard"
            className="flex shrink-0 items-center gap-2.5 px-2.5 text-[length:var(--text-base)] font-semibold tracking-tight text-[var(--text)]"
          >
            <Code size={22} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
          </Link>

          <nav aria-label="Primary" className="min-h-0 flex-1 overflow-y-auto pr-1">
            {renderLinks()}
          </nav>
        </div>

        {renderAccountFooter()}
      </aside>

      {/* Mobile & tablet side-panel drawer trigger + slide-over navigation */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--sidebar)] px-4 py-3 lg:hidden">
          <button
            type="button"
            aria-expanded={mobileOpen}
            aria-controls={mobileMenuId}
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex min-h-[var(--control-sm)] items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[length:var(--text-sm)] font-medium text-[var(--text)]"
          >
            {mobileOpen ? <X size={18} aria-hidden="true" /> : <List size={18} aria-hidden="true" />}
            <span>Trackwise</span>
          </button>

          <div className="flex items-center gap-1.5">
            <Link
              href="/settings"
              aria-label="User profile and settings"
              className="inline-flex min-h-[var(--control-sm)] min-w-[var(--control-sm)] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              <UserCircle size={22} aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="inline-flex min-h-[var(--control-sm)] min-w-[var(--control-sm)] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--text)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <SignOut size={20} aria-hidden="true" />
            </button>
          </div>
        </div>

        {mobileOpen ? (
          <nav
            id={mobileMenuId}
            aria-label="Mobile side panel navigation"
            className="border-b border-[var(--border)] bg-[var(--sidebar)] px-4 py-4 lg:hidden"
          >
            {renderLinks(() => setMobileOpen(false))}
            <div className="mt-4">{renderAccountFooter(() => setMobileOpen(false))}</div>
          </nav>
        ) : null}

        <div className="flex-1">{children}</div>
      </div>
    </div>
  );
}
