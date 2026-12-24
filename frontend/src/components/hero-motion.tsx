"use client";

import { ArrowsClockwise, Play, ShieldCheck } from "@phosphor-icons/react";
import { motion, useReducedMotion, useScroll, useSpring } from "motion/react";
import { type ReactNode, useState } from "react";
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
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

export function ScrollRevealCard({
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
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.35, delay, ease: "easeOut" }}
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
    damping: 28,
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

export function HeroAstShowcase() {
  const [analysed, setAnalysed] = useState(true);

  return (
    <div className="relative pb-6">
      <div className="overflow-hidden rounded-[var(--radius-xl)] bg-[var(--surface)] shadow-[var(--shadow-elevated)] transition duration-200 hover:shadow-[0_12px_36px_-8px_rgba(11,87,208,0.16)]">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-chip)]/70 px-6 py-3.5">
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

        <pre className="overflow-x-auto px-6 py-5 font-mono text-[13px] leading-6 text-[var(--ink)]">
          <code>
            {"int subsetMax(vector<int>& w, int W) {\n"}
            {"  vector<int> dp(W + 1, 0);\n"}
            {"  for (int x : w)\n"}
            {"    "}
            <span
              className={
                analysed
                  ? "rounded-full bg-[var(--danger-soft)] px-2 py-0.5 font-semibold text-[var(--danger)]"
                  : undefined
              }
            >
              {"for (int c = x; c <= W; ++c)"}
            </span>
            {analysed ? (
              <span className="ml-2 font-medium text-[var(--link)]">{"<- reverse"}</span>
            ) : null}
            {"\n      dp[c] = max(dp[c], dp[c - x] + x);\n"}
            {"  return dp[W];\n"}
            {"}"}
          </code>
        </pre>

        <div className="bg-[var(--surface-chip)]/45 px-6 py-4 text-[13px]">
          {analysed ? (
            <div className="space-y-1">
              <p className="font-[540] text-[var(--danger)]">
                DP transition bug · Forward loop reuses items (lines 4–5)
              </p>
              <p className="leading-[19px] text-[var(--ink-muted)]">
                Iterating <code>c</code> from <code>x</code> to <code>W</code> reads updated{" "}
                <code>dp[c - x]</code> from the same item, turning 0/1 knapsack into unbounded.
                Checked in memory; raw code is never saved.
              </p>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-[var(--ink-muted)]">
              <ShieldCheck size={17} className="text-[var(--link)]" aria-hidden="true" />
              <span>Ready to inspect your attempt. Source code stays private and unsaved.</span>
            </p>
          )}
        </div>
      </div>

      {analysed ? (
        <div className="tw-card relative z-10 mt-4 bg-[var(--surface-elevated)] px-5 py-4 shadow-[var(--shadow-elevated)] sm:ml-auto sm:mt-[-1.25rem] sm:mr-5 sm:max-w-sm">
          <p className="text-[12px] font-[540] text-[var(--link)]">
            Next in your workout
          </p>
          <p className="mt-1 tw-card-title text-[var(--ink)]">
            0/1 vs. unbounded DP
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--ink-muted)]">
            Picked because repeated state-transition mistakes and low reflection confidence point
            to an open DP gap.
          </p>
        </div>
      ) : null}
    </div>
  );
}
