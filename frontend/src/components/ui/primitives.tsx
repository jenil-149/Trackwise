import type { ReactNode } from "react";

export function PageHeader({
  title,
  meta,
  actions,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-[var(--space-sm)] pb-[var(--space-sm)]">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-baseline gap-[var(--space-sm)]">
          <h1 className="tw-heading truncate text-[var(--ink)]">
            {title}
          </h1>
          {meta ? (
            <span className="shrink-0 text-[13px] font-normal tabular-nums text-[var(--ink-muted)]">
              {meta}
            </span>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-[var(--space-xs)]">{actions}</div>
      ) : null}
    </div>
  );
}

export function MetricStrip({
  items,
}: {
  items: Array<{
    label: string;
    value: string | number;
    tone?: "default" | "ok" | "warn" | "danger" | "accent";
  }>;
}) {
  const toneClass: Record<string, string> = {
    default: "text-[var(--ink)]",
    ok: "text-[var(--ok)]",
    warn: "text-[var(--warn)]",
    danger: "text-[var(--danger)]",
    accent: "text-[var(--link)]",
  };

  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="tw-card flex flex-col justify-between px-5 py-4 hover:shadow-[var(--shadow-elevated)]"
        >
          <dt className="text-[13px] leading-[17px] text-[var(--ink-muted)]">
            {item.label}
          </dt>
          <dd
            className={`mt-1.5 text-[28px] leading-[36px] font-[350] tabular-nums ${
              toneClass[item.tone ?? "default"]
            }`}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({
  icon,
  title,
  action,
}: {
  icon?: ReactNode;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="tw-card flex flex-col items-center justify-center px-[var(--space-lg)] py-[var(--space-xxl)] text-center"
    >
      {icon ? (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink-muted)]">
          {icon}
        </div>
      ) : null}
      <p className="text-[15px] font-[400] text-[var(--ink)]">{title}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function InfoHint({ text, label }: { text: string; label?: string }) {
  return (
    <span
      tabIndex={0}
      role="img"
      aria-label={label ? `${label}: ${text}` : text}
      title={text}
      className="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full bg-[var(--surface-chip)] text-[11px] font-medium text-[var(--ink-muted)] transition hover:bg-[var(--brand-soft)] hover:text-[var(--link)]"
    >
      ?
    </span>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading content"
      className="tw-card divide-y divide-[var(--border)] overflow-hidden"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-[var(--space-md)] px-5 py-4"
        >
          <div className="h-4 w-48 animate-pulse rounded-full bg-[var(--surface-chip)]" />
          <div className="h-4 w-20 animate-pulse rounded-full bg-[var(--surface-chip)]" />
        </div>
      ))}
    </div>
  );
}
