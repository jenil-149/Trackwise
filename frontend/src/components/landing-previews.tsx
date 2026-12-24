"use client";

import { useState } from "react";
import {
  ConceptMasteryBadge,
  MistakeStatusBadge,
  OutcomeBadge,
  ProblemStatusBadge,
  SeverityBadge,
  WorkoutActionBadge,
} from "@/components/status-badge";

type PreviewKey = "dashboard" | "mistakes" | "analysis" | "workout";

const TABS: Array<{ key: PreviewKey; label: string }> = [
  { key: "dashboard", label: "Dashboard" },
  { key: "mistakes", label: "Mistake history" },
  { key: "analysis", label: "Submission analysis" },
  { key: "workout", label: "Adaptive workout" },
];

export function ProductPreviewTabs() {
  const [active, setActive] = useState<PreviewKey>("dashboard");

  return (
    <div className="tw-card overflow-hidden p-2 sm:p-3">
      <div
        role="tablist"
        aria-label="Product workspace previews"
        className="flex flex-wrap gap-1.5 rounded-full bg-[var(--surface-chip)] p-1.5"
      >
        {TABS.map((tab) => {
          const selected = active === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActive(tab.key)}
              className={`min-h-[36px] flex-1 rounded-full px-4 py-1.5 text-[14px] font-[500] whitespace-nowrap transition ${
                selected
                  ? "bg-[var(--surface)] text-[var(--ink-black)] shadow-[var(--shadow-card)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" className="p-4 sm:p-6">
        {active === "dashboard" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="tw-card-title text-[var(--ink)]">
                Concept mastery vs. problem completion (representative view)
              </p>
              <span className="rounded-full bg-[var(--surface-chip)] px-3 py-1 text-[12px] text-[var(--ink-muted)]">
                Accepted alone stays Insufficient Evidence
              </span>
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-5 py-3.5 transition hover:bg-[var(--surface-chip)]/60">
                <div>
                  <p className="text-[15px] font-[500] text-[var(--ink)]">
                    Arrays &amp; Hashing
                  </p>
                  <p className="text-[13px] tabular-nums text-[var(--ink-muted)]">
                    4 verified · 3 problems · conf 82%
                  </p>
                </div>
                <ConceptMasteryBadge state="proficient" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-5 py-3.5 transition hover:bg-[var(--surface-chip)]/60">
                <div>
                  <p className="text-[15px] font-[500] text-[var(--ink)]">
                    Sliding Window
                  </p>
                  <p className="text-[13px] tabular-nums text-[var(--ink-muted)]">
                    1 verified · 2 problems · recurring off_by_one
                  </p>
                </div>
                <ConceptMasteryBadge state="developing" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-5 py-3.5 transition hover:bg-[var(--surface-chip)]/60">
                <div>
                  <p className="text-[15px] font-[500] text-[var(--ink)]">
                    Dynamic Programming
                  </p>
                  <p className="text-[13px] tabular-nums text-[var(--ink-muted)]">
                    0 verified · 2 unreflected accepted submissions
                  </p>
                </div>
                <ConceptMasteryBadge state="insufficient_evidence" />
              </div>
            </div>
          </div>
        ) : null}

        {active === "mistakes" ? (
          <div className="space-y-4">
            <p className="tw-card-title text-[var(--ink)]">
              Single observation vs. confirmed recurring pattern
            </p>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-5 py-3.5">
                <div className="space-y-0.5">
                  <p className="font-mono text-[14px] font-medium text-[var(--ink)]">
                    off_by_one
                  </p>
                  <p className="text-[13px] text-[var(--ink-muted)]">
                    Observed across 3 submissions · loop upper-bound &lt;= size()
                  </p>
                </div>
                <MistakeStatusBadge status="open" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-5 py-3.5">
                <div className="space-y-0.5">
                  <p className="font-mono text-[14px] font-medium text-[var(--ink)]">
                    missing_edge_case
                  </p>
                  <p className="text-[13px] text-[var(--ink-muted)]">
                    Single sighting logged · monitored before flagging as recurring
                  </p>
                </div>
                <MistakeStatusBadge status="observing" />
              </div>
            </div>
          </div>
        ) : null}

        {active === "analysis" ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-[var(--radius-sm)] bg-[var(--canvas)] p-5">
              <div className="flex items-center justify-between">
                <OutcomeBadge outcome="Wrong Answer" />
                <span className="font-mono text-[12px] text-[var(--ink-muted)]">
                  cpp-ts-0.1.0
                </span>
              </div>
              <p className="font-mono text-[13px] text-[var(--ink)]">
                Observed: 2 nested loops, linear std::find call inside loop body
              </p>
              <p className="text-[13px] text-[var(--ink-muted)]">
                Raw C++ source discarded immediately after AST extraction.
              </p>
            </div>
            <div className="space-y-2 rounded-[var(--radius-sm)] bg-[var(--canvas)] p-5">
              <div className="flex items-center justify-between">
                <SeverityBadge severity="high" />
                <ProblemStatusBadge status="Attempted" />
              </div>
              <p className="text-[15px] font-[500] text-[var(--ink)]">
                Inferred risk: quadratic scan on large input
              </p>
              <p className="text-[13px] text-[var(--ink-muted)]">
                Uncertainty noted when input constraints guarantee small bounds.
              </p>
            </div>
          </div>
        ) : null}

        {active === "workout" ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-5 py-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <WorkoutActionBadge action="transfer_practice" />
                <span className="rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--warn)]">
                  Due today
                </span>
              </div>
              <p className="tw-card-title text-[var(--ink)]">
                Reinforce Sliding Window bounds without hints
              </p>
              <p className="text-[13px] text-[var(--ink-muted)]">
                Why recommended: recurring off_by_one evidence and Developing concept mastery.
              </p>
            </div>
            <span className="tw-pill-primary inline-flex h-9 items-center px-5 text-[14px]">
              Practice
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
