import { ArrowRight, CheckCircle, Code, ShieldCheck } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { MotionReveal } from "@/components/hero-motion";
import { CONFIDENCE_RUBRIC } from "@/types/api";

// Design Read: developer DSA intelligence landing for interview candidates, calm minimalist technical language, Tailwind v4 + Geist + Geist Mono + restrained teal accent.
// Dials: DESIGN_VARIANCE=6, MOTION_INTENSITY=4, VISUAL_DENSITY=4.

export default function HomePage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <Code size={18} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
          </Link>
          <nav aria-label="Landing" className="flex items-center gap-4">
            <Link
              href="/login"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98]"
            >
              <span>Sign in</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
        <section className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <MotionReveal>
              <h1 className="text-4xl font-semibold tracking-tight leading-[1.08] sm:text-5xl">
                Separate accepted submissions from real concept mastery.
              </h1>
            </MotionReveal>
            <MotionReveal delay={0.05}>
              <p className="max-w-[54ch] text-base leading-relaxed text-[var(--text-muted)]">
                Trackwise logs problem attempts, independence signals, and confidence rubrics so
                your practice queue targets verified gaps.
              </p>
            </MotionReveal>
            <MotionReveal delay={0.1}>
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <Link
                  href="/problems"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98]"
                >
                  <span>Open workspace</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </MotionReveal>

            <div className="grid grid-cols-1 gap-6 border-t border-[var(--border)] pt-8 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--text)]">
                  <ShieldCheck size={17} className="text-[var(--accent)]" aria-hidden="true" />
                  <span>Transient code privacy</span>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Original source code is never stored in Postgres. Only structured metadata and
                  learning signals persist.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--text)]">
                  <CheckCircle size={17} className="text-[var(--accent)]" aria-hidden="true" />
                  <span>Evidence before judgement</span>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  An accepted status never auto-marks mastery. Confidence, hints, and explanation
                  checks stay separate.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 lg:col-span-5">
            <h2 className="text-sm font-semibold text-[var(--text)]">
              Defined 1 to 5 confidence rubric
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Every practice reflection records explicit meaning rather than an opaque score.
            </p>
            <ol className="mt-4 divide-y divide-[var(--border)]">
              {[1, 2, 3, 4, 5].map((level) => (
                <li key={level} className="py-3 first:pt-0 last:pb-0">
                  <p className="font-mono text-xs font-semibold text-[var(--text)]">
                    {CONFIDENCE_RUBRIC[level].label}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {CONFIDENCE_RUBRIC[level].meaning}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>
    </div>
  );
}
