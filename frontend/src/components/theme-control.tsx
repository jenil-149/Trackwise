"use client";

import { Desktop, Moon, Sun } from "@phosphor-icons/react";
import { useSyncExternalStore } from "react";

type ThemePref = "system" | "light" | "dark";

const THEME_EVENT = "trackwise:theme-change";

function subscribeTheme(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(THEME_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(THEME_EVENT, cb);
  };
}

function readThemePref(): ThemePref {
  try {
    const stored = window.localStorage?.getItem("color-scheme");
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function subscribeSystemScheme(cb: () => void) {
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  media?.addEventListener("change", cb);
  return () => media?.removeEventListener("change", cb);
}

function readSystemScheme(): "light" | "dark" {
  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function ThemeControl() {
  const pref = useSyncExternalStore(subscribeTheme, readThemePref, () => "system");
  const systemScheme = useSyncExternalStore(subscribeSystemScheme, readSystemScheme, () => "light");

  function applyTheme(next: ThemePref) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute("content", next === "system" ? "light dark" : next);
    }
    try {
      if (next === "system") {
        window.localStorage?.removeItem("color-scheme");
      } else {
        window.localStorage?.setItem("color-scheme", next);
      }
      window.dispatchEvent(new Event(THEME_EVENT));
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
  }

  return (
    <fieldset className="space-y-3">
      <legend className="tw-card-title text-[var(--ink)]">Appearance</legend>
      <p className="text-[13px] leading-[17px] text-[var(--ink-muted)]">
        Follows your operating system by default, or pin light or dark mode.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => applyTheme("system")}
          aria-pressed={pref === "system"}
          className={`flex min-h-[40px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[14px] font-[500] transition ${
            pref === "system"
              ? "bg-[var(--primary)] text-[var(--on-primary)]"
              : "bg-[var(--surface-chip)] text-[var(--ink-black)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Desktop size={16} aria-hidden="true" />
          <span>System ({systemScheme})</span>
        </button>
        <button
          type="button"
          onClick={() => applyTheme("light")}
          aria-pressed={pref === "light"}
          className={`flex min-h-[40px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[14px] font-[500] transition ${
            pref === "light"
              ? "bg-[var(--primary)] text-[var(--on-primary)]"
              : "bg-[var(--surface-chip)] text-[var(--ink-black)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Sun size={16} aria-hidden="true" />
          <span>Light</span>
        </button>
        <button
          type="button"
          onClick={() => applyTheme("dark")}
          aria-pressed={pref === "dark"}
          className={`flex min-h-[40px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[14px] font-[500] transition ${
            pref === "dark"
              ? "bg-[var(--primary)] text-[var(--on-primary)]"
              : "bg-[var(--surface-chip)] text-[var(--ink-black)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Moon size={16} aria-hidden="true" />
          <span>Dark</span>
        </button>
      </div>
    </fieldset>
  );
}
