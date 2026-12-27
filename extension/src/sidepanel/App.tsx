import {
  ArrowClockwise,
  Code,
  GearSix,
  Key,
  Lightbulb,
  SignOut,
  Target,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseLeetCodeTabUrl } from "../shared/problem";
import { logSyncStage } from "../shared/submissions";
import type {
  ConversationTurn,
  EditorExtractResult,
  ExtensionConfig,
  MentorTurnResponse,
  PageMetaResult,
  ProblemDetail,
  ReadinessOverviewResponse,
  StoredAuthSession,
  SubmissionAnalysisResponse,
  SubmissionSyncState,
} from "../shared/types";
import {
  analyseExtensionCode,
  ExtensionApiError,
  requestMentorCodeReview,
  requestMentorHint,
  resolveProblemBySlug,
  submitExtensionExplanation,
} from "./lib/api";
import {
  claimPairingCode,
  getValidAccessToken,
  signInWithEmailPassword,
  signOutExtension,
} from "./lib/auth";
import {
  clearProblemSession,
  DEFAULT_PRODUCTION_API_URL,
  loadExtensionConfig,
  loadHintLevel,
  loadProblemSession,
  loadStoredSession,
  persistHintLevel,
  resetExtensionConfig,
  saveExtensionConfig,
  saveProblemSession,
} from "./lib/storage";

type WorkspaceTab = "hint" | "analyse" | "explain";
type AuthMode = "pairing" | "password";

function renderInlineText(text: string) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="sp-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderConciseHint(hint: string) {
  const lines = hint
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const nodes: React.ReactNode[] = [];
  let listItems: string[] = [];
  let listOrdered = false;

  const flushList = (keySuffix: number) => {
    if (listItems.length === 0) return;
    if (listOrdered) {
      nodes.push(
        <ol key={`ol-${keySuffix}`} className="sp-hint-list">
          {listItems.map((item, idx) => (
            <li key={`${idx}-${item.slice(0, 24)}`}>{renderInlineText(item)}</li>
          ))}
        </ol>,
      );
    } else {
      nodes.push(
        <ul key={`ul-${keySuffix}`} className="sp-hint-list">
          {listItems.map((item, idx) => (
            <li key={`${idx}-${item.slice(0, 24)}`}>{renderInlineText(item)}</li>
          ))}
        </ul>,
      );
    }
    listItems = [];
  };

  lines.forEach((line, idx) => {
    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    const orderedMatch = line.match(/^\d+[.)]\s+(.*)$/);
    if (bulletMatch) {
      if (listItems.length > 0 && listOrdered) flushList(idx);
      listOrdered = false;
      listItems.push(bulletMatch[1]);
    } else if (orderedMatch) {
      if (listItems.length > 0 && !listOrdered) flushList(idx);
      listOrdered = true;
      listItems.push(orderedMatch[1]);
    } else {
      flushList(idx);
      nodes.push(<p key={`p-${idx}`}>{renderInlineText(line)}</p>);
    }
  });
  flushList(lines.length);

  return <div className="sp-hint-body">{nodes}</div>;
}

async function fetchActiveTabMeta(): Promise<PageMetaResult> {
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: "TRACKWISE_SW_GET_ACTIVE_PROBLEM",
      })) as { ok: boolean; meta?: PageMetaResult };
      if (resp?.ok && resp.meta) {
        return resp.meta;
      }
    } catch {
      // Fallback below when testing outside Chrome SW
    }
  }
  return parseLeetCodeTabUrl(undefined);
}

async function extractCodeOnExplicitAction(): Promise<EditorExtractResult> {
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      return (await chrome.runtime.sendMessage({
        type: "TRACKWISE_SW_EXTRACT_EDITOR",
      })) as EditorExtractResult;
    } catch {
      return { ok: false, code: "", language: "cpp", reason: "bridge_unavailable" };
    }
  }
  return { ok: false, code: "", language: "cpp", reason: "chrome_unavailable" };
}

