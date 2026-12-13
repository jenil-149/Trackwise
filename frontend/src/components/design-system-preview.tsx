"use client";

import { CheckCircle, MagnifyingGlass, ShieldCheck, WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { OutcomeBadge, ProblemStatusBadge } from "@/components/status-badge";
import { ThemeControl } from "@/components/theme-control";

const TOKEN_SWATCHES = [
  { name: "--bg", light: "#f8fafc", dark: "#090b10", role: "Canvas background" },
  { name: "--surface", light: "#ffffff", dark: "#10141d", role: "Primary elevated surface" },
  { name: "--surface-muted", light: "#f1f5f9", dark: "#171d29", role: "Code & recessed wells" },
  { name: "--border", light: "#e2e8f0", dark: "#1f2636", role: "1px hairline dividers" },
  { name: "--text", light: "#0c0f14", dark: "#f1f5f9", role: "Primary ink (>16:1)" },
  { name: "--text-muted", light: "#475569", dark: "#94a3b8", role: "Secondary text (>7:1)" },
  { name: "--accent", light: "#0369a1", dark: "#38bdf8", role: "Cerulean / Glacier Cyan" },
  { name: "--ok", light: "#047857", dark: "#6ee7b7", role: "Mastered / Accepted" },
  { name: "--warn", light: "#92400e", dark: "#fcd34d", role: "Attempted / Uncertain" },
  { name: "--danger", light: "#b91c1c", dark: "#fca5a5", role: "Weak / Wrong Answer" },
];

export function DesignSystemPreview() {
  const [sampleQuery, setSampleQuery] = useState("");
  const [previewState, setPreviewState] = useState<"ready" | "loading" | "empty" | "error">("ready");

  return (
    <div className="space-y-12">
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <ThemeControl />
      </section>

      <section aria-labelledby="tokens-heading" className="space-y-4">
        <div>
          <h2 id="tokens-heading" className="text-xl font-semibold tracking-tight">
            Semantic color tokens
          </h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Dual-mode light-dark() palette verified for WCAG 2.1 AA contrast across text, buttons,
            and semantic status badges.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-5">
          {TOKEN_SWATCHES.map((swatch) => (
            <div key={swatch.name} className="space-y-2.5 bg-[var(--surface)] p-4">
              <div
                className="h-10 w-full rounded-md border border-[var(--border-strong)]"
                style={{ backgroundColor: `var(${swatch.name})` }}
                aria-hidden="true"
              />
              <div>
                <p className="font-mono text-xs font-semibold text-[var(--text)]">{swatch.name}</p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">{swatch.role}</p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  L: {swatch.light} / D: {swatch.dark}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="bento-heading" className="space-y-4">
        <div>
          <h2 id="bento-heading" className="text-xl font-semibold tracking-tight">
            Hairline bento &amp; technical blocks
          </h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Structural 1px dividers and tonal elevation replace heavy drop shadows.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--border)] lg:grid-cols-12">
          <div className="space-y-3 bg-[var(--surface)] p-6 lg:col-span-7">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent)]">
              <ShieldCheck size={16} weight="bold" aria-hidden="true" />
              <span>Option C transient analysis</span>
            </div>
            <h3 className="text-base font-semibold">Observed AST evidence vs. inferred risk</h3>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4 font-mono text-xs">
              <p className="text-[var(--text-muted)]">
                {"// analyser_version: v0.1.0 | source code discarded"}
              </p>
              <p className="mt-2 text-[var(--text)]">
                [observed] line 14: linear scan inside outer loop (std::find)
              </p>
              <p className="mt-1 text-[var(--warn)]">
                [hypothesis] confidence 0.72: possible O(n^2) lookup on large input
              </p>
            </div>
          </div>

          <div className="flex flex-col justify-between space-y-4 bg-[var(--surface)] p-6 lg:col-span-5">
            <div className="space-y-2">
              <h3 className="text-base font-semibold">Icon + text status tokens</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Status never relies on red/green colour alone.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ProblemStatusBadge status="New" />
              <ProblemStatusBadge status="Attempted" />
              <ProblemStatusBadge status="Solved" />
              <ProblemStatusBadge status="Mastered" />
            </div>
            <div className="flex flex-wrap gap-3 border-t border-[var(--border)] pt-3">
              <OutcomeBadge outcome="Accepted" />
              <OutcomeBadge outcome="Wrong Answer" />
              <OutcomeBadge outcome="Time Limit Exceeded" />
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="states-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="states-heading" className="text-xl font-semibold tracking-tight">
              Interactive state lifecycle
            </h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Every data surface handles ready, skeleton loading, empty, and inline error states.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preview state">
            {(["ready", "loading", "empty", "error"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={previewState === mode}
                onClick={() => setPreviewState(mode)}
                className={`min-h-[36px] rounded-md border px-3 py-1.5 text-xs font-medium capitalize transition ${
                  previewState === mode
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          {previewState === "loading" ? (
            <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading preview">
              <div className="h-5 w-1/3 animate-pulse rounded bg-[var(--surface-muted)]" />
              <div className="h-10 w-full animate-pulse rounded bg-[var(--surface-muted)]" />
              <div className="h-10 w-full animate-pulse rounded bg-[var(--surface-muted)]" />
            </div>
          ) : null}

          {previewState === "empty" ? (
            <div role="status" className="py-6 text-center">
              <CheckCircle
                size={24}
                className="mx-auto text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium">No due actions in queue</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Log a new coding attempt or explore a transfer problem from the catalogue.
              </p>
            </div>
          ) : null}

          {previewState === "error" ? (
            <div role="alert" className="flex items-start gap-2.5 text-sm text-[var(--danger)]">
              <WarningCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">Unable to reach analysis service</p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Your submission metadata was preserved. Retry analysis once the API is back.
                </p>
              </div>
            </div>
          ) : null}

          {previewState === "ready" ? (
            <div className="space-y-4">
              <label htmlFor="ds-sample-search" className="block text-sm font-medium">
                Search specimen input
              </label>
              <div className="relative max-w-md">
                <MagnifyingGlass
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                />
                <input
                  id="ds-sample-search"
                  type="search"
                  value={sampleQuery}
                  onChange={(e) => setSampleQuery(e.target.value)}
                  placeholder="Filter by pattern or slug..."
                  className="min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] pl-9 pr-3 text-sm text-[var(--text)]"
                />
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
