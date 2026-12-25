import {
  ArrowRight,
  Brain,
  ChartBar,
  CheckCircle,
  Fire,
  PuzzlePiece,
  ShieldCheck,
  TreeStructure,
  WarningOctagon,
} from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import {
  HeroAstShowcase,
  HeroParallaxStage,
  MotionReveal,
  ScrollProgressRule,
  ScrollRevealCard,
} from "@/components/hero-motion";
import { HowItWorksScroll } from "@/components/how-it-works-scroll";
import { LandingHeader } from "@/components/landing-header";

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

export default function HomePage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--canvas)] text-[var(--ink)]">
      <ScrollProgressRule />
      <LandingHeader />

      <main>
        {/* Hero with static sky-blue halo and subtle scroll parallax on the live AST showcase */}
        <section className="bg-sky-glow overflow-x-clip px-4 pb-14 pt-8 sm:px-6 lg:px-8 lg:pb-16 lg:pt-10">
          <div className="mx-auto max-w-[1120px] space-y-8 lg:space-y-9">
            <div className="mx-auto max-w-[700px] space-y-4 text-center lg:space-y-5">
              <MotionReveal>
                <h1 className="text-[clamp(2rem,4.2vw,3.1rem)] font-[350] leading-[1.12] text-[var(--ink)] [text-wrap:balance]">
                  Practice around real concept gaps, not solved counts.
                </h1>
              </MotionReveal>

              <MotionReveal delay={0.05}>
                <p className="mx-auto max-w-[56ch] text-[16px] leading-[24px] font-normal text-[var(--ink-muted)] sm:text-[17px] sm:leading-[26px]">
                  Trackwise learns from your coding history, surfaces recurring C++ mistakes in
                  memory, and builds a daily workout queue backed by evidence.
                </p>
              </MotionReveal>

              <MotionReveal delay={0.1}>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <Link
                    href="/dashboard"
                    prefetch={false}
                    className="tw-pill-primary inline-flex h-11 items-center gap-2 px-6 text-[14px] sm:h-12 sm:px-7 sm:text-[15px]"
                  >
                    <span>Get started</span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </Link>
                  <Link
                    href="/settings#extension-connect-heading"
                    prefetch={false}
                    className="tw-pill-chip inline-flex h-11 items-center gap-2 px-5 text-[14px] sm:h-12 sm:px-6 sm:text-[15px]"
                  >
                    <PuzzlePiece size={17} aria-hidden="true" />
                    <span>Get Extension</span>
                  </Link>
                </div>
              </MotionReveal>
            </div>

            <MotionReveal delay={0.14}>
              <HeroParallaxStage>
                <HeroAstShowcase />
              </HeroParallaxStage>
            </MotionReveal>
          </div>
        </section>

        {/* Why Trackwise */}
        <section id="problem" className="px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="mx-auto grid max-w-[1120px] grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
            <ScrollRevealCard className="space-y-4 lg:col-span-5">
              <h2 className="tw-heading text-[var(--ink)] [text-wrap:balance]">
                Why solved counts alone mislead practice
              </h2>
              <p className="max-w-[48ch] text-[16px] leading-[25px] text-[var(--ink-muted)]">
                Checkmarks confirm a submission passed once. They never show whether you can solve
                independently or avoid repeating the same mistakes next week.
              </p>
            </ScrollRevealCard>

            <ScrollRevealCard delay={0.08} className="lg:col-span-7">
              <dl className="tw-card divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius-xl)]">
                {PROBLEM_POINTS.map((item) => (
                  <div
                    key={item.title}
                    className="grid grid-cols-1 gap-1.5 px-6 py-5 transition hover:bg-[var(--surface-chip)]/40 sm:grid-cols-12 sm:gap-4 sm:px-7"
                  >
                    <dt className="tw-card-title text-[var(--ink)] sm:col-span-5">{item.title}</dt>
                    <dd className="text-[14px] leading-[21px] text-[var(--ink-muted)] sm:col-span-7">
                      {item.detail}
                    </dd>
                  </div>
                ))}
              </dl>
            </ScrollRevealCard>
          </div>
        </section>

        {/* Interactive sticky-background scrollytelling: How Trackwise works */}
        <HowItWorksScroll />

        {/* Capabilities — asymmetric editorial bento layout */}
        <section id="capabilities" className="px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <div className="mx-auto max-w-[1120px] space-y-10">
            <div className="max-w-xl space-y-3">
              <h2 className="tw-heading text-[var(--ink)]">
                Built around measurable learning signals
              </h2>
              <p className="text-[16px] leading-[24px] text-[var(--ink-muted)]">
                Every workflow turns real attempts and reflections into clear concept progress.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
              <ScrollRevealCard className="md:col-span-7">
                <article className="tw-card flex h-full flex-col justify-between gap-6 rounded-[var(--radius-xl)] p-8 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]">
                  <div className="space-y-3">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
                      <WarningOctagon size={22} weight="fill" aria-hidden="true" />
                    </span>
                    <h3 className="text-[20px] font-[450] leading-[26px] text-[var(--ink)]">
                      Mistake Pattern Tracking
                    </h3>
                    <p className="max-w-[54ch] text-[15px] leading-[23px] text-[var(--ink-muted)]">
                      Distinguishes one-off sightings from recurring mistakes and tracks progress
                      across Observing, Open, Improving, and Resolved states.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="rounded-full bg-[var(--surface-chip)] px-3 py-1 text-[12px] font-[500] text-[var(--ink-muted)]">
                      Observing
                    </span>
                    <span className="rounded-full bg-[var(--danger-soft)] px-3 py-1 text-[12px] font-[500] text-[var(--danger)]">
                      Open
                    </span>
                    <span className="rounded-full bg-[var(--brand-soft)] px-3 py-1 text-[12px] font-[500] text-[var(--link)]">
                      Improving
                    </span>
                    <span className="rounded-full bg-[var(--ok-soft)] px-3 py-1 text-[12px] font-[500] text-[var(--ok)]">
                      Resolved
                    </span>
                  </div>
                </article>
              </ScrollRevealCard>

              <ScrollRevealCard delay={0.05} className="md:col-span-5">
                <article className="tw-card flex h-full flex-col justify-between gap-6 rounded-[var(--radius-xl)] p-8 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]">
                  <div className="space-y-3">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
                      <Brain size={22} weight="fill" aria-hidden="true" />
                    </span>
                    <h3 className="text-[20px] font-[450] leading-[26px] text-[var(--ink)]">
                      Concept Mastery States
                    </h3>
                    <p className="text-[15px] leading-[23px] text-[var(--ink-muted)]">
                      Separates problem completion from mastery (Insufficient Evidence through
                      Strong) backed by confidence and independent recall.
                    </p>
                  </div>
                  <p className="font-mono text-[12px] text-[var(--ink-quiet)]">
                    Accepted alone never equals mastered
                  </p>
                </article>
              </ScrollRevealCard>

              <ScrollRevealCard delay={0.08} className="md:col-span-5">
                <article className="tw-card flex h-full flex-col gap-3 rounded-[var(--radius-xl)] p-7 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink)]">
                    <TreeStructure size={20} aria-hidden="true" />
                  </span>
                  <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
                    Deterministic C++ Analysis
                  </h3>
                  <p className="text-[14px] leading-[22px] text-[var(--ink-muted)]">
                    Inspects loop bounds, nested scans, and recursion structure with Tree-sitter
                    before optional AI feedback runs.
                  </p>
                </article>
              </ScrollRevealCard>

              <ScrollRevealCard delay={0.12} className="md:col-span-7">
                <div className="grid h-full grid-cols-1 gap-5 sm:grid-cols-2">
                  <article className="tw-card flex flex-col gap-3 rounded-[var(--radius-xl)] p-7 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--warn-soft)] text-[var(--warn)]">
                      <Fire size={20} weight="fill" aria-hidden="true" />
                    </span>
                    <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
                      Adaptive Daily Workout
                    </h3>
                    <p className="text-[14px] leading-[22px] text-[var(--ink-muted)]">
                      Prioritizes overdue reviews, weak concepts, and transfer practice within your
                      daily workload cap.
                    </p>
                  </article>

                  <article className="tw-card flex flex-col gap-3 rounded-[var(--radius-xl)] p-7 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--ok-soft)] text-[var(--ok)]">
                      <ChartBar size={20} weight="fill" aria-hidden="true" />
                    </span>
                    <h3 className="tw-card-title text-[17px] text-[var(--ink)]">
                      Learning Analytics
                    </h3>
                    <p className="text-[14px] leading-[22px] text-[var(--ink-muted)]">
                      Tracks independent vs. assisted solves, mistake trends, and workout outcomes
                      from stored history.
                    </p>
                  </article>
                </div>
              </ScrollRevealCard>
            </div>
          </div>
        </section>

        {/* Privacy & Isolation */}
        <section id="privacy" className="px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="mx-auto grid max-w-[1120px] grid-cols-1 gap-5 md:grid-cols-2">
            <ScrollRevealCard>
              <article className="tw-card flex h-full items-start gap-4 rounded-[var(--radius-xl)] p-8">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
                  <ShieldCheck size={22} weight="fill" aria-hidden="true" />
                </span>
                <div className="space-y-2">
                  <h2 className="tw-card-title text-[18px] text-[var(--ink)]">
                    Your source code is never stored
                  </h2>
                  <p className="text-[15px] leading-[23px] text-[var(--ink-muted)]">
                    Code submitted for analysis is checked in memory and immediately discarded. Only
                    line counts, structural findings, and your learning history are saved.
                  </p>
                </div>
              </article>
            </ScrollRevealCard>

            <ScrollRevealCard delay={0.06}>
              <article className="tw-card flex h-full items-start gap-4 rounded-[var(--radius-xl)] p-8">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ok-soft)] text-[var(--ok)]">
                  <CheckCircle size={22} weight="fill" aria-hidden="true" />
                </span>
                <div className="space-y-2">
                  <h2 className="tw-card-title text-[18px] text-[var(--ink)]">
                    Private to your account
                  </h2>
                  <p className="text-[15px] leading-[23px] text-[var(--ink-muted)]">
                    Your problems, reflections, and progress stay strictly isolated to your account.
                    Optional AI feedback only runs when you explicitly request it.
                  </p>
                </div>
              </article>
            </ScrollRevealCard>
          </div>
        </section>

        {/* Closing Call to Action */}
        <section className="bg-sky-glow-top px-4 py-20 sm:px-6 lg:px-8 lg:py-28">
          <div className="mx-auto flex max-w-[720px] flex-col items-center gap-7 text-center">
            <h2 className="text-[clamp(2rem,3.6vw,2.75rem)] font-[350] leading-[1.16] text-[var(--ink)] [text-wrap:balance]">
              Stop counting solved problems. Start understanding your progress.
            </h2>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/dashboard"
                prefetch={false}
                className="tw-pill-primary inline-flex h-12 items-center gap-2 px-7 text-[15px]"
              >
                <span>Get started</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
              <Link
                href="/settings#extension-connect-heading"
                prefetch={false}
                className="tw-pill-chip inline-flex h-12 items-center gap-2 px-6 text-[15px]"
              >
                <PuzzlePiece size={17} aria-hidden="true" />
                <span>Get Extension</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Clean minimal footer — zero Design system link */}
      <footer className="px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 text-[13px] leading-[18px] text-[var(--ink-muted)]">
          <p>© 2026 Trackwise</p>
          <div className="flex items-center gap-5">
            <a href="#privacy" className="tw-link-dotted">
              Privacy
            </a>
            <a
              href="https://github.com/jenil-149/Trackwise"
              target="_blank"
              rel="noreferrer"
              className="tw-link-dotted"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
