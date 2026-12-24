"use client";

import {
  ChatCircleDots,
  Code,
  DotsThreeOutline,
  Fire,
  Gauge,
  GearSix,
  ListChecks,
  SidebarSimple,
  SignOut,
  Target,
  UploadSimple,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useId, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const WORKSPACE_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: Gauge },
  { href: "/workout", label: "Workout", icon: Fire },
  { href: "/problems", label: "Catalogue", icon: ListChecks },
  { href: "/mentor", label: "Mentor", icon: ChatCircleDots },
];

const REVIEW_ITEMS = [
  { href: "/readiness", label: "Readiness", icon: Target },
  { href: "/submissions", label: "Submissions", icon: UploadSimple },
  { href: "/mistakes", label: "Mistakes", icon: WarningOctagon },
];

const MOBILE_BOTTOM_ITEMS = [
  { href: "/dashboard", label: "Home", icon: Gauge },
  { href: "/workout", label: "Workout", icon: Fire },
  { href: "/problems", label: "Problems", icon: ListChecks },
  { href: "/mentor", label: "Mentor", icon: ChatCircleDots },
];

const RAIL_STORAGE_KEY = "trackwise:rail-collapsed";

export function AppShell({
  userEmail: _userEmail,
  children,
}: {
  userEmail?: string | null;
  children: ReactNode;
}) {
  void _userEmail;
  const pathname = usePathname();
  const router = useRouter();
  const sheetId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const isMentorRoute = pathname === "/mentor" || pathname.startsWith("/mentor/");

  useEffect(() => {
    try {
      const saved = window.localStorage?.getItem(RAIL_STORAGE_KEY);
      if (saved === "true") {
        setCollapsed(true);
      }
    } catch {
      // Ignore storage access failures in restricted environments.
    }
  }, []);

  function toggleRail() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(RAIL_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  function isActive(href: string) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const settingsActive = isActive("/settings");
  const isSecondaryActive =
    REVIEW_ITEMS.some((item) => isActive(item.href)) || settingsActive;

  return (
    <div className="min-h-[100dvh] bg-[var(--canvas)] text-[var(--ink)] lg:flex">
      {/* Single primary left sidebar (desktop) */}
      <aside
        aria-label="Workspace sidebar"
        className={`hidden shrink-0 flex-col justify-between bg-[var(--sidebar)] pb-3 pt-4 transition-[width] duration-200 ease-out lg:sticky lg:top-0 lg:flex lg:h-[100dvh] ${
          collapsed ? "w-[72px] px-2" : "w-[264px] px-3"
        }`}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Brand row + collapse toggle */}
          <div
            className={`flex items-center pb-7 pt-1 ${
              collapsed ? "flex-col gap-3 px-0" : "justify-between px-2"
            }`}
          >
            <Link
              href="/dashboard"
              aria-label="Trackwise"
              className="flex items-center gap-2.5 text-[18px] font-[540] tracking-tight text-[var(--ink)] transition hover:opacity-80"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--brand-soft),var(--glow))] text-[var(--link)] shadow-[0_2px_8px_rgba(11,87,208,0.12)]">
                <Code size={17} weight="bold" aria-hidden="true" />
              </span>
              {!collapsed ? <span>Trackwise</span> : null}
            </Link>

            <button
              type="button"
              onClick={toggleRail}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-quiet)] transition hover:bg-[var(--surface-chip)] hover:text-[var(--ink)]"
            >
              <SidebarSimple size={19} aria-hidden="true" />
            </button>
          </div>

          {/* Primary grouped navigation */}
          <nav aria-label="Primary" className="min-h-0 flex-1 space-y-6 overflow-y-auto">
            <div className="space-y-1">
              {!collapsed ? (
                <p className="px-3 pb-1 text-[12px] font-medium text-[var(--ink-quiet)]">
                  Workspace
                </p>
              ) : null}
              <ul className="space-y-0.5">
                {WORKSPACE_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        title={collapsed ? item.label : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        className={`flex min-h-[38px] w-full items-center rounded-full transition ${
                          collapsed ? "justify-center px-0" : "gap-3 px-3"
                        } ${
                          active
                            ? "bg-[var(--surface-chip)] font-[540] text-[var(--ink-black)]"
                            : "text-[13.5px] font-normal text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/70 hover:text-[var(--ink)]"
                        }`}
                      >
                        <Icon
                          size={19}
                          weight={active ? "fill" : "regular"}
                          className={active ? "text-[var(--link)]" : undefined}
                          aria-hidden="true"
                        />
                        {!collapsed ? <span className="text-[13.5px]">{item.label}</span> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="space-y-1">
              {!collapsed ? (
                <p className="px-3 pb-1 text-[12px] font-medium text-[var(--ink-quiet)]">
                  Review
                </p>
              ) : null}
              <ul className="space-y-0.5">
                {REVIEW_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        title={collapsed ? item.label : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        className={`flex min-h-[38px] w-full items-center rounded-full transition ${
                          collapsed ? "justify-center px-0" : "gap-3 px-3"
                        } ${
                          active
                            ? "bg-[var(--surface-chip)] font-[540] text-[var(--ink-black)]"
                            : "text-[13.5px] font-normal text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/70 hover:text-[var(--ink)]"
                        }`}
                      >
                        <Icon
                          size={19}
                          weight={active ? "fill" : "regular"}
                          className={active ? "text-[var(--link)]" : undefined}
                          aria-hidden="true"
                        />
                        {!collapsed ? <span className="text-[13.5px]">{item.label}</span> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </nav>
        </div>

        {/* Bottom sidebar controls: Settings + Sign out */}
        <div className="shrink-0 space-y-1.5 pt-3">
          <Link
            href="/settings"
            aria-current={settingsActive ? "page" : undefined}
            title={collapsed ? "Settings" : undefined}
            aria-label={collapsed ? "Settings" : undefined}
            className={`flex min-h-[38px] w-full items-center rounded-full transition ${
              collapsed ? "justify-center px-0" : "gap-3 px-3"
            } ${
              settingsActive
                ? "bg-[var(--surface-chip)] font-[540] text-[var(--ink-black)]"
                : "text-[13.5px] font-normal text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/70 hover:text-[var(--ink)]"
            }`}
          >
            <GearSix
              size={19}
              weight={settingsActive ? "fill" : "regular"}
              className={settingsActive ? "text-[var(--link)]" : undefined}
              aria-hidden="true"
            />
            {!collapsed ? <span>Settings</span> : null}
          </Link>

          <button
            type="button"
            onClick={handleSignOut}
            title={collapsed ? "Sign out" : undefined}
            aria-label={collapsed ? "Sign out" : undefined}
            className={`tw-pill-chip flex min-h-[38px] w-full items-center justify-center gap-2 text-[13.5px] ${
              collapsed ? "px-0" : "px-3"
            }`}
          >
            <SignOut size={16} aria-hidden="true" />
            {!collapsed ? <span>Sign out</span> : null}
          </button>
        </div>
      </aside>

      {/* Main fluid canvas — NO extra desktop top navbar */}
      <div
        className={`flex min-w-0 flex-1 flex-col ${
          isMentorRoute ? "pb-[72px] lg:pb-0" : "pb-24 lg:pb-6"
        }`}
      >
        {children}
      </div>

      {/* Mobile "More" slide-up sheet */}
      {moreOpen ? (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/30 backdrop-blur-[2px] lg:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            className="flex-1 cursor-default"
            onClick={() => setMoreOpen(false)}
          />
          <nav
            id={sheetId}
            aria-label="More navigation"
            className="rounded-t-[var(--radius-lg)] bg-[var(--surface)] px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-nav)]"
          >
            <div
              className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]"
              aria-hidden="true"
            />
            <div className="mb-3 flex items-center justify-between px-2">
              <span className="tw-card-title text-[var(--ink)]">More</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink)]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <ul className="space-y-1">
              {[...REVIEW_ITEMS, { href: "/settings", label: "Settings", icon: GearSix }].map(
                (item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        onClick={() => setMoreOpen(false)}
                        className={`flex min-h-[44px] items-center gap-3 rounded-full px-4 text-[14px] transition ${
                          active
                            ? "bg-[var(--surface-chip)] font-[540] text-[var(--ink-black)]"
                            : "font-normal text-[var(--ink)] hover:bg-[var(--surface-chip)]/70"
                        }`}
                      >
                        <Icon
                          size={20}
                          weight={active ? "fill" : "regular"}
                          className={active ? "text-[var(--link)]" : "text-[var(--ink-muted)]"}
                          aria-hidden="true"
                        />
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                },
              )}
            </ul>
            <div className="mt-4">
              <button
                type="button"
                onClick={handleSignOut}
                className="tw-pill-chip flex h-11 w-full items-center justify-center gap-2 px-4"
              >
                <SignOut size={16} aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </nav>
        </div>
      ) : null}

      {/* Mobile fixed bottom navigation bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 bg-[var(--surface)]/95 px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-1.5 shadow-[var(--shadow-nav)] backdrop-blur-md lg:hidden"
      >
        <ul className="mx-auto grid max-w-md grid-cols-5 gap-1">
          {MOBILE_BOTTOM_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={`flex min-h-[50px] flex-col items-center justify-center gap-1 rounded-full px-1 py-1 text-[11px] leading-tight transition ${
                    active
                      ? "bg-[var(--brand-soft)] font-[540] text-[var(--ink-black)]"
                      : "font-normal text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/60 hover:text-[var(--ink)]"
                  }`}
                >
                  <Icon
                    size={20}
                    weight={active ? "fill" : "regular"}
                    className={active ? "text-[var(--link)]" : undefined}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls={sheetId}
              aria-label={moreOpen ? "Close navigation menu" : "Open navigation menu"}
              onClick={() => setMoreOpen((prev) => !prev)}
              className={`flex min-h-[50px] w-full flex-col items-center justify-center gap-1 rounded-full px-1 py-1 text-[11px] leading-tight transition ${
                moreOpen || isSecondaryActive
                  ? "bg-[var(--brand-soft)] font-[540] text-[var(--ink-black)]"
                  : "font-normal text-[var(--ink-muted)] hover:bg-[var(--surface-chip)]/60 hover:text-[var(--ink)]"
              }`}
            >
              <DotsThreeOutline
                size={20}
                weight={moreOpen || isSecondaryActive ? "fill" : "regular"}
                className={moreOpen || isSecondaryActive ? "text-[var(--link)]" : undefined}
                aria-hidden="true"
              />
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
