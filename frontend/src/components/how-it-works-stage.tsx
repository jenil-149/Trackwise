"use client";

import {
  Brain,
  CheckCircle,
  Code,
  Fire,
  ShieldCheck,
  Sparkle,
  TreeStructure,
  WarningOctagon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ConceptMasteryBadge,
  MistakeStatusBadge,
  OutcomeBadge,
  ProblemStatusBadge,
  SeverityBadge,
  WorkoutActionBadge,
} from "@/components/status-badge";

interface WorkflowStep {
  id: string;
  number: string;
  label: string;
  title: string;
  description: string;
  signal: string;
}

export const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    id: "capture",
    number: "01",
    label: "Capture",
    title: "Capture every real attempt",
    description:
      "Log a C++ submission from the Chrome extension or paste it directly. Verdict, topic, and timestamp enter your private learning timeline.",
    signal: "Attempt recorded with outcome metadata",
  },
  {
    id: "inspect",
    number: "02",
    label: "Inspect",
    title: "Deterministic AST inspection",
    description:
      "Tree-sitter checks loop bounds, nested scans, and DP transitions in memory before any AI runs. Raw source code is discarded right away.",
    signal: "In-memory analysis, raw code never stored",
  },
  {
    id: "mistakes",
    number: "03",
    label: "Patterns",
    title: "Separate slips from recurring habits",
    description:
      "One failed attempt stays Observing. Trackwise only promotes a pattern to Open when evidence repeats across submissions.",
    signal: "Observing vs. Open recurring patterns",
  },
  {
    id: "mastery",
    number: "04",
    label: "Mastery",
    title: "Measure mastery beyond checkmarks",
    description:
      "Problem Status stays separate from Concept Mastery. Passing with hints never marks a concept Strong without independent evidence.",
    signal: "Independent recall and confidence tracked",
  },
  {
    id: "workout",
    number: "05",
    label: "Workout",
    title: "Build a focused daily workout",
    description:
      "Overdue reviews, weak concepts, and fresh transfer problems combine into one calm daily queue with the exact evidence behind every pick.",
    signal: "Evidence-backed daily practice queue",
  },
];

