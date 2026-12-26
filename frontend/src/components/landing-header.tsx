"use client";

import { ArrowRight, Code, List, PuzzlePiece, X } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";

const NAV_LINKS = [
  { href: "#problem", label: "Why Trackwise" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#capabilities", label: "Capabilities" },
  { href: "#privacy", label: "Privacy" },
];

export function LandingHeader() {
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-40 bg-[var(--canvas)]/88 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          prefetch={false}
          aria-label="Trackwise home"
          className="flex shrink-0 items-center gap-2 text-[16px] font-[540] whitespace-nowrap text-[var(--ink)] transition hover:opacity-85 sm:gap-2.5 sm:text-[18px]"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--brand-soft),var(--glow))] text-[var(--link)] shadow-[0_2px_8px_rgba(11,87,208,0.14)]">
            <Code size={17} weight="bold" aria-hidden="true" />
          </span>
          <span>Trackwise</span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="inline-flex h-9 items-center rounded-full px-3.5 text-[14px] font-[450] whitespace-nowrap text-[var(--ink-muted)] transition hover:bg-[var(--surface-chip)]/75 hover:text-[var(--ink)]"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Link
            href="/settings#extension-connect-heading"
            prefetch={false}
            className="tw-pill-chip hidden h-10 items-center gap-1.5 px-4 whitespace-nowrap sm:inline-flex"
          >
            <PuzzlePiece size={16} aria-hidden="true" />
            <span>Get Extension</span>
          </Link>
          <Link
            href="/dashboard"
            prefetch={false}
            className="tw-pill-primary inline-flex h-9 items-center gap-1.5 px-3.5 text-[13px] whitespace-nowrap sm:h-10 sm:px-5 sm:text-[14px]"
          >
            <span>Get started</span>
            <ArrowRight size={15} className="hidden sm:inline" aria-hidden="true" />
          </Link>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink-black)] transition hover:bg-[var(--surface-hover)] sm:h-10 sm:w-10 lg:hidden"
          >
            {menuOpen ? (
              <X size={18} aria-hidden="true" />
            ) : (
              <List size={18} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {menuOpen ? (
        <nav
          id={menuId}
          aria-label="Mobile navigation"
          className="bg-[var(--surface)] px-4 pb-5 pt-2 shadow-[var(--shadow-elevated)] lg:hidden"
        >
          <ul className="space-y-1">
            {NAV_LINKS.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-[44px] items-center rounded-full px-4 text-[15px] font-[450] text-[var(--ink)] transition hover:bg-[var(--surface-chip)]"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col gap-2 sm:hidden">
            <Link
              href="/settings#extension-connect-heading"
              prefetch={false}
              onClick={() => setMenuOpen(false)}
              className="tw-pill-chip flex h-11 w-full items-center justify-center gap-2"
            >
              <PuzzlePiece size={17} aria-hidden="true" />
              <span>Get Extension</span>
            </Link>
          </div>
        </nav>
      ) : null}
    </header>
  );
}