function buildAnalysisSummary(analysis: SubmissionAnalysisResponse) {
  const f = analysis.features;
  const progressParts: string[] = [];
  if (analysis.parse_status === "unsupported_language") {
    progressParts.push(`${analysis.language.toUpperCase()} snippet captured (${analysis.line_count} lines).`);
  } else {
    if (f.function_count > 0) {
      progressParts.push(`${f.function_count} function${f.function_count === 1 ? "" : "s"} parsed`);
    }
    if ((f.loop_count ?? 0) > 0) {
      progressParts.push(`${f.loop_count} loop${f.loop_count === 1 ? "" : "s"} (max depth ${f.max_loop_depth})`);
    } else if (f.max_loop_depth > 0) {
      progressParts.push(`loop depth ${f.max_loop_depth}`);
    }
    if (f.recursive_functions && f.recursive_functions.length > 0) {
      progressParts.push(
        f.has_recursion_base_case_guard
          ? `recursion with base case (${f.recursive_functions[0]})`
          : `recursion detected (${f.recursive_functions[0]})`,
      );
    }
    if (progressParts.length === 0) {
      progressParts.push(`${analysis.line_count} lines parsed (${analysis.language})`);
    }
  }

  const issueCodes = new Set([
    "syntax_parse_issue",
    "loop_progress_missing",
    "missing_return_statement",
    "off_by_one",
    "recursion_base_case",
  ]);
  const issues = analysis.findings.filter(
    (item) => item.severity === "high" || issueCodes.has(item.pattern_code),
  );
  const improvements = analysis.findings.filter((item) => !issues.includes(item));

  let nextStep = "Trace your approach on empty, single-element, and duplicate-value inputs before submitting.";
  if (analysis.parse_status === "unsupported_language") {
    nextStep =
      "Deterministic AST checks currently run for C++. Use Get Hint with 'Include editor code' for targeted review in this language.";
  } else if (issues.some((i) => i.pattern_code === "syntax_parse_issue")) {
    const first = issues.find((i) => i.pattern_code === "syntax_parse_issue")!;
    nextStep = `Close or complete syntax near line ${first.line_start ?? 1}, then re-analyse to inspect control flow below it.`;
  } else if (issues.some((i) => i.pattern_code === "loop_progress_missing")) {
    nextStep = "Update the loop pointer or state variable in every branch so the search space strictly shrinks.";
  } else if (issues.some((i) => i.pattern_code === "missing_return_statement")) {
    nextStep = "Add the fallback return path after your main loop or conditional branches.";
  } else if (improvements.some((i) => i.pattern_code === "incomplete_function_body")) {
    nextStep = "Outline your data structure and loop invariant inside the function body, then re-analyse.";
  } else if (improvements.some((i) => i.pattern_code === "inefficient_lookup")) {
    nextStep = "Check whether a hash map/set, sorting, or two-pointer scan can eliminate the nested lookup.";
  } else if (issues.length > 0) {
    nextStep = issues[0].uncertainty_note;
  }

  const consider: string[] = [];
  if (f.max_loop_depth >= 1) consider.push("empty input & bounds");
  if ((f.nested_scan_count ?? 0) > 0) consider.push("time complexity trade-offs");
  consider.push("duplicate elements");

  return {
    progress: progressParts.join(" · "),
    issues,
    improvements,
    nextStep,
    consider: Array.from(new Set(consider)).slice(0, 3).join(", "),
  };
}

