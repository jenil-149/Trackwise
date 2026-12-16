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
      className="fixed inset-x-0 top-0 z-50 h-0.5 origin-left bg-[var(--accent)]"
      style={{ scaleX }}
    />
  );
}

export function HeroAstShowcase() {
  const [analysed, setAnalysed] = useState(true);

  return (
    <div className="relative pb-8">
      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)] px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]">
              solution.cpp
            </span>
            <OutcomeBadge outcome="Wrong Answer" />
          </div>
          <button
            type="button"
            onClick={() => setAnalysed((prev) => !prev)}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)]"
          >
            {analysed ? (
              <>
                <ArrowsClockwise size={14} aria-hidden="true" />
                <span>Replay</span>
              </>
            ) : (
              <>
                <Play size={14} weight="fill" aria-hidden="true" />
                <span>Check code</span>
              </>
            )}
          </button>
        </div>

        <pre className="overflow-x-auto px-4 py-4 font-mono text-[length:var(--text-xs)] leading-6 text-[var(--text)]">
          <code>
            {"int countPairs(vector<int>& nums, int target) {\n"}
            {"  for (int i = 0; "}
            <span
              className={
                analysed
                  ? "rounded bg-[var(--danger-soft)] px-1.5 py-0.5 font-semibold text-[var(--danger)]"
                  : undefined
              }
            >
              {"i <= nums.size()"}
            </span>
            {analysed ? (
              <span className="ml-2 font-medium text-[var(--info)]">{"<- use <"}</span>
            ) : null}
            {"; ++i) {\n"}
            {"    if (find(nums.begin(), nums.end(), target - nums[i]) != nums.end()) return i;\n"}
            {"  }\n"}
            {"  return -1;\n"}
            {"}"}
          </code>
        </pre>

        <div className="border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-[length:var(--text-xs)]">
          {analysed ? (
            <div className="space-y-1">
              <p className="font-semibold text-[var(--danger)]">
                Boundary issue detected · Off-by-one loop condition (lines 2–5)
              </p>
              <p className="text-[var(--info)]">
                Loop checks <code>&lt;= nums.size()</code> and performs a linear scan inside the
                loop. Checked in memory; raw code is never saved.
              </p>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-[var(--text-muted)]">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Ready to inspect your attempt. Source code stays private and unsaved.</span>
            </p>
          )}
        </div>
      </div>

      {analysed ? (
        <div className="mt-4 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-4 shadow-md sm:ml-auto sm:mt-[-1.5rem] sm:mr-3 sm:max-w-sm">
          <p className="text-[length:var(--text-xs)] font-semibold uppercase tracking-wide text-[var(--accent)]">
            Next in your workout
          </p>
          <p className="mt-1 text-[length:var(--text-base)] font-semibold text-[var(--text)]">
            Targeted boundary practice
          </p>
          <p className="mt-1 text-[length:var(--text-xs)] text-[var(--text-muted)]">
            Picked because repeated loop-bound mistakes and reflection confidence point to an open
            concept gap.
          </p>
        </div>
      ) : null}
    </div>
  );
}
