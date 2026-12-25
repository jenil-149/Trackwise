"use client";

import { ArrowsClockwise, Play, ShieldCheck, Sparkle } from "@phosphor-icons/react";
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { type ReactNode, useRef, useState } from "react";
import { OutcomeBadge } from "@/components/status-badge";

export function MotionReveal({
  children,
  delay = 0,
}: {
  children: ReactNode;
  delay?: number;
}) {
  const reduced = useReducedMotion();
  if (reduced) {
    return <>{children}</>;
  }
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export function ScrollRevealCard({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  if (reduced) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.42, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export function ScrollProgressRule() {
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  if (reduced) {
    return null;
  }

  return (
    <motion.div
      aria-hidden="true"
      className="fixed inset-x-0 top-0 z-50 h-0.5 origin-left bg-[var(--link)]"
      style={{ scaleX }}
    />
  );
}

export function HeroParallaxStage({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: wrapperRef,
    offset: ["start start", "end start"],
  });
  const y = useTransform(scrollYProgress, [0, 1], [0, -34]);
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.965]);

  if (reduced) {
    return <div>{children}</div>;
  }

  return (
    <div ref={wrapperRef}>
      <motion.div style={{ y, scale }} className="will-change-transform">
        {children}
      </motion.div>
    </div>
  );
}

const CODE_LINES = [
  { num: 1, text: "int subsetMax(vector<int>& w, int W) {", flagged: false },
  { num: 2, text: "  vector<int> dp(W + 1, 0);", flagged: false },
  { num: 3, text: "  for (int x : w)", flagged: false },
  { num: 4, text: "    for (int c = x; c <= W; ++c)", flagged: true },
  { num: 5, text: "      dp[c] = max(dp[c], dp[c - x] + x);", flagged: false },
  { num: 6, text: "  return dp[W];", flagged: false },
  { num: 7, text: "}", flagged: false },
];

export function HeroAstShowcase() {
  const [analysed, setAnalysed] = useState(true);
  const reduced = useReducedMotion();

  const calloutContent = (
    <>
      <p className="flex items-center gap-1.5 text-[12px] font-[540] text-[var(--link)]">
        <Sparkle size={14} weight="fill" aria-hidden="true" />
        <span>Next in your workout</span>
      </p>
      <p className="mt-1 tw-card-title text-[var(--ink)]">0/1 vs. unbounded DP</p>
      <p className="mt-1 text-[13px] leading-[18px] text-[var(--ink-muted)]">
        Picked because repeated state-transition mistakes and low reflection confidence point to an
        open DP gap.
      </p>
    </>
  );
  const calloutClass =
    "tw-card relative z-10 mt-4 bg-[var(--surface-elevated)] px-5 py-4 shadow-[var(--shadow-elevated)] sm:ml-auto sm:mr-6 sm:mt-[-1.5rem] sm:max-w-[340px]";

  return (
    <div className="relative mx-auto max-w-[820px]">
      <div className="overflow-hidden rounded-[var(--radius-xl)] bg-[var(--surface)] shadow-[var(--shadow-elevated)] transition duration-200 hover:shadow-[0_14px_40px_-10px_rgba(11,87,208,0.18)]">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-chip)]/70 px-5 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-[13px] font-medium text-[var(--ink-muted)]">
              solution.cpp
            </span>
            <OutcomeBadge outcome="Wrong Answer" />
          </div>
          <button
            type="button"
            onClick={() => setAnalysed((prev) => !prev)}
            className="tw-pill-chip inline-flex min-h-[36px] items-center gap-1.5 bg-[var(--surface)] px-4 py-1.5 text-[13px] shadow-[var(--shadow-card)]"
          >
            {analysed ? (
              <>
                <ArrowsClockwise size={14} aria-hidden="true" />
                <span>Replay</span>
              </>
            ) : (
              <>
                <Play size={14} weight="fill" className="text-[var(--link)]" aria-hidden="true" />
                <span>Check code</span>
              </>
            )}
          </button>
        </div>

        <pre className="overflow-x-auto px-5 py-4 font-mono text-[13px] leading-[1.55] text-[var(--ink)] sm:px-6">
          <code>
            {CODE_LINES.map((line) => (
              <span
                key={line.num}
                className={`flex items-baseline gap-4 rounded-full px-2.5 py-0.5 transition-colors duration-200 ${
                  analysed && line.flagged ? "bg-[var(--danger-soft)]" : ""
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-4 shrink-0 select-none text-right text-[12px] tabular-nums text-[var(--ink-quiet)]"
                >
                  {line.num}
                </span>
                <span className="whitespace-pre">
                  <span
                    className={
                      analysed && line.flagged ? "font-semibold text-[var(--danger)]" : undefined
                    }
                  >
                    {line.text}
                  </span>
                  {analysed && line.flagged ? (
                    <span className="ml-3 font-medium text-[var(--link)]">{"<- reverse loop"}</span>
                  ) : null}
                </span>
              </span>
            ))}
          </code>
        </pre>

        <div className="bg-[var(--surface-chip)]/45 px-5 py-3.5 text-[13px] sm:px-6">
          {analysed ? (
            <div className="space-y-1">
              <p className="font-[540] text-[var(--danger)]">
                DP transition bug · Forward loop reuses items (lines 4 to 5)
              </p>
              <p className="max-w-[68ch] leading-[20px] text-[var(--ink-muted)]">
                Iterating <code>c</code> from <code>x</code> to <code>W</code> reads updated{" "}
                <code>dp[c - x]</code> from the same item, turning 0/1 knapsack into unbounded.
                Checked in memory; raw code is never saved.
              </p>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-[var(--ink-muted)]">
              <ShieldCheck size={17} className="shrink-0 text-[var(--link)]" aria-hidden="true" />
              <span>Ready to inspect your attempt. Source code stays private and unsaved.</span>
            </p>
          )}
        </div>
      </div>

      {analysed ? (
        reduced ? (
          <div className={calloutClass}>{calloutContent}</div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            className={calloutClass}
          >
            {calloutContent}
          </motion.div>
        )
      ) : null}
    </div>
  );
}
