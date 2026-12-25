import { ArrowLeft, Code } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DesignSystemPreview } from "@/components/design-system-preview";

export default function DesignSystemPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return (
    <div className="min-h-[100dvh] bg-[var(--canvas)] text-[var(--ink)]">
      <header className="bg-[var(--sidebar)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 text-[17px] font-[500] tracking-tight">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
              <Code size={15} weight="bold" aria-hidden="true" />
            </span>
            <span>Trackwise Design System</span>
          </Link>
          <Link
            href="/dashboard"
            className="tw-pill-chip inline-flex min-h-[36px] items-center gap-1.5 px-4 text-[13px]"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Workspace</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-4 py-10 sm:px-6">
        <section className="bg-sky-glow-top overflow-hidden rounded-[var(--radius-xl)] bg-[var(--surface)] px-6 py-12 text-center shadow-[var(--shadow-card)] sm:px-10 sm:py-16">
          <div className="mx-auto max-w-[660px] space-y-3">
            <h1 className="tw-display text-[var(--ink)]">
              Sky &amp; Canvas Visual Foundation
            </h1>
            <p className="text-[17px] leading-[24px] text-[var(--ink-muted)]">
              A calm tonal shell: white surfaces over warm off-white canvas, sky-blue primary pills
              with black labels, generous rounded cards, and light variable typography.
            </p>
          </div>
        </section>

        <DesignSystemPreview />
      </main>
    </div>
  );
}
