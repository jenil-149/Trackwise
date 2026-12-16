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
    <div className="flex flex-wrap items-center justify-between gap-[var(--space-3)] border-b border-[var(--border)] pb-[var(--space-4)]">
      <div className="flex min-w-0 items-baseline gap-[var(--space-3)]">
        <h1 className="truncate text-[length:var(--text-xl)] leading-[var(--leading-xl)] font-bold tracking-[-0.025em] text-[var(--text)] sm:text-[length:var(--text-2xl)] sm:leading-[var(--leading-2xl)]">
          {title}
        </h1>
        {meta ? (
          <span className="shrink-0 font-mono text-[length:var(--text-xs)] font-medium tabular-nums text-[var(--text-muted)]">
            {meta}
          </span>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-[var(--space-2)]">{actions}</div>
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
    default: "text-[var(--text)]",
    ok: "text-[var(--ok)]",
    warn: "text-[var(--warn)]",
    danger: "text-[var(--danger)]",
    accent: "text-[var(--accent)]",
  };

  return (
    <dl className="grid grid-cols-2 divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
      {items.map((item) => (
        <div key={item.label} className="px-[var(--space-4)] py-[var(--space-3)]">
          <dt className="text-[length:var(--text-xs)] leading-[var(--leading-xs)] text-[var(--text-muted)]">
            {item.label}
          </dt>
          <dd
            className={`mt-[var(--space-1)] font-mono text-[length:var(--text-xl)] leading-[var(--leading-xl)] font-bold tracking-[-0.02em] tabular-nums ${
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
      className="flex flex-col items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-[var(--space-6)] py-[var(--space-8)] text-center"
    >
      {icon ? <div className="mb-[var(--space-2)] text-[var(--text-muted)]">{icon}</div> : null}
      <p className="text-[length:var(--text-sm)] font-medium text-[var(--text)]">{title}</p>
      {action ? <div className="mt-[var(--space-3)]">{action}</div> : null}
    </div>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading content"
      className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-[var(--space-4)] px-[var(--space-4)] py-[var(--space-3)]"
        >
          <div className="h-4 w-48 animate-pulse rounded-[var(--radius-sm)] bg-[var(--surface-muted)]" />
          <div className="h-4 w-20 animate-pulse rounded-[var(--radius-sm)] bg-[var(--surface-muted)]" />
        </div>
      ))}
    </div>
  );
}
