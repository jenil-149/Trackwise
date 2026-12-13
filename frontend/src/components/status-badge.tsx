"use client";

import {
  CheckCircle,
  Circle,
  CircleHalf,
  Clock,
  Question,
  SealCheck,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import type { ProblemStatus, SubmissionOutcome } from "@/types/api";

export function ProblemStatusBadge({ status }: { status: ProblemStatus }) {
  switch (status) {
    case "Mastered":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-600/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <SealCheck size={14} weight="bold" aria-hidden="true" />
          <span>Mastered</span>
        </span>
      );
    case "Solved":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-teal-600/30 bg-teal-500/10 px-2 py-0.5 text-xs font-medium text-teal-700 dark:text-teal-300">
          <CheckCircle size={14} weight="bold" aria-hidden="true" />
          <span>Solved</span>
        </span>
      );
    case "Attempted":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-600/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
          <CircleHalf size={14} weight="bold" aria-hidden="true" />
          <span>Attempted</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-xs font-medium text-[var(--text-muted)]">
          <Circle size={14} weight="regular" aria-hidden="true" />
          <span>New</span>
        </span>
      );
  }
}

export function OutcomeBadge({ outcome }: { outcome: SubmissionOutcome }) {
  switch (outcome) {
    case "Accepted":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle size={14} weight="bold" aria-hidden="true" />
          <span>Accepted</span>
        </span>
      );
    case "Wrong Answer":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          <XCircle size={14} weight="bold" aria-hidden="true" />
          <span>Wrong Answer</span>
        </span>
      );
    case "Time Limit Exceeded":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
          <Clock size={14} weight="bold" aria-hidden="true" />
          <span>Time Limit Exceeded</span>
        </span>
      );
    case "Runtime Error":
    case "Compilation Error":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-700 dark:text-orange-300">
          <WarningCircle size={14} weight="bold" aria-hidden="true" />
          <span>{outcome}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
          <Question size={14} weight="bold" aria-hidden="true" />
          <span>Unknown</span>
        </span>
      );
  }
}