export function App() {
  const [config, setConfig] = useState<ExtensionConfig>({
    apiBaseUrl: DEFAULT_PRODUCTION_API_URL,
    supabaseUrl: "",
    supabasePublishableKey: "",
  });
  const [session, setSession] = useState<StoredAuthSession | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Auth form states
  const [authMode, setAuthMode] = useState<AuthMode>("pairing");
  const [pairingInput, setPairingInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Active LeetCode problem metadata (read WITHOUT code capture)
  const [pageMeta, setPageMeta] = useState<PageMetaResult>({
    slug: null,
    title: null,
    url: null,
    supported: false,
  });
  const [manualSlug, setManualSlug] = useState("");
  const [resolvedProblem, setResolvedProblem] = useState<ProblemDetail | null>(null);
  const [resolveBusy, setResolveBusy] = useState(false);

  // Shared editor buffer (ONLY populated by explicit Read Editor button or manual paste)
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("hint");
  const [manualCode, setManualCode] = useState("");
  const [editorLanguage, setEditorLanguage] = useState("cpp");
  const [extractStatus, setExtractStatus] = useState<string | null>(null);

  // Hint tab state (per-problem conversation history stored in chrome.storage.session)
  const [mentorSessionId, setMentorSessionId] = useState<string | null>(null);
  const [hintLevel, setHintLevel] = useState<number>(1);
  const [hintQuestion, setHintQuestion] = useState("");
  const [includeCodeForHint, setIncludeCodeForHint] = useState(false);
  const [conversationTurns, setConversationTurns] = useState<ConversationTurn[]>([]);

  // Analyse tab state
  const [submissionOutcome, setSubmissionOutcome] = useState("Wrong Answer");
  const [analysisResult, setAnalysisResult] = useState<SubmissionAnalysisResponse | null>(null);

  // Explain tab state
  const [approachSummary, setApproachSummary] = useState("");
  const [correctnessInvariant, setCorrectnessInvariant] = useState("");
  const [timeComplexity, setTimeComplexity] = useState("");
  const [spaceComplexity, setSpaceComplexity] = useState("");
  const [edgeCasesText, setEdgeCasesText] = useState("");
  const [commNotes, setCommNotes] = useState("");
  const [includeCodeForExplain, setIncludeCodeForExplain] = useState(false);
  const [readinessResult, setReadinessResult] = useState<ReadinessOverviewResponse | null>(null);

  const prevSlugRef = useRef<string | null>(null);
  const slugLoadTokenRef = useRef(0);
  const problemCacheRef = useRef<Map<string, ProblemDetail>>(new Map());
  const [syncState, setSyncState] = useState<SubmissionSyncState>({
    status: "idle",
    lastSynced: null,
    pendingCount: 0,
    error: null,
  });
  const [syncBusy, setSyncBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const applyActiveMeta = useCallback(async (nextMeta: PageMetaResult) => {
    setPageMeta(nextMeta);
    const nextSlug = nextMeta.slug ?? null;
    if (nextSlug === prevSlugRef.current) {
      return;
    }
    prevSlugRef.current = nextSlug;
    const reqToken = ++slugLoadTokenRef.current;

    setManualSlug(nextSlug ?? "");
    setResolvedProblem(nextSlug ? (problemCacheRef.current.get(nextSlug) ?? null) : null);
    setReadinessResult(null);
    setActionError(null);
    setExtractStatus(null);
    setManualCode(""); // Never carry raw source code across problems.
    setHintQuestion("");
    setIncludeCodeForHint(false);
    setIncludeCodeForExplain(false);
    setSubmissionOutcome("Wrong Answer");

    if (!nextSlug) {
      setMentorSessionId(null);
      setConversationTurns([]);
      setAnalysisResult(null);
      setHintLevel(1);
      return;
    }

    const [savedSession, savedLevel] = await Promise.all([
      loadProblemSession(nextSlug),
      loadHintLevel(nextSlug),
    ]);
    if (slugLoadTokenRef.current !== reqToken) return;

    setMentorSessionId(savedSession?.sessionId ?? null);
    setConversationTurns(savedSession?.turns ?? []);
    setAnalysisResult(savedSession?.lastAnalysis ?? null);
    setHintLevel(savedSession?.hintLevel ?? savedLevel ?? 1);
  }, []);

  const refreshActiveTab = useCallback(async () => {
    const meta = await fetchActiveTabMeta();
    await applyActiveMeta(meta);
  }, [applyActiveMeta]);

  useEffect(() => {
    (async () => {
      const [cfg, storedSess] = await Promise.all([loadExtensionConfig(), loadStoredSession()]);
      setConfig(cfg);
      setSession(storedSess);
      await refreshActiveTab();
      if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
        try {
          const resp = (await chrome.runtime.sendMessage({
            type: "TRACKWISE_SW_GET_SYNC_STATE",
          })) as { ok?: boolean; state?: SubmissionSyncState };
          if (resp?.ok && resp.state) {
            setSyncState(resp.state);
          }
        } catch {
          // Ignore when outside SW context
        }
      }
    })();

    const handleRuntimeMessage = (message: unknown) => {
      if (!message || typeof message !== "object") return;
      const msg = message as {
        type?: string;
        meta?: PageMetaResult;
        state?: SubmissionSyncState;
      };
      if (msg.type === "TRACKWISE_SP_ACTIVE_TAB_UPDATED" && msg.meta) {
        void applyActiveMeta(msg.meta);
      }
      if (msg.type === "TRACKWISE_SP_SUBMISSION_SYNCED" && msg.state) {
        setSyncState(msg.state);
      }
    };

    const handleWindowFocus = () => {
      void refreshActiveTab();
    };

    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage?.addListener) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }
    window.addEventListener("focus", handleWindowFocus);
    return () => {
      if (typeof chrome !== "undefined" && chrome.runtime?.onMessage?.removeListener) {
        chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
      }
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [applyActiveMeta, refreshActiveTab]);

  async function requireProblem(accessToken: string): Promise<ProblemDetail> {
    const slug = (pageMeta.slug || manualSlug).trim().toLowerCase();
    if (!slug) {
      throw new Error("Open a LeetCode problem or enter a problem slug (e.g. two-sum).");
    }
    if (resolvedProblem && resolvedProblem.slug === slug) {
      return resolvedProblem;
    }
    setResolveBusy(true);
    try {
      const prob = await resolveProblemBySlug(config.apiBaseUrl, accessToken, slug, pageMeta.title);
      problemCacheRef.current.set(slug, prob);
      setResolvedProblem(prob);
      return prob;
    } finally {
      setResolveBusy(false);
    }
  }

  function formatExtractFailure(reason: string | undefined): string {
    switch (reason) {
      case "editor_model_not_ready":
        return "LeetCode editor is still initializing — wait a moment or paste your solution below.";
      case "unsupported_tab":
      case "unsupported_origin":
        return "Open a LeetCode problem tab (leetcode.com/problems/...) or paste your solution below.";
      case "editor_empty":
        return "Editor buffer is empty — write or paste your solution below.";
      default:
        return "Could not detect an active editor automatically — paste your solution below.";
    }
  }

  async function resolveExplicitSourceCode(): Promise<{ code: string; language: string }> {
    const extracted = await extractCodeOnExplicitAction();
    if (extracted.ok && extracted.code.trim()) {
      setManualCode(extracted.code);
      setEditorLanguage(extracted.language);
      setExtractStatus(
        `Read ${extracted.code.length} chars (${extracted.language}) from LeetCode editor.`,
      );
      return { code: extracted.code, language: extracted.language };
    }
    if (manualCode.trim()) {
      setExtractStatus("Using manual code buffer.");
      return { code: manualCode, language: editorLanguage };
    }
    const msg = formatExtractFailure(extracted.reason);
    setExtractStatus(msg);
    throw new Error(msg);
  }

  async function handleReadEditorClick() {
    setActionError(null);
    const extracted = await extractCodeOnExplicitAction();
    if (extracted.ok && extracted.code.trim()) {
      setManualCode(extracted.code);
      setEditorLanguage(extracted.language);
      setExtractStatus(`Loaded ${extracted.code.length} chars (${extracted.language}).`);
    } else {
      setExtractStatus(formatExtractFailure(extracted.reason));
    }
  }

  async function handleSignInSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const sess =
        authMode === "pairing"
          ? await claimPairingCode(config, pairingInput)
          : await signInWithEmailPassword(config, emailInput, passwordInput);
      setSession(sess);
      setPairingInput("");
      setPasswordInput("");
      if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
        try {
          const retryResp = (await chrome.runtime.sendMessage({
            type: "TRACKWISE_SW_RETRY_SUBMISSIONS",
          })) as { ok?: boolean; state?: SubmissionSyncState };
          if (retryResp?.ok && retryResp.state) {
            setSyncState(retryResp.state);
          }
        } catch {
          // Safe ignore outside SW
        }
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const saved = await saveExtensionConfig(config);
      setConfig(saved);
      setShowSettings(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Invalid configuration.");
    }
  }

  async function handleResetConfig() {
    setAuthError(null);
    const defaults = await resetExtensionConfig();
    setConfig(defaults);
    setShowSettings(false);
  }

  async function handleSignOut() {
    await signOutExtension();
    problemCacheRef.current.clear();
    setSession(null);
    setResolvedProblem(null);
    setMentorSessionId(null);
    setConversationTurns([]);
    setAnalysisResult(null);
    setReadinessResult(null);
    setManualCode("");
    setExtractStatus(null);
    setHintQuestion("");
    setSyncState({ status: "idle", lastSynced: null, pendingCount: 0, error: null });
  }

  async function handleActionError(err: unknown) {
    if (err instanceof ExtensionApiError && err.status === 401) {
      await signOutExtension();
      setSession(null);
      setActionError("Session expired. Sign in again.");
      return;
    }
    setActionError(err instanceof Error ? err.message : "Request failed.");
  }

  async function handleGetHint(opts: { advanceLevel: boolean; startNewSession?: boolean }) {
    setActionBusy(true);
    setActionError(null);
    const askedQuestion = hintQuestion.trim();
    try {
      const token = await getValidAccessToken(config);
      if (!token) throw new Error("Sign in required.");
      const prob = await requireProblem(token);

      let turn: MentorTurnResponse;
      if (includeCodeForHint) {
        const { code, language } = await resolveExplicitSourceCode();
        turn = await requestMentorCodeReview(config.apiBaseUrl, token, {
          problemId: prob.id,
          sessionId: opts.startNewSession ? null : mentorSessionId,
          sourceCode: code,
          language,
          outcome: submissionOutcome,
          question: askedQuestion,
          advanceLevel: opts.advanceLevel,
          startNewSession: opts.startNewSession,
        });
      } else {
        turn = await requestMentorHint(config.apiBaseUrl, token, {
          problemId: prob.id,
          sessionId: opts.startNewSession ? null : mentorSessionId,
          question: askedQuestion,
          advanceLevel: opts.advanceLevel,
          startNewSession: opts.startNewSession,
        });
      }
      const nextTurn: ConversationTurn = {
        id: turn.message_id,
        question: askedQuestion,
        response: turn,
        createdAt: new Date().toISOString(),
      };
      const nextTurns = opts.startNewSession ? [nextTurn] : [...conversationTurns, nextTurn];
      setConversationTurns(nextTurns);
      setMentorSessionId(turn.session_id);
      setHintLevel(turn.hint_level);
      setHintQuestion("");
      await Promise.all([
        persistHintLevel(prob.slug, turn.hint_level),
        saveProblemSession({
          slug: prob.slug,
          sessionId: turn.session_id,
          hintLevel: turn.hint_level,
          turns: nextTurns,
          lastAnalysis: analysisResult,
          updatedAt: Date.now(),
        }),
      ]);
    } catch (err) {
      await handleActionError(err);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleStartNewConversation() {
    const slug = (pageMeta.slug || manualSlug).trim().toLowerCase();
    setConversationTurns([]);
    setMentorSessionId(null);
    setHintLevel(1);
    setHintQuestion("");
    setActionError(null);
    if (slug) {
      await Promise.all([clearProblemSession(slug), persistHintLevel(slug, 1)]);
    }
  }

  async function handleAnalyseCode() {
    setActionBusy(true);
    setActionError(null);
    try {
      const token = await getValidAccessToken(config);
      if (!token) throw new Error("Sign in required.");
      const prob = await requireProblem(token);
      const { code, language } = await resolveExplicitSourceCode();
      const matchingSynced =
        syncState.lastSynced && syncState.lastSynced.problemSlug === prob.slug
          ? syncState.lastSynced
          : null;
      logSyncStage("analysis_triggered", {
        problemSlug: prob.slug,
        language,
        existingSubmissionId: matchingSynced?.submissionId ?? null,
      });
      const analysis = await analyseExtensionCode(config.apiBaseUrl, token, {
        problemId: prob.id,
        language,
        outcome: submissionOutcome,
        sourceCode: code,
        existingSubmissionId: matchingSynced?.submissionId ?? null,
        externalSubmissionId: matchingSynced?.externalSubmissionId ?? null,
      });
      setAnalysisResult(analysis);
      await saveProblemSession({
        slug: prob.slug,
        sessionId: mentorSessionId,
        hintLevel,
        turns: conversationTurns,
        lastAnalysis: analysis,
        updatedAt: Date.now(),
      });
    } catch (err) {
      await handleActionError(err);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSyncLatestSubmission() {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    setSyncBusy(true);
    setActionError(null);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: "TRACKWISE_SW_SYNC_LATEST_SUBMISSION",
      })) as { ok?: boolean; state?: SubmissionSyncState; error?: string };
      if (resp?.ok && resp.state) {
        setSyncState(resp.state);
      } else if (resp?.error) {
        setSyncState((prev) => ({ ...prev, status: "error", error: resp.error ?? null }));
      }
    } catch (err) {
      setSyncState((prev) => ({
        ...prev,
        status: "error",
        error: err instanceof Error ? err.message : "Failed to fetch submission.",
      }));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSync30Days() {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    setSyncBusy(true);
    setActionError(null);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: "TRACKWISE_SW_SYNC_30D_SUBMISSIONS",
      })) as {
        ok?: boolean;
        state?: SubmissionSyncState;
        importedCount?: number;
        duplicateCount?: number;
        error?: string;
      };
      if (resp?.ok && resp.state) {
        setSyncState(resp.state);
        setExtractStatus(
          `30-day sync complete: ${resp.importedCount ?? 0} new, ${resp.duplicateCount ?? 0} already saved.`,
        );
      } else if (resp?.error) {
        setSyncState((prev) => ({ ...prev, status: "error", error: resp.error ?? null }));
      }
    } catch (err) {
      setSyncState((prev) => ({
        ...prev,
        status: "error",
        error: err instanceof Error ? err.message : "30-day sync failed.",
      }));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleRetryPendingSync() {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    setSyncBusy(true);
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: "TRACKWISE_SW_RETRY_SUBMISSIONS",
      })) as { ok?: boolean; state?: SubmissionSyncState };
      if (resp?.ok && resp.state) {
        setSyncState(resp.state);
      }
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleExplainApproach(e: React.FormEvent) {
    e.preventDefault();
    setActionBusy(true);
    setActionError(null);
    try {
      const token = await getValidAccessToken(config);
      if (!token) throw new Error("Sign in required.");
      const prob = await requireProblem(token);
      let code: string | undefined;
      let language: string | undefined;
      if (includeCodeForExplain) {
        const extracted = await resolveExplicitSourceCode();
        code = extracted.code;
        language = extracted.language;
      }
      const res = await submitExtensionExplanation(config.apiBaseUrl, token, {
        problemId: prob.id,
        approachSummary,
        correctnessInvariant,
        timeComplexity,
        spaceComplexity,
        edgeCases: edgeCasesText
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        communicationNotes: commNotes,
        sourceCode: code,
        language,
        consentConfirmed: includeCodeForExplain,
      });
      setReadinessResult(res);
    } catch (err) {
      await handleActionError(err);
    } finally {
      setActionBusy(false);
    }
  }

  const extId = typeof chrome !== "undefined" && chrome.runtime?.id ? chrome.runtime.id : "local";

  return (
    <div className="sp-root">
      <header className="sp-header">
        <div className="sp-brand">
          <Code size={18} weight="bold" aria-hidden="true" />
          <span>Trackwise</span>
        </div>
        <div className="sp-row" style={{ gap: "6px" }}>
          {session ? (
            <button
              type="button"
              disabled={syncBusy || !pageMeta.supported}
              onClick={handleSyncLatestSubmission}
              className="sp-btn sp-btn-secondary"
              style={{ padding: "6px 9px", fontSize: "12px" }}
              title="Sync latest LeetCode submission"
              aria-label="Sync latest LeetCode submission"
            >
              <ArrowClockwise
                size={14}
                className={syncBusy ? "sp-spin" : undefined}
                aria-hidden="true"
              />
              <span>{syncBusy ? "Syncing..." : "Sync"}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="sp-btn sp-btn-secondary sp-icon-btn"
            aria-label="Extension settings"
            title="Settings"
            onClick={() => setShowSettings((prev) => !prev)}
          >
            <GearSix size={15} aria-hidden="true" />
          </button>
          {session ? (
            <button
              type="button"
              className="sp-btn sp-btn-secondary sp-icon-btn"
              aria-label="Sign out"
              title="Sign out"
              onClick={handleSignOut}
            >
              <SignOut size={15} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      {showSettings ? (
        <form onSubmit={handleSaveConfig} className="sp-card">
          <div className="sp-row">
            <strong>Settings</strong>
            <span className="sp-badge sp-badge-ok">Trackwise Cloud</span>
          </div>
          <p className="sp-muted" style={{ margin: 0 }}>
            Pre-configured and ready to use. No setup is required for normal accounts.
          </p>
          <details className="sp-details">
            <summary>Advanced (self-hosted)</summary>
            <div className="sp-details-body">
              <div>
                <label htmlFor="cfg-api" className="sp-label">
                  Backend API URL
                </label>
                <input
                  id="cfg-api"
                  className="sp-input sp-mono"
                  value={config.apiBaseUrl}
                  onChange={(e) => setConfig({ ...config, apiBaseUrl: e.target.value })}
                />
              </div>
              <p className="sp-muted sp-mono" style={{ margin: 0 }}>
                Extension ID: {extId}
              </p>
              <div className="sp-row">
                <button type="submit" className="sp-btn sp-btn-primary" style={{ flex: 1 }}>
                  Save configuration
                </button>
                <button
                  type="button"
                  onClick={handleResetConfig}
                  className="sp-btn sp-btn-secondary"
                >
                  Reset
                </button>
              </div>
            </div>
          </details>
        </form>
      ) : null}

      {!session ? (
        <section className="sp-card" aria-label="Authentication">
          <div className="sp-tabs sp-tabs-2" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={authMode === "pairing"}
              className="sp-tab"
              onClick={() => setAuthMode("pairing")}
            >
              Pairing code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMode === "password"}
              className="sp-tab"
              onClick={() => setAuthMode("password")}
            >
              Email &amp; Password
            </button>
          </div>

          <form onSubmit={handleSignInSubmit} className="sp-card" style={{ border: 0, padding: 0 }}>
            {authMode === "pairing" ? (
              <div>
                <label htmlFor="pairing-code" className="sp-label">
                  One-time code from Web Settings
                </label>
                <input
                  id="pairing-code"
                  type="text"
                  className="sp-input sp-mono"
                  value={pairingInput}
                  onChange={(e) => setPairingInput(e.target.value)}
                  placeholder="Paste code from Trackwise /settings"
                  required
                />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="auth-email" className="sp-label">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    className="sp-input"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="auth-pass" className="sp-label">
                    Password
                  </label>
                  <input
                    id="auth-pass"
                    type="password"
                    className="sp-input"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    required
                  />
                </div>
              </>
            )}

            {authError ? (
              <div role="alert" className="sp-banner sp-banner-err">
                {authError}
              </div>
            ) : null}

            <button type="submit" disabled={authBusy} className="sp-btn sp-btn-primary">
              <Key size={15} aria-hidden="true" />
              <span>{authBusy ? "Connecting..." : "Connect account"}</span>
            </button>
          </form>
        </section>
      ) : (
        <>
          <section className="sp-card" aria-label="Detected problem">
            <div className="sp-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <strong className="sp-problem-title">
                  {pageMeta.title ?? "No active LeetCode problem"}
                </strong>
                {!pageMeta.slug ? (
                  <div className="sp-muted">Enter a problem slug below to get started</div>
                ) : null}
              </div>
              <button
                type="button"
                onClick={refreshActiveTab}
                className="sp-btn sp-btn-secondary sp-icon-btn"
                aria-label="Refresh active tab"
                title="Refresh active tab"
              >
                <ArrowClockwise size={14} aria-hidden="true" />
              </button>
            </div>
            {!pageMeta.slug ? (
              <input
                aria-label="Problem slug fallback"
                className="sp-input sp-mono"
                value={manualSlug}
                onChange={(e) => setManualSlug(e.target.value)}
                placeholder="e.g. two-sum"
              />
            ) : null}

            <div
              className="sp-row"
              style={{ borderTop: "1px solid var(--border)", paddingTop: "8px", fontSize: "12px" }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <span className="sp-muted">
                  {syncState.status === "syncing"
                    ? "Saving submission..."
                    : syncState.lastSynced
                      ? `Last: ${syncState.lastSynced.outcome} (${syncState.lastSynced.language})${syncState.status === "duplicate" ? " · saved" : ""}`
                      : "Waiting for LeetCode Submit"}
                </span>
                {syncState.pendingCount > 0 ? (
                  <div className="sp-muted">
                    {syncState.pendingCount} waiting to retry
                  </div>
                ) : null}
                {syncState.error ? (
                  <div role="alert" style={{ color: "var(--danger)", marginTop: "2px" }}>
                    {syncState.error}
                  </div>
                ) : null}
              </div>
              <div className="sp-row" style={{ gap: "6px" }}>
                {syncState.pendingCount > 0 ? (
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={handleRetryPendingSync}
                    className="sp-btn sp-btn-secondary"
                    style={{ padding: "5px 8px", fontSize: "11.5px" }}
                  >
                    Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={syncBusy || !pageMeta.supported}
                  onClick={handleSync30Days}
                  className="sp-btn sp-btn-secondary"
                  style={{ padding: "5px 8px", fontSize: "11.5px" }}
                  title="Import past 30 days of submissions from your signed-in LeetCode tab"
                >
                  Sync 30d
                </button>
              </div>
            </div>
          </section>

          <div className="sp-tabs" role="tablist" aria-label="Companion actions">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "hint"}
              className="sp-tab"
              onClick={() => setActiveTab("hint")}
            >
              Get Hint
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "analyse"}
              className="sp-tab"
              onClick={() => setActiveTab("analyse")}
            >
              Analyse Code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "explain"}
              className="sp-tab"
              onClick={() => setActiveTab("explain")}
            >
              Explain
            </button>
          </div>

          {actionError ? (
            <div role="alert" className="sp-banner sp-banner-err">
              {actionError}
            </div>
          ) : null}

          {activeTab === "hint" ? (
            <section className="sp-card" aria-label="Progressive hints">
              <div className="sp-row">
                <strong>Progressive Mentor</strong>
                <div className="sp-row" style={{ gap: "6px" }}>
                  <span className="sp-mono">Level {hintLevel} / 5</span>
                  {conversationTurns.length > 0 ? (
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary"
                      style={{ padding: "4px 8px", fontSize: "11px" }}
                      onClick={handleStartNewConversation}
                    >
                      New session
                    </button>
                  ) : null}
                </div>
              </div>
              <div>
                <label htmlFor="mentor-q" className="sp-label">
                  Ask specifically (edge cases, complexity, duplicates...) or get next hint
                </label>
                <textarea
                  id="mentor-q"
                  rows={2}
                  className="sp-textarea"
                  value={hintQuestion}
                  onChange={(e) => setHintQuestion(e.target.value)}
                  placeholder="e.g. Any edge cases with duplicates? What about time complexity?"
                />
              </div>

              <details className="sp-details">
                <summary>Include editor code (optional)</summary>
                <div className="sp-details-body">
                  <label style={{ display: "flex", gap: "6px", fontSize: "12px" }}>
                    <input
                      type="checkbox"
                      checked={includeCodeForHint}
                      onChange={(e) => setIncludeCodeForHint(e.target.checked)}
                    />
                    <span>Send editor code for review &amp; pattern tracking (not stored)</span>
                  </label>
                  {includeCodeForHint ? (
                    <>
                      <select
                        aria-label="Review attempt outcome"
                        className="sp-select"
                        value={submissionOutcome}
                        onChange={(e) => setSubmissionOutcome(e.target.value)}
                      >
                        <option value="Wrong Answer">Wrong Answer</option>
                        <option value="Accepted">Accepted</option>
                        <option value="Time Limit Exceeded">TLE</option>
                        <option value="Unknown">In progress</option>
                      </select>
                      <textarea
                        aria-label="Manual code fallback"
                        rows={4}
                        className="sp-textarea mono"
                        value={manualCode}
                        onChange={(e) => setManualCode(e.target.value)}
                        placeholder="Captured on click, or paste fallback code..."
                      />
                    </>
                  ) : null}
                </div>
              </details>

              <div className="sp-row">
                <button
                  type="button"
                  disabled={actionBusy || resolveBusy}
                  onClick={() =>
                    handleGetHint({
                      advanceLevel: !(conversationTurns.length > 0 && hintQuestion.trim()),
                    })
                  }
                  className="sp-btn sp-btn-primary"
                  style={{ flex: 1 }}
                >
                  <Lightbulb size={15} aria-hidden="true" />
                  <span>
                    {actionBusy
                      ? "Thinking..."
                      : conversationTurns.length === 0
                        ? "Get Hint"
                        : hintQuestion.trim()
                          ? "Ask Mentor"
                          : "Next Hint"}
                  </span>
                </button>
                {conversationTurns.length > 0 && hintQuestion.trim() ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleGetHint({ advanceLevel: true })}
                    className="sp-btn sp-btn-secondary"
                  >
                    Next Hint
                  </button>
                ) : conversationTurns.length > 0 ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleGetHint({ advanceLevel: false })}
                    className="sp-btn sp-btn-secondary"
                  >
                    Clarify
                  </button>
                ) : null}
              </div>

              {conversationTurns.length === 0 && !actionBusy ? (
                <p className="sp-muted" style={{ margin: 0 }}>
                  Conversation history is kept per problem for this browser session.
                </p>
              ) : null}

              {conversationTurns.length > 0 ? (
                <div aria-live="polite" className="sp-thread">
                  {conversationTurns.map((entry) => {
                    const turn = entry.response;
                    return (
                      <div key={entry.id} className="sp-hint-card">
                        {entry.question ? (
                          <div className="sp-user-q">{entry.question}</div>
                        ) : null}
                        <div className="sp-hint-header">
                          <strong style={{ fontSize: "13.5px", lineHeight: 1.35 }}>
                            {turn.summary}
                          </strong>
                          <span className="sp-badge sp-badge-accent sp-mono">
                            Hint {turn.hint_level} / {turn.max_hint_level}
                          </span>
                        </div>
                        {renderConciseHint(turn.hint)}
                        <div className="sp-next-check">
                          <span className="sp-next-check-label">Next check</span>
                          <span>{renderInlineText(turn.next_step_question)}</span>
                        </div>
                        {turn.evidence.length > 0 ? (
                          <details className="sp-details">
                            <summary>Supporting evidence ({turn.evidence.length})</summary>
                            <div className="sp-details-body">
                              {turn.evidence.map((ev) => (
                                <div
                                  key={`${ev.source_type}-${ev.source_id}`}
                                  className="sp-evidence-item"
                                >
                                  <strong>{ev.label}</strong>
                                  <div className="sp-muted">{ev.excerpt}</div>
                                </div>
                              ))}
                            </div>
                          </details>
                        ) : null}
                        {turn.uncertainties.length > 0 ? (
                          <div className="sp-banner sp-banner-warn">
                            <strong>Uncertainty:</strong> {turn.uncertainties[0]}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>
          ) : null}

          {activeTab === "analyse" ? (
            <section className="sp-card" aria-label="Transient code analysis">
              <div className="sp-row">
                <button
                  type="button"
                  onClick={handleReadEditorClick}
                  className="sp-btn sp-btn-secondary"
                >
                  Read LeetCode editor
                </button>
                <select
                  aria-label="Attempt outcome"
                  className="sp-select"
                  style={{ width: "auto" }}
                  value={submissionOutcome}
                  onChange={(e) => setSubmissionOutcome(e.target.value)}
                >
                  <option value="Wrong Answer">Wrong Answer</option>
                  <option value="Accepted">Accepted</option>
                  <option value="Time Limit Exceeded">TLE</option>
                  <option value="Unknown">In progress</option>
                </select>
              </div>
              {extractStatus ? <p className="sp-muted">{extractStatus}</p> : null}
              <details className="sp-details">
                <summary>Paste code manually (fallback)</summary>
                <div className="sp-details-body">
                  <textarea
                    aria-label="Source code for transient analysis"
                    rows={5}
                    className="sp-textarea mono"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="Optional fallback when editor access is unavailable..."
                  />
                </div>
              </details>
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleAnalyseCode}
                className="sp-btn sp-btn-primary"
              >
                <Code size={15} aria-hidden="true" />
                <span>{actionBusy ? "Analysing..." : "Analyse Code"}</span>
              </button>

              {analysisResult ? (() => {
                const summary = buildAnalysisSummary(analysisResult);
                return (
                  <div aria-live="polite" className="sp-hint-card">
                    <div className="sp-hint-header">
                      <span
                        className={`sp-badge ${
                          analysisResult.parse_status === "parsed"
                            ? "sp-badge-ok"
                            : "sp-badge-warn"
                        }`}
                      >
                        {analysisResult.parse_status.replace(/_/g, " ")}
                      </span>
                      <span className="sp-muted sp-mono">
                        {analysisResult.line_count} lines · loop depth{" "}
                        {analysisResult.features.max_loop_depth}
                      </span>
                    </div>
                    <div className="sp-finding-card">
                      <div className="sp-finding-row">
                        <span className="sp-finding-key">Progress</span>
                        <span>{summary.progress}</span>
                      </div>
                      <div className="sp-finding-row">
                        <span className="sp-finding-key">Next step</span>
                        <span>{summary.nextStep}</span>
                      </div>
                      <div className="sp-finding-row">
                        <span className="sp-finding-key">Consider</span>
                        <span className="sp-muted">{summary.consider}</span>
                      </div>
                    </div>
                    {summary.issues.map((f) => (
                      <div key={f.finding_key} className="sp-finding-card">
                        <strong className="sp-mono" style={{ color: "var(--danger)" }}>
                          Issue · {f.pattern_code}
                        </strong>
                        <div className="sp-finding-row">
                          <span className="sp-finding-key">Observed</span>
                          <span>{f.observed_evidence}</span>
                        </div>
                        <div className="sp-finding-row">
                          <span className="sp-finding-key">Risk</span>
                          <span className="sp-muted">{f.inferred_risk}</span>
                        </div>
                      </div>
                    ))}
                    {summary.improvements.map((f) => (
                      <div key={f.finding_key} className="sp-finding-card">
                        <strong className="sp-mono" style={{ color: "var(--warn)" }}>
                          Potential · {f.pattern_code}
                        </strong>
                        <div className="sp-finding-row">
                          <span className="sp-finding-key">Observed</span>
                          <span>{f.observed_evidence}</span>
                        </div>
                        <div className="sp-finding-row">
                          <span className="sp-finding-key">Note</span>
                          <span className="sp-muted">{f.uncertainty_note}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })() : null}
            </section>
          ) : null}

          {activeTab === "explain" ? (
            <form onSubmit={handleExplainApproach} className="sp-card">
              <strong>Explain My Approach</strong>
              <textarea
                aria-label="Approach summary"
                rows={2}
                className="sp-textarea"
                value={approachSummary}
                onChange={(e) => setApproachSummary(e.target.value)}
                placeholder="Why does this data structure / pattern fit?"
              />
              <div className="sp-row">
                <input
                  aria-label="Time complexity"
                  className="sp-input sp-mono"
                  value={timeComplexity}
                  onChange={(e) => setTimeComplexity(e.target.value)}
                  placeholder="Time O(...)"
                />
                <input
                  aria-label="Space complexity"
                  className="sp-input sp-mono"
                  value={spaceComplexity}
                  onChange={(e) => setSpaceComplexity(e.target.value)}
                  placeholder="Space O(...)"
                />
              </div>
              <input
                aria-label="Edge cases"
                className="sp-input"
                value={edgeCasesText}
                onChange={(e) => setEdgeCasesText(e.target.value)}
                placeholder="Edge cases (comma-separated)"
              />
              <details className="sp-details">
                <summary>More details &amp; optional code check</summary>
                <div className="sp-details-body">
                  <textarea
                    aria-label="Correctness invariant"
                    rows={2}
                    className="sp-textarea"
                    value={correctnessInvariant}
                    onChange={(e) => setCorrectnessInvariant(e.target.value)}
                    placeholder="What loop invariant or base case holds?"
                  />
                  <textarea
                    aria-label="Walkthrough notes"
                    rows={2}
                    className="sp-textarea"
                    value={commNotes}
                    onChange={(e) => setCommNotes(e.target.value)}
                    placeholder="Communication sequence..."
                  />
                  <label style={{ display: "flex", gap: "6px", fontSize: "12px" }}>
                    <input
                      type="checkbox"
                      checked={includeCodeForExplain}
                      onChange={(e) => setIncludeCodeForExplain(e.target.checked)}
                    />
                    <span>Include transient code for readability check (never stored)</span>
                  </label>
                </div>
              </details>
              <button type="submit" disabled={actionBusy} className="sp-btn sp-btn-primary">
                <Target size={15} aria-hidden="true" />
                <span>{actionBusy ? "Assessing..." : "Explain My Approach"}</span>
              </button>

              {readinessResult ? (
                <div aria-live="polite" className="sp-hint-card">
                  <div className="sp-summary-pills">
                    <span className="sp-badge sp-badge-ok">
                      Ready {readinessResult.ready_count}
                    </span>
                    <span className="sp-badge sp-badge-warn">
                      Developing {readinessResult.developing_count}
                    </span>
                    <span className="sp-badge sp-badge-err">
                      Needs work {readinessResult.needs_work_count}
                    </span>
                  </div>
                  {readinessResult.dimensions
                    .filter((d) => d.status !== "insufficient_evidence")
                    .slice(0, 4)
                    .map((d) => (
                      <div key={d.dimension} className="sp-dim-item">
                        <div className="sp-row">
                          <strong>{d.label}</strong>
                          <span
                            className={`sp-badge ${
                              d.status === "ready"
                                ? "sp-badge-ok"
                                : d.status === "developing"
                                  ? "sp-badge-warn"
                                  : "sp-badge-err"
                            }`}
                          >
                            {d.status.replace(/_/g, " ")}
                          </span>
                        </div>
                        <div className="sp-muted">{d.recommended_next_action}</div>
                      </div>
                    ))}
                </div>
              ) : null}
            </form>
          ) : null}
        </>
      )}
    </div>
  );
}
