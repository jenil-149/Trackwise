import {
  ArrowRight,
  Brain,
  ChartBar,
  CheckCircle,
  Code,
  Fire,
  ListChecks,
  PuzzlePiece,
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

const LANDING_MOBILE_NAV = [
  { href: "#problem", label: "Why", icon: WarningOctagon },
  { href: "#capabilities", label: "Features", icon: ListChecks },
  { href: "#previews", label: "Preview", icon: ChartBar },
  { href: "/login", label: "Sign in", icon: Brain },
];

export default function HomePage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--canvas)] text-[var(--ink)] lg:flex">
      <ScrollProgressRule />

      {/* Public product-shell left rail (desktop) */}
      <aside
        aria-label="Site navigation"
        className="hidden w-[var(--sidebar-w)] shrink-0 flex-col justify-between bg-[var(--sidebar)] px-2 pb-3 pt-4 lg:sticky lg:top-0 lg:flex lg:h-[100dvh]"
      >
        <div className="space-y-7">
          <div className="flex items-center px-3 pt-1">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-[18px] font-[500] tracking-tight text-[var(--ink)]"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
                <Code size={18} weight="bold" aria-hidden="true" />
              </span>
              <span>Trackwise</span>
            </Link>
          </div>

          <nav aria-label="Primary sections" className="space-y-0.5 px-0.5">
            <a
              href="#top"
              className="flex min-h-[36px] items-center gap-3 rounded-full bg-[var(--surface-chip)] px-3 text-[13px] font-[540] text-[var(--ink-black)]"
            >
              <Sparkle size={18} weight="fill" className="text-[var(--link)]" aria-hidden="true" />
              <span>Overview</span>
            </a>
            <a
              href="#problem"
              className="flex min-h-[36px] items-center gap-3 rounded-full px-3 text-[13px] text-[var(--ink-black)] transition hover:bg-[var(--surface-chip)]/70"
            >
              <WarningOctagon size={18} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Why Trackwise</span>
            </a>
            <a
              href="#capabilities"
              className="flex min-h-[36px] items-center gap-3 rounded-full px-3 text-[13px] text-[var(--ink-black)] transition hover:bg-[var(--surface-chip)]/70"
            >
              <ListChecks size={18} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Capabilities</span>
            </a>
            <a
              href="#how-it-works"
              className="flex min-h-[36px] items-center gap-3 rounded-full px-3 text-[13px] text-[var(--ink-black)] transition hover:bg-[var(--surface-chip)]/70"
            >
              <TreeStructure size={18} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>How it works</span>
            </a>
            <a
              href="#previews"
              className="flex min-h-[36px] items-center gap-3 rounded-full px-3 text-[13px] text-[var(--ink-black)] transition hover:bg-[var(--surface-chip)]/70"
            >
              <ChartBar size={18} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Workspace preview</span>
            </a>
            <a
              href="#privacy"
              className="flex min-h-[36px] items-center gap-3 rounded-full px-3 text-[13px] text-[var(--ink-black)] transition hover:bg-[var(--surface-chip)]/70"
            >
              <ShieldCheck size={18} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Privacy</span>
            </a>
          </nav>

          <p className="px-3 text-[12px] leading-[17px] text-[var(--ink-muted)]">
            <Link href="/login" className="tw-link-dotted">
              Sign in
            </Link>{" "}
            to save activity, recurring patterns, and daily workout history.
          </p>
        </div>

        <div className="space-y-2 px-1.5">
          <Link
            href="/design-system"
            className="flex min-h-[36px] items-center gap-3 rounded-full px-2.5 text-[13px] text-[var(--ink-black)] transition hover:bg-[var(--surface-chip)]/70"
          >
            <span>Design system</span>
          </Link>
          <Link
            href="/login"
            className="tw-pill-primary flex h-9 w-full items-center justify-center px-3"
          >
            Sign in
          </Link>
          <Link
            href="/settings#extension-connect-heading"
            className="tw-pill-chip flex h-9 w-full items-center justify-center gap-1.5 px-3"
          >
            <PuzzlePiece size={16} aria-hidden="true" />
            <span>Get Extension</span>
          </Link>
        </div>
      </aside>

      {/* Main fluid canvas column */}
      <div id="top" className="flex min-w-0 flex-1 flex-col pb-24 lg:pb-0">
        {/* Borderless top action bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 bg-[var(--canvas)]/85 px-4 backdrop-blur-md sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-[17px] font-[500] tracking-tight text-[var(--ink)] lg:invisible"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
              <Code size={16} weight="bold" aria-hidden="true" />
            </span>
            <span>Trackwise</span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <nav aria-label="Top links" className="hidden items-center gap-0.5 md:flex">
              <a
                href="#capabilities"
                className="inline-flex h-10 items-center rounded-full px-3 text-[14px] font-[500] text-[var(--link)] transition hover:bg-[var(--surface-chip)]/70"
              >
                Features
              </a>
              <a
                href="#how-it-works"
                className="inline-flex h-10 items-center rounded-full px-3 text-[14px] font-[500] text-[var(--link)] transition hover:bg-[var(--surface-chip)]/70"
              >
                How it works
              </a>
              <Link
                href="/design-system"
                className="inline-flex h-10 items-center rounded-full px-3 text-[14px] font-[500] text-[var(--link)] transition hover:bg-[var(--surface-chip)]/70"
              >
                Design system
              </Link>
            </nav>

            <Link
              href="/settings#extension-connect-heading"
              className="tw-pill-chip hidden h-9 items-center gap-1.5 pl-2.5 pr-3 sm:inline-flex"
            >
              <PuzzlePiece size={16} aria-hidden="true" />
              <span>Get Extension</span>
            </Link>
            <Link
              href="/login"
              className="tw-pill-primary inline-flex h-9 items-center justify-center px-4"
            >
              Sign in
            </Link>
          </div>
        </header>

        <main className="flex-1">
          {/* Hero with soft sky-blue halo behind centered task */}
          <section className="bg-sky-glow px-4 pb-16 pt-10 sm:px-6 lg:px-10 lg:pb-24 lg:pt-16">
            <div className="mx-auto max-w-[880px] space-y-10">
              <div className="mx-auto max-w-[660px] space-y-5 text-center">
                <MotionReveal>
                  <h1 className="tw-display text-[var(--ink)]">
                    Where should your coding practice start?
                  </h1>
                </MotionReveal>

                <MotionReveal delay={0.05}>
                  <p className="text-[17px] leading-[24px] font-normal text-[var(--ink-muted)]">
                    Trackwise learns from your coding history, surfaces recurring mistakes, and
                    builds a daily practice queue around real concept gaps.
                  </p>
                </MotionReveal>

                <MotionReveal delay={0.1}>
                  <div className="tw-prompt-pill mx-auto flex min-h-[64px] max-w-[660px] flex-wrap items-center justify-between gap-2 px-5 py-2.5 sm:flex-nowrap">
                    <span className="text-left text-[15px] text-[var(--ink-muted)] sm:text-[17px]">
                      Inspect a C++ attempt or start today&apos;s queue...
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <a
                        href="#how-it-works"
                        className="tw-pill-chip inline-flex h-10 items-center px-4"
                      >
                        Explore
                      </a>
                      <Link
                        href="/dashboard"
                        className="tw-pill-primary inline-flex h-10 items-center gap-1.5 px-5"
                      >
                        <span>Start</span>
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </MotionReveal>
              </div>

              <MotionReveal delay={0.14}>
                <HeroAstShowcase />
              </MotionReveal>
            </div>
          </section>

          {/* The Problem */}
          <section id="problem" className="px-4 py-14 sm:px-6 lg:px-10">
            <div className="mx-auto grid max-w-[960px] grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-5">
                <h2 className="tw-heading text-[var(--ink)]">
                  Why solved counts alone mislead practice
                </h2>
                <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                  Checkmarks confirm a submission passed once. They never show whether you can
                  solve independently or avoid repeating the same mistakes.
                </p>
              </div>

              <dl className="tw-card divide-y divide-[var(--border)] overflow-hidden lg:col-span-7">
                {PROBLEM_POINTS.map((item) => (
                  <div
                    key={item.title}
                    className="grid grid-cols-1 gap-1 px-6 py-4 transition hover:bg-[var(--surface-chip)]/40 sm:grid-cols-12"
                  >
                    <dt className="tw-card-title text-[var(--ink)] sm:col-span-5">
                      {item.title}
                    </dt>
                    <dd className="text-[14px] leading-[20px] text-[var(--ink-muted)] sm:col-span-7">
                      {item.detail}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          {/* Core Capabilities */}
          <section id="capabilities" className="px-4 py-14 sm:px-6 lg:px-10">
            <div className="mx-auto max-w-[960px] space-y-8">
              <div className="max-w-xl space-y-2">
                <h2 className="tw-heading text-[var(--ink)]">
                  Built around measurable learning signals
                </h2>
                <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                  Every workflow turns real attempts and reflections into clear concept progress.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="tw-card space-y-3 rounded-[var(--radius-xl)] p-7 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)] md:col-span-7">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
                    <WarningOctagon size={20} weight="fill" aria-hidden="true" />
                  </span>
                  <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
                    Mistake Pattern Tracking
                  </h3>
                  <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                    Distinguishes one-off sightings from recurring mistakes and tracks progress across
                    Observing, Open, Improving, and Resolved states.
                  </p>
                </div>

                <div className="tw-card space-y-3 rounded-[var(--radius-xl)] p-7 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)] md:col-span-5">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
                    <Brain size={20} weight="fill" aria-hidden="true" />
                  </span>
                  <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
                    Concept Mastery States
                  </h3>
                  <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                    Separates problem completion from concept mastery (Insufficient Evidence through
                    Strong) backed by confidence and independence history.
                  </p>
                </div>

                <div className="tw-card space-y-3 p-6 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)] md:col-span-4">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink)]">
                    <TreeStructure size={20} aria-hidden="true" />
                  </span>
                  <h3 className="tw-card-title text-[var(--ink)]">C++ Code Analysis</h3>
                  <p className="text-[14px] leading-[20px] text-[var(--ink-muted)]">
                    Checks loop bounds, nested scans, and recursion structure in memory while
                    keeping uncertainty transparent.
                  </p>
                </div>

                <div className="tw-card space-y-3 p-6 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)] md:col-span-4">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--warn-soft)] text-[var(--warn)]">
                    <Fire size={20} weight="fill" aria-hidden="true" />
                  </span>
                  <h3 className="tw-card-title text-[var(--ink)]">Adaptive Daily Workout</h3>
                  <p className="text-[14px] leading-[20px] text-[var(--ink-muted)]">
                    Prioritizes overdue reviews, weak concepts, and fresh practice within your daily
                    workload limit.
                  </p>
                </div>

                <div className="tw-card space-y-3 p-6 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)] md:col-span-4">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--ok-soft)] text-[var(--ok)]">
                    <ChartBar size={20} weight="fill" aria-hidden="true" />
                  </span>
                  <h3 className="tw-card-title text-[var(--ink)]">Learning Analytics</h3>
                  <p className="text-[14px] leading-[20px] text-[var(--ink-muted)]">
                    Tracks independent vs. assisted solving, mistake trends, and workout outcomes
                    from your recorded history.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* How Trackwise Works */}
          <section id="how-it-works" className="px-4 py-14 sm:px-6 lg:px-10">
            <div className="mx-auto max-w-[960px] space-y-6">
              <div className="max-w-xl space-y-2">
                <h2 className="tw-heading text-[var(--ink)]">How Trackwise works</h2>
                <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                  A calm, structured loop from your attempts to measurable concept improvement.
                </p>
              </div>

              <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {WORKFLOW_STAGES.map((stage, i) => (
                  <ScrollRevealCard key={stage} delay={i * 0.04}>
                    <li className="tw-card flex h-full flex-col justify-between rounded-[var(--radius-sm)] p-4 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]">
                      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--brand-soft)] font-mono text-[12px] font-medium tabular-nums text-[var(--link)]">
                        {i + 1}
                      </span>
                      <p className="mt-4 tw-card-title text-[14px] leading-[19px] text-[var(--ink)]">
                        {stage}
                      </p>
                    </li>
                  </ScrollRevealCard>
                ))}
              </ol>
            </div>
          </section>

          {/* Interactive Workspace Preview */}
          <section id="previews" className="px-4 py-14 sm:px-6 lg:px-10">
            <div className="mx-auto max-w-[960px] space-y-6">
              <div className="max-w-xl space-y-2">
                <h2 className="tw-heading text-[var(--ink)]">Explore the workspace</h2>
                <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                  Switch views to see how Trackwise presents mastery, mistakes, code analysis, and
                  your daily queue.
                </p>
              </div>

              <ProductPreviewTabs />
            </div>
          </section>

          {/* Privacy and Trust */}
          <section id="privacy" className="px-4 py-14 sm:px-6 lg:px-10">
            <div className="mx-auto grid max-w-[960px] grid-cols-1 gap-4 md:grid-cols-2">
              <div className="tw-card flex items-start gap-4 rounded-[var(--radius-xl)] p-7">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
                  <ShieldCheck size={22} weight="fill" aria-hidden="true" />
                </span>
                <div className="space-y-1.5">
                  <h2 className="tw-card-title text-[17px] text-[var(--ink)]">
                    Your source code is never stored
                  </h2>
                  <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                    Code submitted for analysis is checked in memory and immediately discarded. Only
                    line counts, code quality findings, and your learning history are saved.
                  </p>
                </div>
              </div>

              <div className="tw-card flex items-start gap-4 rounded-[var(--radius-xl)] p-7">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ok-soft)] text-[var(--ok)]">
                  <CheckCircle size={22} weight="fill" aria-hidden="true" />
                </span>
                <div className="space-y-1.5">
                  <h2 className="tw-card-title text-[17px] text-[var(--ink)]">
                    Private to your account
                  </h2>
                  <p className="text-[15px] leading-[22px] text-[var(--ink-muted)]">
                    Your problems, reflections, and progress stay strictly isolated to your account.
                    Optional AI feedback only runs when you explicitly request it.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Final CTA with soft glow backdrop */}
          <section className="bg-sky-glow-top px-4 py-16 sm:px-6 lg:px-10">
            <div className="mx-auto flex max-w-[660px] flex-col items-center gap-6 text-center">
              <h2 className="tw-display text-[var(--ink)]">
                Stop counting solved problems. Start understanding your progress.
              </h2>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/dashboard"
                  className="tw-pill-primary inline-flex h-12 items-center gap-2 px-7 text-[15px]"
                >
                  <span>Get started</span>
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <Link
                  href="/settings#extension-connect-heading"
                  className="tw-pill-chip inline-flex h-12 items-center gap-2 px-6 text-[15px]"
                >
                  <PuzzlePiece size={17} aria-hidden="true" />
                  <span>Get Extension</span>
                </Link>
              </div>
            </div>
          </section>
        </main>

        {/* Single-line legal/meta footer */}
        <footer className="px-6 py-6 text-center text-[13px] leading-[17px] text-[var(--ink-muted)]">
          <p>
            © 2026 Trackwise ·{" "}
            <a href="#privacy" className="tw-link-dotted">
              Privacy
            </a>
            ,{" "}
            <Link href="/design-system" className="tw-link-dotted">
              Design system
            </Link>{" "}
            and{" "}
            <a
              href="https://github.com/jenil-149/Trackwise"
              target="_blank"
              rel="noreferrer"
              className="tw-link-dotted"
            >
              GitHub
            </a>
            .
          </p>
        </footer>
      </div>

      {/* Mobile fixed responsive bottom navbar */}
      <nav
        aria-label="Mobile landing navigation"
        className="fixed inset-x-0 bottom-0 z-40 bg-[var(--surface)]/95 px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-1.5 shadow-[var(--shadow-nav)] backdrop-blur-md lg:hidden"
      >
        <ul className="mx-auto grid max-w-md grid-cols-4 gap-1">
          {LANDING_MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="flex min-h-[50px] flex-col items-center justify-center gap-1 rounded-full px-1 py-1 text-[11px] font-medium text-[var(--ink-muted)] transition hover:bg-[var(--surface-chip)] hover:text-[var(--ink)]"
                >
                  <Icon size={20} aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
