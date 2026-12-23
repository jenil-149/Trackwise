import { DashboardBodySkeleton, DashboardHeaderSkeleton } from "@/components/dashboard-skeleton";
import { AppShell } from "@/components/ui/app-shell";

export default function DashboardLoading() {
  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <DashboardHeaderSkeleton />
        <DashboardBodySkeleton />
      </main>
    </AppShell>
  );
}
