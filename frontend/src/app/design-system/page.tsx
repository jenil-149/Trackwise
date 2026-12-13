import { ArrowLeft, Code } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { DesignSystemPreview } from "@/components/design-system-preview";

export default function DesignSystemPage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <Code size={18} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise Design System</span>
          </Link>
          <Link
            href="/problems"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Workspace</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-10 px-4 py-12 sm:px-6">
        <section className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-10">
          <div
            className="bg-hairline-grid pointer-events-none absolute inset-0 opacity-45"
            style={{
              maskImage: "radial-gradient(ellipse at top right, black 20%, transparent 75%)",
            }}
            aria-hidden="true"
          />
          <div className="relative max-w-[65ch] space-y-3">
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Trackwise Visual &amp; UX Foundation
            </h1>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              Tonal slate surfaces, 1px hairline grids, Geist typography, and WCAG 2.1 AA
              primitives designed for coding intelligence workflows.
            </p>
          </div>
        </section>

        <DesignSystemPreview />
      </main>
    </div>
  );
}
