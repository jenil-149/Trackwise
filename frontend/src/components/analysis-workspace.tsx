"use client";

import {
  Cpu,
  FileCode,
  Play,
  Prohibit,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  WarningCircle,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useId, useState } from "react";
import { LlmFeedbackPanel } from "@/components/llm-feedback-panel";
import { MentorDrawer } from "@/components/mentor-drawer";
import { MistakeStatusBadge, OutcomeBadge, SeverityBadge } from "@/components/status-badge";
import { apiFetch } from "@/lib/api";
import type {
  AnalysisFinding,
  FeedbackLabelItem,
  FeedbackLabelValue,
  FeedbackTargetType,
  SubmissionAnalysis,
  SubmissionAnalysisHistory,
} from "@/types/api";

const MAX_CODE_BYTES = 65_536;

type AnalysisTab = "findings" | "metrics" | "history";

function FeedbackButtons({
  targetType,
  targetId,
  findingKey,
  currentLabel,
  busyKey,
  onSubmit,
}: {
  targetType: FeedbackTargetType;
  targetId: string;
  findingKey: string;
  currentLabel?: FeedbackLabelValue;
  busyKey: string | null;
  onSubmit: (
    targetType: FeedbackTargetType,
    targetId: string,
    findingKey: string,
    label: FeedbackLabelValue,
  ) => void;
}) {
  const key = `${targetType}:${targetId}:${findingKey}`;
  const isBusy = busyKey === key;

  const options: Array<{
    value: FeedbackLabelValue;
    text: string;
    icon: typeof ThumbsUp;
  }> = [
    { value: "useful", text: "Useful", icon: ThumbsUp },
    { value: "incorrect", text: "Incorrect", icon: ThumbsDown },
    { value: "not_applicable", text: "Not applicable", icon: Prohibit },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Feedback rating">
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = currentLabel === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={isBusy}
            aria-pressed={active}
            onClick={() => onSubmit(targetType, targetId, findingKey, opt.value)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              active
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)] hover:text-[var(--text)]"
            } disabled:opacity-50`}
          >
            <Icon size={13} weight={active ? "fill" : "regular"} aria-hidden="true" />
            <span>{opt.text}</span>
          </button>
        );
      })}
    </div>
  );
}

export function AnalysisWorkspace({
  accessToken,
  initialData,
}: {
  accessToken: string;
  initialData: SubmissionAnalysisHistory;
}) {
  const formHeadingId = useId();
  const privacyNoticeId = useId();
  const [sourceCode, setSourceCode] = useState("");
  const [language, setLanguage] = useState(initialData.submission.language || "cpp");
  const [latest, setLatest] = useState<SubmissionAnalysis | null>(initialData.latest);
  const [history, setHistory] = useState<SubmissionAnalysis[]>(initialData.history);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, FeedbackLabelItem>>(() => {
    const initial: Record<string, FeedbackLabelItem> = {};
    for (const item of initialData.feedback) {
      initial[`${item.target_type}:${item.target_id}:${item.finding_key}`] = item;
    }
    return initial;
  });
  const [activeTab, setActiveTab] = useState<AnalysisTab>("findings");
  const [busyAnalysis, setBusyAnalysis] = useState(false);
  const [busyFeedbackKey, setBusyFeedbackKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const encodedBytes = new TextEncoder().encode(sourceCode).length;
  const overByteLimit = encodedBytes > MAX_CODE_BYTES;

  async function handleFileSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setSourceCode(content);
    setErrorMessage(null);
  }

  async function handleRunAnalysis(event: React.FormEvent) {
    event.preventDefault();
    if (!sourceCode.trim()) {
      setErrorMessage("Paste or select source code before running analysis.");
      return;
    }
    if (overByteLimit) {
      setErrorMessage(`Source code exceeds the ${MAX_CODE_BYTES} byte transient cap.`);
      return;
    }

    setBusyAnalysis(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const created = await apiFetch<SubmissionAnalysis>(
        `/api/v1/submissions/${initialData.submission.id}/analyse`,
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            source_code: sourceCode,
            language,
          }),
        },
      );
      setLatest(created);
      setHistory((prev) => [created, ...prev]);
      setActiveTab("findings");
      setStatusMessage("Code check complete. Source code was inspected in memory and discarded.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to analyse submission.");
    } finally {
      setBusyAnalysis(false);
    }
  }

  async function handleFeedback(
    targetType: FeedbackTargetType,
    targetId: string,
    findingKey: string,
    label: FeedbackLabelValue,
  ) {
    const key = `${targetType}:${targetId}:${findingKey}`;
    setBusyFeedbackKey(key);
    setErrorMessage(null);
    try {
      const saved = await apiFetch<FeedbackLabelItem>("/api/v1/feedback", accessToken, {
        method: "POST",
        body: JSON.stringify({
          target_type: targetType,
          target_id: targetId,
          finding_key: findingKey,
          label,
          consent_for_eval: false,
        }),
      });
      setFeedbackMap((prev) => ({ ...prev, [key]: saved }));
      setStatusMessage("Feedback label saved for future offline evaluation.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save feedback.");
    } finally {
      setBusyFeedbackKey(null);
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent, current: AnalysisTab) {
    const order: AnalysisTab[] = ["findings", "metrics", "history"];
    const idx = order.indexOf(current);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveTab(order[(idx + 1) % order.length]);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveTab(order[(idx - 1 + order.length) % order.length]);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section
        aria-labelledby={formHeadingId}
        className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={formHeadingId} className="text-base font-semibold">
              Code inspector
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Check your solution structure for boundary risks, complexity hints, and recurring
              mistakes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <OutcomeBadge outcome={initialData.submission.outcome} />
            <MentorDrawer
              accessToken={accessToken}
              problemId={initialData.submission.problem_id}
              submissionId={initialData.submission.id}
              initialSourceCode={sourceCode}
              initialLanguage={language}
              triggerLabel="AI Mentor"
            />
          </div>
        </div>

        <div
          id={privacyNoticeId}
          className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--ok-border)] bg-[var(--ok-soft)] p-[var(--space-3)] text-[length:var(--text-xs)] text-[var(--text)]"
        >
          <ShieldCheck
            size={16}
            weight="bold"
            className="mt-0.5 shrink-0 text-[var(--ok)]"
            aria-hidden="true"
          />
          <span>
            Privacy notice: Your code is checked in memory and discarded right after analysis. Only
            line counts and findings are saved.
          </span>
        </div>

        <form onSubmit={handleRunAnalysis} aria-labelledby={formHeadingId} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="analysis-language" className="mb-1 block text-xs font-medium">
                Language
              </label>
              <select
                id="analysis-language"
                name="language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 font-mono text-xs text-[var(--text)]"
              >
                <option value="cpp">C++ (full code checks)</option>
                <option value="python">Python (metrics only)</option>
                <option value="java">Java (metrics only)</option>
                <option value="typescript">TypeScript (metrics only)</option>
              </select>
            </div>

            <div>
              <label htmlFor="analysis-file-input" className="mb-1 block text-xs font-medium">
                Load local file (optional)
              </label>
              <input
                id="analysis-file-input"
                type="file"
                accept=".cpp,.cc,.cxx,.hpp,.h,.txt"
                onChange={handleFileSelect}
                className="block w-full text-xs text-[var(--text-muted)] file:mr-2 file:rounded-md file:border file:border-[var(--border)] file:bg-[var(--surface-muted)] file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-[var(--text)]"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="analysis-source-code" className="text-xs font-medium">
                Source code
              </label>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  overByteLimit ? "text-[var(--danger)]" : "text-[var(--text-muted)]"
                }`}
              >
                {encodedBytes} / {MAX_CODE_BYTES} bytes
              </span>
            </div>
            <textarea
              id="analysis-source-code"
              name="source_code"
              rows={14}
              value={sourceCode}
              onChange={(e) => setSourceCode(e.target.value)}
              aria-describedby={privacyNoticeId}
              placeholder={"class Solution {\npublic:\n    // Paste C++ attempt here...\n};"}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 font-mono text-xs leading-relaxed text-[var(--text)]"
            />
          </div>

          <button
            type="submit"
            disabled={busyAnalysis}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
          >
            <Play size={16} weight="bold" aria-hidden="true" />
            <span>{busyAnalysis ? "Checking code..." : "Run code analysis"}</span>
          </button>

          {statusMessage ? (
            <p role="status" aria-live="polite" className="text-xs font-medium text-[var(--ok)]">
              {statusMessage}
            </p>
          ) : null}
          {errorMessage ? (
            <p role="alert" className="text-xs font-medium text-[var(--danger)]">
              {errorMessage}
            </p>
          ) : null}
        </form>
      </section>

      <div className="space-y-6 lg:col-span-7">
        <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs text-[var(--text-muted)]">
          Submission verdict ({initialData.submission.outcome}) is tracked separately from code
          structure findings. Static checks highlight potential risks without executing tests.
        </div>

        {busyAnalysis ? (
          <div className="space-y-2 rounded-xl border border-[var(--border)] p-6 text-center">
            <progress className="h-2 w-48" aria-label="Running code analysis" />
            <p className="text-xs text-[var(--text-muted)]">
              Inspecting code metrics and checking structural patterns...
            </p>
          </div>
        ) : null}

        {!latest && !busyAnalysis ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] p-10 text-center">
            <FileCode size={28} className="text-[var(--text-muted)]" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium">No analysis run yet for this submission</p>
            <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">
              Paste or load your solution code on the left and click Run code analysis to inspect
              metrics, boundary risks, and related mistake history.
            </p>
          </div>
        ) : null}

        {latest ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-mono text-[var(--text-muted)]">
                <span>Analyser: {latest.analyser_version}</span>
                <span>Rules: {latest.rule_set_version}</span>
                <span className="tabular-nums">Lines: {latest.line_count}</span>
                <span className="tabular-nums">
                  Confidence: {Math.round(latest.confidence * 100)}%
                </span>
              </div>
              <FeedbackButtons
                targetType="analysis"
                targetId={latest.id}
                findingKey=""
                currentLabel={feedbackMap[`analysis:${latest.id}:`]?.label}
                busyKey={busyFeedbackKey}
                onSubmit={handleFeedback}
              />
            </div>

            {latest.parse_status !== "parsed" ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--warn-border)] bg-[var(--warn-soft)] p-[var(--space-3)] text-[length:var(--text-xs)] text-[var(--text)]"
              >
                <WarningCircle
                  size={16}
                  weight="bold"
                  className="mt-0.5 shrink-0 text-[var(--warn)]"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-medium">
                    Parse limitation: {latest.parse_status.replaceAll("_", " ")}
                  </p>
                  {latest.limitations.map((lim, i) => (
                    <p key={i} className="text-[var(--text-muted)]">
                      {lim}
                    </p>
                  ))}
                </div>
              </div>
            ) : null}

            {latest.related_historical_mistakes.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold">Related historical mistake patterns</p>
                  <Link href="/mistakes" className="text-xs text-[var(--accent)] hover:underline">
                    View mistake history
                  </Link>
                </div>
                <ul className="space-y-1.5">
                  {latest.related_historical_mistakes.map((mistake) => (
                    <li
                      key={mistake.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium">
                        {mistake.pattern_label ?? mistake.pattern_code}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          {mistake.distinct_submission_count} submissions
                        </span>
                        <MistakeStatusBadge status={mistake.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="border-b border-[var(--border)]">
              <div role="tablist" aria-label="Analysis views" className="flex gap-4 overflow-x-auto">
                {(
                  [
                    { id: "findings", label: `Findings (${latest.findings.length})` },
                    { id: "metrics", label: "AST Metrics" },
                    { id: "history", label: `Versions (${history.length})` },
                  ] as const
                ).map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, tab.id)}
                      className={`relative shrink-0 pb-2.5 text-xs font-medium transition ${
                        selected
                          ? "border-b-2 border-[var(--accent)] text-[var(--accent)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              role="tabpanel"
              aria-labelledby="tab-findings"
              hidden={activeTab !== "findings"}
              tabIndex={activeTab === "findings" ? 0 : undefined}
              className="space-y-3"
            >
              {latest.findings.length === 0 ? (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4 text-xs text-[var(--text-muted)]">
                  No structural risk flags triggered for this code snippet. Static checks cannot
                  verify runtime outputs or unseen test cases.
                </div>
              ) : (
                latest.findings.map((finding: AnalysisFinding) => (
                  <article
                    key={finding.finding_key}
                    className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={finding.severity} />
                        <span className="font-mono text-xs font-semibold text-[var(--text)]">
                          {finding.pattern_code}
                        </span>
                        {finding.line_start ? (
                          <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                            L{finding.line_start}
                            {finding.line_end && finding.line_end !== finding.line_start
                              ? `-${finding.line_end}`
                              : ""}
                          </span>
                        ) : null}
                      </div>
                      <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                        {Math.round(finding.confidence * 100)}% conf
                      </span>
                    </div>

                    <dl className="space-y-2 text-xs">
                      <div>
                        <dt className="font-semibold text-[var(--text)]">Observed fact</dt>
                        <dd className="mt-0.5 text-[var(--text)]">{finding.observed_evidence}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text)]">Possible risk</dt>
                        <dd className="mt-0.5 text-[var(--text-muted)]">
                          {finding.inferred_risk}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-muted)]">Uncertainty</dt>
                        <dd className="mt-0.5 text-[var(--text-muted)]">
                          {finding.uncertainty_note}
                        </dd>
                      </div>
                    </dl>

                    <div className="border-t border-[var(--border)] pt-2.5">
                      <FeedbackButtons
                        targetType="finding"
                        targetId={latest.id}
                        findingKey={finding.finding_key}
                        currentLabel={
                          feedbackMap[`finding:${latest.id}:${finding.finding_key}`]?.label
                        }
                        busyKey={busyFeedbackKey}
                        onSubmit={handleFeedback}
                      />
                    </div>
                  </article>
                ))
              )}
            </div>

            <div
              role="tabpanel"
              aria-labelledby="tab-metrics"
              hidden={activeTab !== "metrics"}
              tabIndex={activeTab === "metrics" ? 0 : undefined}
              className="space-y-3"
            >
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  ["Functions", latest.features.function_count],
                  ["Max function lines", latest.features.max_function_lines],
                  ["Total loops", latest.features.loop_count],
                  ["Max loop depth", latest.features.max_loop_depth],
                  ["Max branch depth", latest.features.max_branch_depth],
                  ["Nested scan spots", latest.features.nested_scan_count],
                  ["Subscripts", latest.features.subscript_access_count],
                  ["Code lines", latest.features.code_lines],
                  ["Comment lines", latest.features.comment_lines],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3"
                  >
                    <dt className="text-[11px] text-[var(--text-muted)]">{label}</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--text)]">
                      {val}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs">
                <Cpu size={14} className="mr-1.5 inline text-[var(--text-muted)]" aria-hidden="true" />
                <span className="font-mono text-[var(--text-muted)]">
                  SHA-256: {latest.code_sha256.slice(0, 16)}... ({latest.code_bytes} bytes)
                </span>
              </div>
            </div>

            <div
              role="tabpanel"
              aria-labelledby="tab-history"
              hidden={activeTab !== "history"}
              tabIndex={activeTab === "history" ? 0 : undefined}
              className="space-y-2"
            >
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                {history.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                    <div>
                      <p className="font-mono font-medium">
                        {item.analyser_version} · {item.rule_set_version}
                      </p>
                      <p className="mt-0.5 font-mono text-[var(--text-muted)]">
                        {item.findings.length} finding(s) · sha256:{item.code_sha256.slice(0, 10)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLatest(item);
                        setActiveTab("findings");
                      }}
                      className="rounded-md border border-[var(--border)] px-2.5 py-1 font-medium hover:bg-[var(--surface-muted)]"
                    >
                      Inspect
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </>
        ) : null}
        </section>

        <LlmFeedbackPanel
          accessToken={accessToken}
          submissionId={initialData.submission.id}
          latestAnalysis={latest}
          sourceCode={sourceCode}
          llmEnabled={Boolean(initialData.llm_enabled)}
          initialItems={initialData.llm_feedback ?? []}
          feedbackMap={feedbackMap}
          busyFeedbackKey={busyFeedbackKey}
          onFeedback={handleFeedback}
        />
      </div>
    </div>
  );
}
