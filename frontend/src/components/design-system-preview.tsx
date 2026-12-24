"use client";

import { CheckCircle, MagnifyingGlass, ShieldCheck, WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { OutcomeBadge, ProblemStatusBadge } from "@/components/status-badge";
import { ThemeControl } from "@/components/theme-control";

const TOKEN_SWATCHES = [
  { name: "--canvas", light: "#faf9f9", dark: "#131314", role: "Main canvas" },
  { name: "--sidebar", light: "#ffffff", dark: "#1a1b1e", role: "Left navigation rail" },
  { name: "--surface", light: "#ffffff", dark: "#1e1f22", role: "Cards & prompt pills" },
  { name: "--surface-chip", light: "#f2f0f0", dark: "#2c2e33", role: "Secondary chips & active rail" },
  { name: "--primary", light: "#9dd2ff", dark: "#9dd2ff", role: "Primary CTA fill (black label)" },
  { name: "--link", light: "#0b57d0", dark: "#a8c7fa", role: "Text links & active icons" },
  { name: "--glow", light: "#c2e2fd", dark: "rgba(157,210,255,0.16)", role: "Radial backdrop halo" },
  { name: "--ink", light: "#1f1f1f", dark: "#e8eaed", role: "Primary ink" },
  { name: "--ink-muted", light: "#444746", dark: "#c4c7c5", role: "Muted copy & pickers" },
  { name: "--ok", light: "#0f764a", dark: "#6dd58c", role: "Solved / Accepted" },
  { name: "--warn", light: "#9a5a00", dark: "#fdd663", role: "Attempted / Developing" },
  { name: "--danger", light: "#b3261e", dark: "#f28b82", role: "Weak / Wrong Answer" },
];

export function DesignSystemPreview() {
  const [sampleQuery, setSampleQuery] = useState("");
  const [previewState, setPreviewState] = useState<"ready" | "loading" | "empty" | "error">("ready");

  return (
    <div className="space-y-12">
      <section className="tw-card p-6 sm:p-7">
        <ThemeControl />
      </section>

      <section aria-labelledby="tokens-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="tokens-heading" className="tw-heading text-[var(--ink)]">
              Semantic color tokens
            </h2>
            <p className="mt-1 text-[15px] text-[var(--ink-muted)]">
              Strict tonal hierarchy with one sky-blue fill paired with black labels and
              high-contrast dual-mode parity.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="tw-pill-chip inline-flex min-h-[36px] items-center justify-center px-4"
            >
              Secondary chip
            </button>
            <button
              type="button"
              className="tw-pill-primary inline-flex min-h-[36px] items-center justify-center px-4"
            >
              Primary pill
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TOKEN_SWATCHES.map((swatch) => (
            <div key={swatch.name} className="tw-card space-y-2.5 p-4">
              <div
                className="h-12 w-full rounded-[var(--radius-sm)] border border-[var(--border)]"
                style={{ backgroundColor: `var(${swatch.name})` }}
                aria-hidden="true"
              />
              <div>
                <p className="font-mono text-[13px] font-medium text-[var(--ink)]">{swatch.name}</p>
                <p className="mt-0.5 text-[13px] text-[var(--ink-muted)]">{swatch.role}</p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-[var(--ink-quiet)]">
                  L: {swatch.light} / D: {swatch.dark}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="type-heading" className="space-y-4">
        <h2 id="type-heading" className="tw-heading text-[var(--ink)]">
          Typography hierarchy
        </h2>
        <div className="tw-card space-y-4 p-6 sm:p-7">
          <div className="space-y-1">
            <p className="tw-display text-[var(--ink)]">Calm display greeting at 36px / 320</p>
            <p className="font-mono text-[12px] text-[var(--ink-quiet)]">
              36px · weight 320 · line-height 44px
            </p>
          </div>
          <div className="space-y-1">
            <p className="tw-heading text-[var(--ink)]">Section heading at 28px / 350</p>
            <p className="font-mono text-[12px] text-[var(--ink-quiet)]">
              28px · weight 350 · line-height 36px
            </p>
          </div>
          <div className="space-y-1">
            <p className="tw-card-title text-[var(--ink)]">Card title at 15px / 540</p>
            <p className="font-mono text-[12px] text-[var(--ink-quiet)]">
              15px · weight 540 · line-height 20px
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="bento-heading" className="space-y-4">
        <h2 id="bento-heading" className="tw-heading text-[var(--ink)]">
          Tonal surfaces &amp; status pills
        </h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="tw-card space-y-3 rounded-[var(--radius-xl)] p-7 lg:col-span-7">
            <div className="flex items-center gap-2 text-[13px] font-[500] text-[var(--link)]">
              <ShieldCheck size={17} weight="fill" aria-hidden="true" />
              <span>Transient code inspection</span>
            </div>
            <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
              Observed AST evidence vs. inferred risk
            </h3>
            <div className="rounded-[var(--radius-sm)] bg-[var(--canvas)] p-4 font-mono text-[13px]">
              <p className="text-[var(--ink-quiet)]">
                {"// analyser_version: v0.1.0 | source code discarded"}
              </p>
              <p className="mt-2 text-[var(--ink)]">
                [observed] line 14: linear scan inside outer loop (std::find)
              </p>
              <p className="mt-1 text-[var(--warn)]">
                [hypothesis] confidence 0.72: possible O(n^2) lookup on large input
              </p>
            </div>
          </div>

          <div className="tw-card flex flex-col justify-between space-y-4 rounded-[var(--radius-xl)] p-7 lg:col-span-5">
            <div className="space-y-1.5">
              <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
                Icon + text status pills
              </h3>
              <p className="text-[13px] text-[var(--ink-muted)]">
                Status never relies on color alone.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ProblemStatusBadge status="New" />
              <ProblemStatusBadge status="Attempted" />
              <ProblemStatusBadge status="Solved" />
              <ProblemStatusBadge status="Mastered" />
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <OutcomeBadge outcome="Accepted" />
              <OutcomeBadge outcome="Wrong Answer" />
              <OutcomeBadge outcome="Time Limit Exceeded" />
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="states-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="states-heading" className="tw-heading text-[var(--ink)]">
            Interactive state lifecycle
          </h2>
          <div className="flex flex-wrap gap-1.5 rounded-full bg-[var(--surface-chip)] p-1" role="group" aria-label="Preview state">
            {(["ready", "loading", "empty", "error"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={previewState === mode}
                onClick={() => setPreviewState(mode)}
                className={`min-h-[34px] rounded-full px-4 py-1 text-[13px] font-[500] capitalize transition ${
                  previewState === mode
                    ? "bg-[var(--primary)] text-[var(--on-primary)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="tw-card p-6">
          {previewState === "loading" ? (
            <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading preview">
              <div className="h-5 w-1/3 animate-pulse rounded-full bg-[var(--surface-chip)]" />
              <div className="h-12 w-full animate-pulse rounded-full bg-[var(--surface-chip)]" />
            </div>
          ) : null}
          {previewState === "empty" ? (
            <div role="status" className="py-6 text-center">
              <CheckCircle
                size={26}
                className="mx-auto text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <p className="mt-2 text-[15px] font-[500]">No due actions in queue</p>
            </div>
          ) : null}
          {previewState === "error" ? (
            <div role="alert" className="flex items-start gap-2.5 text-[14px] text-[var(--danger)]">
              <WarningCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p className="font-[500]">Unable to reach analysis service</p>
            </div>
          ) : null}
          {previewState === "ready" ? (
            <div className="space-y-3">
              <label htmlFor="ds-sample-search" className="block tw-card-title text-[var(--ink)]">
                Prompt &amp; search pill specimen
              </label>
              <div className="tw-search-wrap max-w-xl">
                <MagnifyingGlass
                  size={17}
                  aria-hidden="true"
                  className="tw-search-icon"
                />
                <input
                  id="ds-sample-search"
                  type="search"
                  value={sampleQuery}
                  onChange={(e) => setSampleQuery(e.target.value)}
                  placeholder="Filter by pattern or slug..."
                  className="tw-search-input min-h-[48px]"
                />
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
