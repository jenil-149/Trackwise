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
    <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)]">
      <div
        role="tablist"
        aria-label="Product workspace previews"
        className="flex flex-wrap gap-1 border-b border-[var(--border)] bg-[var(--surface-muted)] p-2"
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
              className={`min-h-[var(--control-sm)] rounded-[var(--radius-sm)] px-3.5 py-1.5 text-[length:var(--text-sm)] font-medium transition ${
                selected
                  ? "bg-[var(--surface)] text-[var(--text)] ring-1 ring-[var(--border-strong)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" className="p-[var(--space-6)]">
        {active === "dashboard" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
                Concept mastery vs. problem completion (representative view)
              </p>
              <span className="font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
                Accepted alone stays Insufficient Evidence
              </span>
            </div>
            <div className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                    Arrays &amp; Hashing
                  </p>
                  <p className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                    4 verified · 3 problems · conf 82%
                  </p>
                </div>
                <ConceptMasteryBadge state="proficient" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                    Sliding Window
                  </p>
                  <p className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                    1 verified · 2 problems · recurring off_by_one
                  </p>
                </div>
                <ConceptMasteryBadge state="developing" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                    Dynamic Programming
                  </p>
                  <p className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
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
            <p className="text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
              Single observation vs. confirmed recurring pattern
            </p>
            <div className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="space-y-0.5">
                  <p className="font-mono text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                    off_by_one
                  </p>
                  <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                    Observed across 3 submissions · loop upper-bound &lt;= size()
                  </p>
                </div>
                <MistakeStatusBadge status="open" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="space-y-0.5">
                  <p className="font-mono text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                    missing_edge_case
                  </p>
                  <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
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
            <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-muted)] p-4">
              <div className="flex items-center justify-between">
                <OutcomeBadge outcome="Wrong Answer" />
                <span className="font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
                  cpp-ts-0.1.0
                </span>
              </div>
              <p className="font-mono text-[length:var(--text-xs)] text-[var(--text)]">
                Observed: 2 nested loops, linear std::find call inside loop body
              </p>
              <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                Raw C++ source discarded immediately after AST extraction.
              </p>
            </div>
            <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] p-4">
              <div className="flex items-center justify-between">
                <SeverityBadge severity="high" />
                <ProblemStatusBadge status="Attempted" />
              </div>
              <p className="text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                Inferred risk: quadratic scan on large input
              </p>
              <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                Uncertainty noted when input constraints guarantee small bounds.
              </p>
            </div>
          </div>
        ) : null}

        {active === "workout" ? (
          <div className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <WorkoutActionBadge action="transfer_practice" />
                  <span className="font-mono text-[length:var(--text-xs)] text-[var(--warn)]">
                    Due today
                  </span>
                </div>
                <p className="text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
                  Reinforce Sliding Window bounds without hints
                </p>
                <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                  Why recommended: recurring off_by_one evidence and Developing concept mastery.
                </p>
              </div>
              <span className="rounded-[var(--radius-sm)] bg-[var(--accent)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--accent-fg)]">
                Practice
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
