"use client";

import {
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "motion/react";
import { useRef, useState } from "react";
import { HowItWorksStage, WORKFLOW_STEPS } from "@/components/how-it-works-stage";

export function HowItWorksScroll() {
  const sectionRef = useRef<HTMLElement>(null);
  const stepRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const reduced = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start 30%", "end 70%"],
  });

  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  // Gentle vertical counter-drift for the foreground header/accent while the background stays static
  const backdropScale = useTransform(scrollYProgress, [0, 0.5, 1], [0.96, 1.04, 0.98]);

  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    if (reduced) return;
    const clamped = Math.max(0, Math.min(0.999, latest));
    const nextIndex = Math.floor(clamped * WORKFLOW_STEPS.length);
    setActiveIndex((prev) => (prev === nextIndex ? prev : nextIndex));
  });

  function jumpToStep(index: number) {
    setActiveIndex(index);
    const target = stepRefs.current[index];
    if (target && typeof window !== "undefined" && window.innerWidth >= 1024) {
      target.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "center",
      });
    }
  }

  const activeStep = WORKFLOW_STEPS[activeIndex] ?? WORKFLOW_STEPS[0];

  return (
    <section
      id="how-it-works"
      ref={sectionRef}
      aria-labelledby="how-it-works-heading"
      className="relative isolate py-20 lg:py-0"
    >
      {/* Static pinned atmospheric background — stays anchored while content scrolls past */}
      <div
        aria-hidden="true"
        className="pointer-events-none hidden lg:sticky lg:top-0 lg:block lg:h-[100dvh] lg:-mb-[100dvh] lg:overflow-hidden"
      >
        <div className="tw-canvas-grid absolute inset-0 opacity-65" />
        <motion.div
          style={reduced ? undefined : { scale: backdropScale }}
          className="absolute left-1/2 top-1/2 h-[640px] w-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,var(--glow)_0%,var(--glow-mid)_48%,transparent_76%)] will-change-transform"
        />
      </div>

      {/* Subtle mobile/tablet glow */}
      <div
        aria-hidden="true"
        className="bg-sky-glow-top pointer-events-none absolute inset-0 -z-10 lg:hidden"
      />

      <div className="relative z-10 mx-auto max-w-[1120px] px-4 sm:px-6 lg:px-8 lg:py-24">
        <div className="max-w-xl space-y-3 lg:mb-14">
          <h2 id="how-it-works-heading" className="tw-heading text-[var(--ink)]">
            How Trackwise works
          </h2>
          <p className="text-[16px] leading-[24px] text-[var(--ink-muted)]">
            Scroll through each stage to see how a single submission becomes an evidence-backed
            daily workout.
          </p>
        </div>

        {/* Mobile & tablet interactive stepper */}
        <div className="mt-8 space-y-6 lg:hidden">
          <div
            role="tablist"
            aria-label="How Trackwise works steps"
            className="flex gap-1.5 overflow-x-auto pb-1"
          >
            {WORKFLOW_STEPS.map((step, index) => {
              const selected = index === activeIndex;
              return (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveIndex(index)}
                  className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-[500] transition ${
                    selected
                      ? "bg-[var(--primary)] text-[var(--on-primary)]"
                      : "bg-[var(--surface-chip)] text-[var(--ink-black)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  <span className="font-mono text-[12px] tabular-nums">{step.number}</span>
                  <span>{step.label}</span>
                </button>
              );
            })}
          </div>

          <div className="tw-card space-y-4 rounded-[var(--radius-xl)] p-5 sm:p-6">
            <div className="space-y-1">
              <p className="font-mono text-[12px] font-medium tabular-nums text-[var(--link)]">
                Step {activeStep.number} of 0{WORKFLOW_STEPS.length} · {activeStep.label}
              </p>
              <h3 className="tw-card-title text-[18px] text-[var(--ink)]">{activeStep.title}</h3>
              <p className="text-[14px] leading-[21px] text-[var(--ink-muted)]">
                {activeStep.description}
              </p>
            </div>
            <HowItWorksStage activeIndex={activeIndex} />
          </div>
        </div>

        {/* Desktop scrollytelling: moving narrative on left, pinned live stage on right */}
        <div className="hidden lg:grid lg:grid-cols-12 lg:items-start lg:gap-12">
          <ol className="space-y-6 lg:col-span-5">
            {WORKFLOW_STEPS.map((step, index) => {
              const active = index === activeIndex;
              return (
                <li
                  key={step.id}
                  className="flex min-h-[46vh] items-center first:min-h-[38vh] last:min-h-[44vh]"
                >
                  <button
                    ref={(el) => {
                      stepRefs.current[index] = el;
                    }}
                    type="button"
                    onClick={() => jumpToStep(index)}
                    aria-current={active ? "step" : undefined}
                    className={`w-full rounded-[var(--radius-lg)] p-7 text-left transition duration-300 ${
                      active
                        ? "bg-[var(--surface)] opacity-100 shadow-[var(--shadow-elevated)]"
                        : "bg-transparent opacity-60 hover:bg-[var(--surface)]/60 hover:opacity-95"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full font-mono text-[12px] font-medium tabular-nums transition-colors ${
                          active
                            ? "bg-[var(--primary)] text-[var(--on-primary)]"
                            : "bg-[var(--surface-chip)] text-[var(--ink-muted)]"
                        }`}
                      >
                        {step.number}
                      </span>
                      <span
                        className={`text-[13px] font-[500] ${
                          active ? "text-[var(--link)]" : "text-[var(--ink-muted)]"
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>

                    <h3 className="mt-4 text-[22px] font-[400] leading-[28px] text-[var(--ink)]">
                      {step.title}
                    </h3>
                    <p className="mt-2.5 text-[15px] leading-[23px] text-[var(--ink-muted)]">
                      {step.description}
                    </p>
                    <p className="mt-4 font-mono text-[12px] text-[var(--ink-quiet)]">
                      {step.signal}
                    </p>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="lg:sticky lg:top-28 lg:col-span-7">
            <div className="tw-card rounded-[var(--radius-xl)] bg-[var(--surface)]/95 p-8 shadow-[var(--shadow-elevated)] backdrop-blur-sm">
              <div className="space-y-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-mono text-[12px] font-medium tabular-nums text-[var(--link)]">
                        Stage {activeStep.number} / 0{WORKFLOW_STEPS.length}
                      </p>
                      <p className="mt-1 tw-card-title text-[18px] text-[var(--ink)]">
                        {activeStep.label}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5" aria-label="Jump to stage">
                      {WORKFLOW_STEPS.map((step, index) => (
                        <button
                          key={step.id}
                          type="button"
                          onClick={() => jumpToStep(index)}
                          aria-label={`View step ${step.number}: ${step.label}`}
                          aria-pressed={index === activeIndex}
                          className={`h-2.5 rounded-full transition-all duration-200 ${
                            index === activeIndex
                              ? "w-7 bg-[var(--link)]"
                              : "w-2.5 bg-[var(--surface-hover)] hover:bg-[var(--ink-icon)]"
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Pill-shaped scroll-driven progress rail inside the card padding */}
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-chip)]">
                    <motion.div
                      aria-hidden="true"
                      className="h-full origin-left rounded-full bg-[var(--link)]"
                      style={
                        reduced
                          ? {
                              transform: `scaleX(${(activeIndex + 1) / WORKFLOW_STEPS.length})`,
                            }
                          : { scaleX: smoothProgress }
                      }
                    />
                  </div>
                </div>

                <HowItWorksStage activeIndex={activeIndex} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
