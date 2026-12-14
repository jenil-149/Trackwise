"use client";

import {
  Code,
  GearSix,
  ListChecks,
  SignOut,
  UploadSimple,
  WarningOctagon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const NAV_ITEMS = [
  { href: "/problems", label: "Catalogue", icon: ListChecks },
  { href: "/submissions", label: "Submissions & Import", icon: UploadSimple },
  { href: "/mistakes", label: "Mistakes", icon: WarningOctagon },
  { href: "/settings", label: "Settings", icon: GearSix },
];

export function AppNav({ userEmail }: { userEmail?: string | null }) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="border-b border-[var(--border)] bg-[var(--surface)]">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/problems"
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-[var(--text)]"
          >
            <Code size={18} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-1 sm:gap-2">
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
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {userEmail ? (
            <span className="hidden font-mono text-xs text-[var(--text-muted)] md:inline">
              {userEmail}
            </span>
          ) : null}
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)] active:scale-[0.98]"
          >
            <SignOut size={15} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
