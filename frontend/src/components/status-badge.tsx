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
  type IconProps,
} from "@phosphor-icons/react";
import type { ComponentType } from "react";
import type {
  ActionType,
  MasteryState,
  MistakeStatus,
  ProblemStatus,
  Severity,
  SubmissionOutcome,
} from "@/types/api";

type BadgeTone = "brand" | "ok" | "warn" | "danger" | "neutral" | "chip";

interface BadgeSpec {
  label: string;
  icon: ComponentType<IconProps>;
  weight: IconProps["weight"];
  tone: BadgeTone;
}

const TONE_CLASS: Record<BadgeTone, string> = {
  brand: "bg-[var(--brand-soft)] font-[500] text-[var(--link)]",
  ok: "bg-[var(--ok-soft)] font-[500] text-[var(--ok)]",
  warn: "bg-[var(--warn-soft)] font-[500] text-[var(--warn)]",
  danger: "bg-[var(--danger-soft)] font-[500] text-[var(--danger)]",
  neutral: "bg-[var(--surface-chip)] font-[400] text-[var(--ink-muted)]",
  chip: "bg-[var(--surface-chip)] font-[500] text-[var(--ink-black)]",
};

function StatusPill({
  spec,
  sizeClass = "px-3 py-1 text-[13px]",
  iconSize = 15,
  iconClassName,
}: {
  spec: BadgeSpec;
  sizeClass?: string;
  iconSize?: number;
  iconClassName?: string;
}) {
  const Icon = spec.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full ${sizeClass} ${TONE_CLASS[spec.tone]}`}>
      <Icon size={iconSize} weight={spec.weight} className={iconClassName} aria-hidden="true" />
      <span>{spec.label}</span>
    </span>
  );
}

const PROBLEM_STATUS_SPEC: Record<ProblemStatus, BadgeSpec> = {
  Mastered: { label: "Mastered", icon: SealCheck, weight: "fill", tone: "brand" },
  Solved: { label: "Solved", icon: CheckCircle, weight: "fill", tone: "ok" },
  Attempted: { label: "Attempted", icon: CircleHalf, weight: "fill", tone: "warn" },
  New: { label: "New", icon: Circle, weight: "regular", tone: "neutral" },
};

const OUTCOME_SPEC: Record<SubmissionOutcome, BadgeSpec> = {
  Accepted: { label: "Accepted", icon: CheckCircle, weight: "fill", tone: "ok" },
  "Wrong Answer": { label: "Wrong Answer", icon: XCircle, weight: "fill", tone: "danger" },
  "Time Limit Exceeded": { label: "Time Limit Exceeded", icon: Clock, weight: "fill", tone: "warn" },
  "Runtime Error": { label: "Runtime Error", icon: WarningCircle, weight: "fill", tone: "warn" },
  "Compilation Error": { label: "Compilation Error", icon: WarningCircle, weight: "fill", tone: "warn" },
  Unknown: { label: "Unknown", icon: Question, weight: "fill", tone: "neutral" },
};

const MISTAKE_STATUS_SPEC: Record<MistakeStatus, BadgeSpec> = {
  open: { label: "Open", icon: WarningCircle, weight: "fill", tone: "danger" },
  reopened: { label: "Reopened", icon: ArrowsClockwise, weight: "bold", tone: "danger" },
  improving: { label: "Improving", icon: TrendUp, weight: "bold", tone: "brand" },
  resolved: { label: "Resolved", icon: CheckCircle, weight: "fill", tone: "ok" },
  observing: { label: "Observing", icon: Eye, weight: "regular", tone: "neutral" },
};

const SEVERITY_SPEC: Record<Severity, BadgeSpec> = {
  high: { label: "High risk", icon: Warning, weight: "fill", tone: "danger" },
  warning: { label: "Warning", icon: WarningCircle, weight: "fill", tone: "warn" },
  info: { label: "Note", icon: Info, weight: "fill", tone: "neutral" },
};

const MASTERY_SPEC: Record<MasteryState, BadgeSpec> = {
  strong: { label: "Strong", icon: SealCheck, weight: "fill", tone: "brand" },
  proficient: { label: "Proficient", icon: CheckCircle, weight: "fill", tone: "ok" },
  developing: { label: "Developing", icon: TrendUp, weight: "bold", tone: "warn" },
  weak: { label: "Weak", icon: WarningCircle, weight: "fill", tone: "danger" },
  insufficient_evidence: {
    label: "Insufficient Evidence",
    icon: Question,
    weight: "fill",
    tone: "neutral",
  },
};

const WORKOUT_ACTION_SPEC: Record<ActionType, BadgeSpec> = {
  same_problem_recall: { label: "Recall solve", icon: ArrowsClockwise, weight: "regular", tone: "chip" },
  concept_revision: { label: "Concept calibration", icon: Sparkle, weight: "regular", tone: "chip" },
  transfer_practice: { label: "Transfer problem", icon: Lightning, weight: "regular", tone: "chip" },
  explanation_practice: { label: "Reflection & explain", icon: CheckCircle, weight: "regular", tone: "chip" },
};

export function ProblemStatusBadge({ status }: { status: ProblemStatus }) {
  return <StatusPill spec={PROBLEM_STATUS_SPEC[status] ?? PROBLEM_STATUS_SPEC.New} />;
}

export function OutcomeBadge({ outcome }: { outcome: SubmissionOutcome }) {
  return (
    <StatusPill
      spec={OUTCOME_SPEC[outcome] ?? OUTCOME_SPEC.Unknown}
      sizeClass="px-2.5 py-0.5 text-[13px]"
    />
  );
}

export function MistakeStatusBadge({ status }: { status: MistakeStatus }) {
  return <StatusPill spec={MISTAKE_STATUS_SPEC[status] ?? MISTAKE_STATUS_SPEC.observing} />;
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <StatusPill
      spec={SEVERITY_SPEC[severity] ?? SEVERITY_SPEC.info}
      sizeClass="px-2.5 py-0.5 text-[12px]"
      iconSize={14}
    />
  );
}

export function ConceptMasteryBadge({ state }: { state: MasteryState }) {
  return <StatusPill spec={MASTERY_SPEC[state] ?? MASTERY_SPEC.insufficient_evidence} />;
}

export function WorkoutActionBadge({ action }: { action: ActionType }) {
  return (
    <StatusPill
      spec={WORKOUT_ACTION_SPEC[action]}
      iconSize={14}
      iconClassName="text-[var(--link)]"
    />
  );
}
