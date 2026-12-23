import {
  ArrowRight,
  Brain,
  ChartBar,
  CheckCircle,
  Code,
  Fire,
  ShieldCheck,
  Sparkle,
  TreeStructure,
  WarningOctagon,
} from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import {
  HeroAstShowcase,
  MotionReveal,
  ScrollProgressRule,
  ScrollRevealCard,
} from "@/components/hero-motion";
import { ProductPreviewTabs } from "@/components/landing-previews";

const PROBLEM_POINTS = [
  {
    title: "Repeated mistakes across weeks",
    detail: "Passing tests later still hides recurring boundary, edge-case, or complexity habits.",
  },
  {
    title: "False sense of mastery",
    detail: "An accepted submission after hints does not prove independent recall.",
  },
  {
    title: "Hidden concept gaps",
    detail: "Problem counts rise without showing which topics actually remain fragile.",
  },
  {
    title: "Untargeted practice queues",
    detail: "Static lists repeat familiar topics instead of reinforcing overdue concepts.",
  },
];

const WORKFLOW_STAGES = [
  "Coding practice",
  "Code & verdict review",
  "Mistake detection",
  "Concept assessment",
  "Targeted practice",
  "Measured improvement",
];

export default function HomePage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <ScrollProgressRule />

      {/* Section 1: Navigation */}
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-[length:var(--text-lg)] font-bold tracking-tight text-[var(--text)]"
          >
            <Code size={22} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
          </Link>

          <nav
            aria-label="Landing navigation"
            className="hidden items-center gap-6 text-[length:var(--text-sm)] font-medium text-[var(--text-secondary)] md:flex"
          >
            <a href="#problem" className="transition hover:text-[var(--text)]">
              Product
            </a>
            <a href="#capabilities" className="transition hover:text-[var(--text)]">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-[var(--text)]">
              How it works
            </a>
            <a href="#privacy" className="transition hover:text-[var(--text)]">
              Privacy
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="px-2.5 py-2 text-[length:var(--text-sm)] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text)]"
            >
              Sign in
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex min-h-[var(--control-sm)] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-1.5 text-[length:var(--text-sm)] font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Section 2: Hero on clean grid fading smoothly into surface */}
        <section className="bg-hero-gradient border-b border-[var(--border)]">
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
            <div className="space-y-6 lg:col-span-6">
              <MotionReveal>
                <h1 className="text-4xl font-bold tracking-[-0.03em] leading-[1.06] text-[var(--text)] sm:text-[3.125rem]">
                  Your coding mistakes should make you better.
                </h1>
              </MotionReveal>

              <MotionReveal delay={0.05}>
                <p className="max-w-[var(--measure-prose)] text-[length:var(--text-lg)] leading-[1.6] text-[var(--text-secondary)]">
                  Trackwise learns from your coding history, surfaces recurring mistakes, and builds
                  a daily practice queue around real concept gaps.
                </p>
              </MotionReveal>

              <MotionReveal delay={0.1}>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <Link
                    href="/dashboard"
                    className="inline-flex min-h-[var(--control-lg)] items-center gap-2 whitespace-nowrap rounded-[var(--radius-md)] bg-[var(--accent)] px-6 py-2.5 text-[length:var(--text-base)] font-semibold leading-none tracking-[-0.005em] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-[0.98]"
                  >
                    <span>Start learning</span>
                    <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                  <a
                    href="#how-it-works"
                    className="inline-flex min-h-[var(--control-lg)] items-center whitespace-nowrap rounded-[var(--radius-md)] px-3 py-2.5 text-[length:var(--text-base)] font-medium leading-none tracking-[-0.005em] text-[var(--text)] underline-offset-4 hover:underline"
                  >
                    Explore how it works
                  </a>
                </div>
              </MotionReveal>
            </div>

            <div className="lg:col-span-6">
              <HeroAstShowcase />
            </div>
          </div>
        </section>

        {/* Section 3: The Problem */}
        <section id="problem" className="border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-18">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-5">
                <h2 className="text-[length:var(--text-2xl)] leading-[var(--leading-2xl)] font-bold tracking-tight text-[var(--text)]">
                  Why solved counts alone mislead practice
                </h2>
                <p className="text-[length:var(--text-base)] text-[var(--text-secondary)]">
                  Checkmarks confirm a submission passed once. They never show whether you can
                  solve independently or avoid repeating the same mistakes.
                </p>
              </div>

              <dl className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] lg:col-span-7">
                {PROBLEM_POINTS.map((item) => (
                  <div key={item.title} className="grid grid-cols-1 gap-1 px-5 py-4 sm:grid-cols-12">
                    <dt className="text-[length:var(--text-sm)] font-semibold text-[var(--text)] sm:col-span-5">
                      {item.title}
                    </dt>
                    <dd className="text-[length:var(--text-sm)] text-[var(--text-secondary)] sm:col-span-7">
                      {item.detail}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* Section 4: Core Capabilities */}
        <section id="capabilities" className="border-b border-[var(--border)]">
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-20">
            <div className="mb-10 max-w-2xl space-y-2">
              <h2 className="text-[length:var(--text-2xl)] leading-[var(--leading-2xl)] font-bold tracking-tight text-[var(--text)]">
                Built around measurable learning signals
              </h2>
              <p className="text-[length:var(--text-base)] text-[var(--text-secondary)]">
                Every workflow turns real attempts and reflections into clear concept progress.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] md:grid-cols-12">
              <div className="space-y-3 bg-[var(--surface)] p-6 md:col-span-7">
                <WarningOctagon size={22} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
                <h3 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  Mistake Pattern Tracking
                </h3>
                <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                  Distinguishes one-off sightings from recurring mistakes and tracks progress across
                  Observing, Open, Improving, and Resolved states.
                </p>
              </div>

              <div className="space-y-3 bg-[var(--surface)] p-6 md:col-span-5">
                <Brain size={22} weight="bold" className="text-[var(--brand-strong)]" aria-hidden="true" />
                <h3 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  Concept Mastery States
                </h3>
                <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                  Separates problem completion from concept mastery (Insufficient Evidence through
                  Strong) backed by confidence and independence history.
                </p>
              </div>

              <div className="space-y-3 bg-[var(--surface)] p-6 md:col-span-4">
                <TreeStructure size={22} weight="bold" className="text-[var(--text-secondary)]" aria-hidden="true" />
                <h3 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  C++ Code Analysis
                </h3>
                <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                  Checks loop bounds, nested scans, and recursion structure in memory while keeping
                  uncertainty transparent.
                </p>
              </div>

              <div className="space-y-3 bg-[var(--surface)] p-6 md:col-span-4">
                <Fire size={22} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
                <h3 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  Adaptive Daily Workout
                </h3>
                <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                  Prioritizes overdue reviews, weak concepts, and fresh practice within your daily
                  workload limit.
                </p>
              </div>

              <div className="space-y-3 bg-[var(--surface)] p-6 md:col-span-4">
                <ChartBar size={22} weight="bold" className="text-[var(--brand-strong)]" aria-hidden="true" />
                <h3 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  Learning Analytics
                </h3>
                <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                  Tracks independent vs. assisted solving, mistake trends, and workout outcomes from
                  your recorded history.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 bg-[var(--surface-muted)] p-6 md:col-span-12">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Sparkle size={20} weight="bold" className="text-[var(--brand-strong)]" aria-hidden="true" />
                    <h3 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                      Optional AI Code Feedback
                    </h3>
                  </div>
                  <p className="max-w-3xl text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                    Request qualitative feedback on a checked submission whenever you want a second
                    pair of eyes. Code review never overrides your concept mastery scores.
                  </p>
                </div>
                <span className="rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
                  Opt-in AI review
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Section 5: How Trackwise Works */}
        <section id="how-it-works" className="border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-18">
            <div className="mb-8 max-w-2xl space-y-2">
              <h2 className="text-[length:var(--text-2xl)] leading-[var(--leading-2xl)] font-bold tracking-tight text-[var(--text)]">
                How Trackwise works
              </h2>
              <p className="text-[length:var(--text-base)] text-[var(--text-secondary)]">
                A structured loop from your practice attempts to measurable concept improvement.
              </p>
            </div>

            <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              {WORKFLOW_STAGES.map((stage, i) => (
                <ScrollRevealCard key={stage} delay={i * 0.04}>
                  <li className="flex h-full flex-col justify-between rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-4">
                    <span className="font-mono text-[length:var(--text-xs)] font-semibold tabular-nums text-[var(--accent)]">
                      0{i + 1}
                    </span>
                    <p className="mt-3 text-[length:var(--text-sm)] font-semibold leading-[1.4] text-[var(--text)]">
                      {stage}
                    </p>
                  </li>
                </ScrollRevealCard>
              ))}
            </ol>
          </div>
        </section>

        {/* Section 6: Product Preview */}
        <section id="previews" className="border-b border-[var(--border)]">
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-20">
            <div className="mb-8 max-w-2xl space-y-2">
              <h2 className="text-[length:var(--text-2xl)] leading-[var(--leading-2xl)] font-bold tracking-tight text-[var(--text)]">
                Explore the workspace
              </h2>
              <p className="text-[length:var(--text-base)] text-[var(--text-secondary)]">
                Preview how Trackwise presents concept mastery, mistake states, code inspection, and
                your daily practice queue.
              </p>
            </div>

            <ProductPreviewTabs />
          </div>
        </section>

        {/* Section 7: Privacy and Trust */}
        <section id="privacy" className="border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-4 py-14 sm:px-6 md:grid-cols-2">
            <div className="flex items-start gap-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] p-6">
              <ShieldCheck
                size={24}
                weight="bold"
                className="mt-0.5 shrink-0 text-[var(--brand-strong)]"
                aria-hidden="true"
              />
              <div className="space-y-1.5">
                <h2 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  Your source code is never stored
                </h2>
                <p className="max-w-[var(--measure-prose)] text-[length:var(--text-sm)] leading-[var(--leading-sm)] text-[var(--text-secondary)]">
                  Code submitted for analysis is checked in memory and immediately discarded. Only
                  line counts, code quality findings, and your learning history are saved.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] p-6">
              <CheckCircle
                size={24}
                weight="bold"
                className="mt-0.5 shrink-0 text-[var(--text-secondary)]"
                aria-hidden="true"
              />
              <div className="space-y-1.5">
                <h2 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
                  Private to your account
                </h2>
                <p className="max-w-[var(--measure-prose)] text-[length:var(--text-sm)] leading-[var(--leading-sm)] text-[var(--text-secondary)]">
                  Your problems, reflections, and progress stay strictly isolated to your account.
                  Optional AI feedback only runs when you explicitly request it.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Section 8: Final CTA */}
        <section className="border-b border-[var(--border)] bg-[#0f172a] text-[#f8fafc]">
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-16 sm:flex-row sm:items-center sm:px-6">
            <h2 className="max-w-xl text-2xl font-bold tracking-tight sm:text-3xl">
              Stop counting solved problems. Start understanding your progress.
            </h2>
            <Link
              href="/dashboard"
              className="inline-flex min-h-[var(--control-lg)] shrink-0 items-center gap-2 rounded-[var(--radius-md)] bg-[#ea580c] px-6 py-2.5 text-[length:var(--text-base)] font-semibold text-white transition hover:bg-[#c2410c]"
            >
              <span>Get started</span>
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      {/* Section 9: Footer */}
      <footer className="bg-[var(--surface)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-4 py-8 text-[length:var(--text-sm)] text-[var(--text-muted)] sm:px-6">
          <div className="flex items-center gap-2 font-semibold text-[var(--text)]">
            <Code size={18} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
            <span className="font-normal text-[var(--text-muted)]">© 2026 Trackwise</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <a href="#problem" className="hover:text-[var(--text)]">
              Product
            </a>
            <a href="#how-it-works" className="hover:text-[var(--text)]">
              How it works
            </a>
            <Link href="/design-system" className="hover:text-[var(--text)]">
              Design system
            </Link>
            <a href="#privacy" className="hover:text-[var(--text)]">
              Privacy
            </a>
            <a
              href="https://github.com/jenil-149/Trackwise"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--text)]"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