function StageVisual({ index }: { index: number }) {
  if (index === 0) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Code size={18} weight="bold" className="text-[var(--link)]" aria-hidden="true" />
            <span className="font-mono text-[13px] font-medium text-[var(--ink)]">
              subset_sum.cpp
            </span>
          </div>
          <OutcomeBadge outcome="Wrong Answer" />
        </div>

        <pre className="overflow-x-auto rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-4 font-mono text-[13px] leading-[1.65] text-[var(--ink-muted)]">
          <code>
            {"for (int x : w)\n"}
            {"  for (int c = x; c <= W; ++c)\n"}
            {"    dp[c] = max(dp[c], dp[c - x] + x);"}
          </code>
        </pre>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--ink-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle size={15} weight="fill" className="text-[var(--ok)]" aria-hidden="true" />
            Synced from practice session
          </span>
          <ProblemStatusBadge status="Attempted" />
        </div>
      </div>
    );
  }

  if (index === 1) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[13px] font-[540] text-[var(--ink)]">
            <TreeStructure size={17} className="text-[var(--link)]" aria-hidden="true" />
            AST structural check
          </span>
          <SeverityBadge severity="high" />
        </div>

        <div className="space-y-2 rounded-[var(--radius-sm)] bg-[var(--canvas)] p-4">
          <p className="font-mono text-[12px] text-[var(--ink-quiet)]">
            cpp-ts-0.1.0 · lines 4 to 5
          </p>
          <p className="rounded-full bg-[var(--danger-soft)] px-3 py-1.5 font-mono text-[13px] font-medium text-[var(--danger)]">
            for (int c = x; c &lt;= W; ++c)
          </p>
          <p className="text-[13px] leading-[19px] text-[var(--ink-muted)]">
            Forward loop updates <code>dp[c - x]</code> before reading it on the same item pass.
            Reverse iteration prevents item reuse.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-full bg-[var(--brand-soft)] px-4 py-2 text-[13px] text-[var(--link)]">
          <ShieldCheck size={16} weight="fill" aria-hidden="true" />
          <span>Parsed in memory. Source code discarded immediately.</span>
        </div>
      </div>
    );
  }

  if (index === 2) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-[540] text-[var(--ink)]">
          <WarningOctagon size={17} weight="fill" className="text-[var(--danger)]" aria-hidden="true" />
          Mistake pattern ledger
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-3.5">
          <div className="space-y-0.5">
            <p className="font-mono text-[13px] font-semibold text-[var(--ink)]">
              dp_forward_reuse
            </p>
            <p className="text-[13px] text-[var(--ink-muted)]">
              Seen in 3 attempts across 9 days
            </p>
          </div>
          <MistakeStatusBadge status="open" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-3.5">
          <div className="space-y-0.5">
            <p className="font-mono text-[13px] font-semibold text-[var(--ink)]">
              missing_edge_case
            </p>
            <p className="text-[13px] text-[var(--ink-muted)]">
              Single sighting logged; watching for repeat
            </p>
          </div>
          <MistakeStatusBadge status="observing" />
        </div>

        <p className="px-1 text-[12px] text-[var(--ink-quiet)]">
          One slip never triggers a weakness flag on its own.
        </p>
      </div>
    );
  }

  if (index === 3) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-[540] text-[var(--ink)]">
          <Brain size={17} weight="fill" className="text-[var(--link)]" aria-hidden="true" />
          Concept mastery vs. problem status
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-3.5">
          <div>
            <p className="text-[14px] font-[500] text-[var(--ink)]">Arrays &amp; Hashing</p>
            <p className="text-[12px] tabular-nums text-[var(--ink-muted)]">
              4 independent solves · high confidence
            </p>
          </div>
          <ConceptMasteryBadge state="proficient" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-3.5">
          <div>
            <p className="text-[14px] font-[500] text-[var(--ink)]">0/1 Knapsack DP</p>
            <p className="text-[12px] tabular-nums text-[var(--ink-muted)]">
              Solved with hints · open transition bug
            </p>
          </div>
          <ConceptMasteryBadge state="developing" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-4 py-3.5">
          <div>
            <p className="text-[14px] font-[500] text-[var(--ink)]">Graphs &amp; Shortest Path</p>
            <p className="text-[12px] tabular-nums text-[var(--ink-muted)]">
              Accepted once · no reflection recorded
            </p>
          </div>
          <ConceptMasteryBadge state="insufficient_evidence" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-[13px] font-[540] text-[var(--ink)]">
          <Fire size={17} weight="fill" className="text-[var(--warn)]" aria-hidden="true" />
          Today&apos;s workout queue
        </span>
        <span className="rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[12px] font-[500] text-[var(--warn)]">
          Due today
        </span>
      </div>

      <div className="space-y-3 rounded-[var(--radius-sm)] bg-[var(--canvas)] p-5">
        <div className="flex flex-wrap items-center gap-2">
          <WorkoutActionBadge action="transfer_practice" />
          <span className="font-mono text-[12px] tabular-nums text-[var(--ink-quiet)]">
            Priority 1 of 3
          </span>
        </div>
        <p className="tw-card-title text-[16px] text-[var(--ink)]">
          Target Sum Ways (no hints)
        </p>
        <p className="text-[13px] leading-[19px] text-[var(--ink-muted)]">
          Recommended from stored evidence: 3 occurrences of <code>dp_forward_reuse</code> and{" "}
          <strong>Developing</strong> mastery on 0/1 Knapsack DP.
        </p>
      </div>

      <div className="flex items-center gap-2 px-1 text-[12px] text-[var(--ink-muted)]">
        <Sparkle size={14} weight="fill" className="text-[var(--link)]" aria-hidden="true" />
        <span>Every task shows why it belongs in your queue today.</span>
      </div>
    </div>
  );
}

export function HowItWorksStage({ activeIndex }: { activeIndex: number }) {
  const reduced = useReducedMotion();
  const step = WORKFLOW_STEPS[activeIndex] ?? WORKFLOW_STEPS[0];

  return (
    <div className="relative min-h-[290px]">
      {reduced ? (
        <StageVisual index={activeIndex} />
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step.id}
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.985 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <StageVisual index={activeIndex} />
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}
