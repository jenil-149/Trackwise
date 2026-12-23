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
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--brand-strong)]">
          <SealCheck size={16} weight="bold" aria-hidden="true" />
          <span>Mastered</span>
        </span>
      );
    case "Solved":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text)]">
          <CheckCircle size={16} weight="bold" aria-hidden="true" />
          <span>Solved</span>
        </span>
      );
    case "Attempted":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]">
          <CircleHalf size={16} weight="bold" aria-hidden="true" />
          <span>Attempted</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
          <Circle size={16} weight="regular" aria-hidden="true" />
          <span>New</span>
        </span>
      );
  }
}

export function OutcomeBadge({ outcome }: { outcome: SubmissionOutcome }) {
  switch (outcome) {
    case "Accepted":
      return (
        <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--ok)]">
          <CheckCircle size={16} weight="bold" aria-hidden="true" />
          <span>Accepted</span>
        </span>
      );
    case "Wrong Answer":
      return (
        <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--danger)]">
          <XCircle size={16} weight="bold" aria-hidden="true" />
          <span>Wrong Answer</span>
        </span>
      );
    case "Time Limit Exceeded":
      return (
        <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--warn)]">
          <Clock size={16} weight="bold" aria-hidden="true" />
          <span>Time Limit Exceeded</span>
        </span>
      );
    case "Runtime Error":
    case "Compilation Error":
      return (
        <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--warn)]">
          <WarningCircle size={16} weight="bold" aria-hidden="true" />
          <span>{outcome}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
          <Question size={16} weight="bold" aria-hidden="true" />
          <span>Unknown</span>
        </span>
      );
  }
}

export function MistakeStatusBadge({ status }: { status: MistakeStatus }) {
  switch (status) {
    case "open":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--danger)]">
          <WarningCircle size={16} weight="bold" aria-hidden="true" />
          <span>Open</span>
        </span>
      );
    case "reopened":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--danger)]">
          <ArrowsClockwise size={16} weight="bold" aria-hidden="true" />
          <span>Reopened</span>
        </span>
      );
    case "improving":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--brand-strong)]">
          <TrendUp size={16} weight="bold" aria-hidden="true" />
          <span>Improving</span>
        </span>
      );
    case "resolved":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]">
          <CheckCircle size={16} weight="bold" aria-hidden="true" />
          <span>Resolved</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
          <Eye size={16} weight="regular" aria-hidden="true" />
          <span>Observing</span>
        </span>
      );
  }
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  switch (severity) {
    case "high":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2 py-0.5 text-[length:var(--text-xs)] font-medium uppercase text-[var(--danger)]">
          <Warning size={15} weight="bold" aria-hidden="true" />
          <span>High risk</span>
        </span>
      );
    case "warning":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2 py-0.5 text-[length:var(--text-xs)] font-medium uppercase text-[var(--warn)]">
          <WarningCircle size={15} weight="bold" aria-hidden="true" />
          <span>Warning</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[length:var(--text-xs)] font-medium uppercase text-[var(--text-muted)]">
          <Info size={15} weight="bold" aria-hidden="true" />
          <span>Note</span>
        </span>
      );
  }
}

export function ConceptMasteryBadge({ state }: { state: MasteryState }) {
  switch (state) {
    case "strong":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--brand-strong)]">
          <SealCheck size={16} weight="bold" aria-hidden="true" />
          <span>Strong</span>
        </span>
      );
    case "proficient":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text)]">
          <CheckCircle size={16} weight="bold" aria-hidden="true" />
          <span>Proficient</span>
        </span>
      );
    case "developing":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]">
          <TrendUp size={16} weight="bold" aria-hidden="true" />
          <span>Developing</span>
        </span>
      );
    case "weak":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--danger)]">
          <WarningCircle size={16} weight="bold" aria-hidden="true" />
          <span>Weak</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
          <Question size={16} weight="bold" aria-hidden="true" />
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
    <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text)]">
      <Icon size={15} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
