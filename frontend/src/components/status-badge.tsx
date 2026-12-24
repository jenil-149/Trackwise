"use client";

import {
  ArrowsClockwise,
  CheckCircle,
  Circle,
  CircleHalf,
  Clock,
  Eye,
  Info,
  Lightning,
  Question,
  SealCheck,
  Sparkle,
  TrendUp,
  Warning,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import type {
  ActionType,
  MasteryState,
  MistakeStatus,
  ProblemStatus,
  Severity,
  SubmissionOutcome,
} from "@/types/api";

export function ProblemStatusBadge({ status }: { status: ProblemStatus }) {
  switch (status) {
    case "Mastered":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--link)]">
          <SealCheck size={15} weight="fill" aria-hidden="true" />
          <span>Mastered</span>
        </span>
      );
    case "Solved":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ok-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--ok)]">
          <CheckCircle size={15} weight="fill" aria-hidden="true" />
          <span>Solved</span>
        </span>
      );
    case "Attempted":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--warn-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--warn)]">
          <CircleHalf size={15} weight="fill" aria-hidden="true" />
          <span>Attempted</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] px-3 py-1 text-[13px] font-[400] text-[var(--ink-muted)]">
          <Circle size={15} weight="regular" aria-hidden="true" />
          <span>New</span>
        </span>
      );
  }
}

export function OutcomeBadge({ outcome }: { outcome: SubmissionOutcome }) {
  switch (outcome) {
    case "Accepted":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ok-soft)] px-2.5 py-0.5 text-[13px] font-[500] text-[var(--ok)]">
          <CheckCircle size={15} weight="fill" aria-hidden="true" />
          <span>Accepted</span>
        </span>
      );
    case "Wrong Answer":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] px-2.5 py-0.5 text-[13px] font-[500] text-[var(--danger)]">
          <XCircle size={15} weight="fill" aria-hidden="true" />
          <span>Wrong Answer</span>
        </span>
      );
    case "Time Limit Exceeded":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[13px] font-[500] text-[var(--warn)]">
          <Clock size={15} weight="fill" aria-hidden="true" />
          <span>Time Limit Exceeded</span>
        </span>
      );
    case "Runtime Error":
    case "Compilation Error":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[13px] font-[500] text-[var(--warn)]">
          <WarningCircle size={15} weight="fill" aria-hidden="true" />
          <span>{outcome}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] px-2.5 py-0.5 text-[13px] font-[400] text-[var(--ink-muted)]">
          <Question size={15} weight="fill" aria-hidden="true" />
          <span>Unknown</span>
        </span>
      );
  }
}

export function MistakeStatusBadge({ status }: { status: MistakeStatus }) {
  switch (status) {
    case "open":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--danger)]">
          <WarningCircle size={15} weight="fill" aria-hidden="true" />
          <span>Open</span>
        </span>
      );
    case "reopened":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--danger)]">
          <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />
          <span>Reopened</span>
        </span>
      );
    case "improving":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--link)]">
          <TrendUp size={15} weight="bold" aria-hidden="true" />
          <span>Improving</span>
        </span>
      );
    case "resolved":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ok-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--ok)]">
          <CheckCircle size={15} weight="fill" aria-hidden="true" />
          <span>Resolved</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] px-3 py-1 text-[13px] font-[400] text-[var(--ink-muted)]">
          <Eye size={15} weight="regular" aria-hidden="true" />
          <span>Observing</span>
        </span>
      );
  }
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  switch (severity) {
    case "high":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] px-2.5 py-0.5 text-[12px] font-[540] text-[var(--danger)]">
          <Warning size={14} weight="fill" aria-hidden="true" />
          <span>High risk</span>
        </span>
      );
    case "warning":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[12px] font-[540] text-[var(--warn)]">
          <WarningCircle size={14} weight="fill" aria-hidden="true" />
          <span>Warning</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] px-2.5 py-0.5 text-[12px] font-[500] text-[var(--ink-muted)]">
          <Info size={14} weight="fill" aria-hidden="true" />
          <span>Note</span>
        </span>
      );
  }
}

export function ConceptMasteryBadge({ state }: { state: MasteryState }) {
  switch (state) {
    case "strong":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--link)]">
          <SealCheck size={15} weight="fill" aria-hidden="true" />
          <span>Strong</span>
        </span>
      );
    case "proficient":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ok-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--ok)]">
          <CheckCircle size={15} weight="fill" aria-hidden="true" />
          <span>Proficient</span>
        </span>
      );
    case "developing":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--warn-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--warn)]">
          <TrendUp size={15} weight="bold" aria-hidden="true" />
          <span>Developing</span>
        </span>
      );
    case "weak":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--danger-soft)] px-3 py-1 text-[13px] font-[500] text-[var(--danger)]">
          <WarningCircle size={15} weight="fill" aria-hidden="true" />
          <span>Weak</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] px-3 py-1 text-[13px] font-[400] text-[var(--ink-muted)]">
          <Question size={15} weight="fill" aria-hidden="true" />
          <span>Insufficient Evidence</span>
        </span>
      );
  }
}

export function WorkoutActionBadge({ action }: { action: ActionType }) {
  const meta: Record<ActionType, { label: string; icon: typeof Lightning }> = {
    same_problem_recall: { label: "Recall solve", icon: ArrowsClockwise },
    concept_revision: { label: "Concept calibration", icon: Sparkle },
    transfer_practice: { label: "Transfer problem", icon: Lightning },
    explanation_practice: { label: "Reflection & explain", icon: CheckCircle },
  };
  const { label, icon: Icon } = meta[action];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] px-3 py-1 text-[13px] font-[500] text-[var(--ink-black)]">
      <Icon size={14} className="text-[var(--link)]" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
