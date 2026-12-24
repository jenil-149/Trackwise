export function DashboardHeaderSkeleton() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="h-9 w-64 animate-pulse rounded-full bg-[var(--surface-chip)]" />
      <div className="h-9 w-32 animate-pulse rounded-full bg-[var(--surface-chip)]" />
    </div>
  );
}

export function DashboardBodySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-[var(--radius-md)] bg-[var(--surface)] shadow-[var(--shadow-card)]"
          />
        ))}
      </div>
      <div className="h-44 animate-pulse rounded-[var(--radius-md)] bg-[var(--surface)] shadow-[var(--shadow-card)]" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-72 animate-pulse rounded-[var(--radius-md)] bg-[var(--surface)] shadow-[var(--shadow-card)] lg:col-span-7" />
        <div className="h-72 animate-pulse rounded-[var(--radius-md)] bg-[var(--surface)] shadow-[var(--shadow-card)] lg:col-span-5" />
      </div>
    </div>
  );
}
