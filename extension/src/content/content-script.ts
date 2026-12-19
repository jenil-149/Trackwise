import {
  isAllowedPageOrigin,
  parseLeetCodeTabUrl,
  resolveTitleForSlug,
} from "../shared/problem";
import { logSyncStage } from "../shared/submissions";
import {
  MONACO_BRIDGE_CHANNEL,
  type DetectedSubmissionEvent,
  type EditorExtractResult,
  type PageMetaResult,
} from "../shared/types";

export function readLivePageMeta(doc: Document = document, href: string = window.location.href): PageMetaResult {
  const base = parseLeetCodeTabUrl(href, doc.title);
  if (!base.supported || !base.slug) {
    return base;
  }

  const slug = base.slug;
  const domCandidates: Array<string | null | undefined> = [
    doc.querySelector<HTMLElement>(`a[href="/problems/${slug}/"]`)?.textContent,
    doc.querySelector<HTMLElement>(`a[href="/problems/${slug}/description/"]`)?.textContent,
    doc.querySelector<HTMLElement>(`a[href^="/problems/${slug}/"]`)?.textContent,
    doc.querySelector<HTMLElement>('[data-cy="question-title"]')?.textContent,
    doc.title,
  ];

  let resolvedTitle = base.title;
  for (const candidate of domCandidates) {
    if (!candidate || !candidate.trim()) continue;
    const matched = resolveTitleForSlug(candidate, slug);
    // Prefer an explicit heading/title match over bare slug title conversion when available.
    if (matched.toLowerCase() !== slug.replace(/-/g, " ")) {
      resolvedTitle = matched;
      break;
    }
  }

  return {
    slug,
    title: resolvedTitle,
    url: base.url,
    supported: true,
  };
}

export function extractEditorCodeViaBridge(
  timeoutMs = 2500,
  maxWaitMs = 1200,
): Promise<EditorExtractResult> {
  if (!isAllowedPageOrigin(window.location.origin)) {
    return Promise.resolve({
      ok: false,
      code: "",
      language: "cpp",
      reason: "unsupported_origin",
    });
  }

  const requestId =
    typeof crypto?.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve({ ok: false, code: "", language: "cpp", reason: "bridge_timeout" });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }
      const data = event.data as Record<string, unknown> | null;
      if (
        !data ||
        data.channel !== MONACO_BRIDGE_CHANNEL ||
        data.type !== "TRACKWISE_EDITOR_RESULT" ||
        data.requestId !== requestId
      ) {
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);

      resolve({
        ok: Boolean(data.ok),
        code: typeof data.code === "string" ? data.code : "",
        language: typeof data.language === "string" ? data.language : "cpp",
        reason: typeof data.reason === "string" ? data.reason : undefined,
      });
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        channel: MONACO_BRIDGE_CHANNEL,
        type: "TRACKWISE_READ_EDITOR",
        requestId,
        maxWaitMs,
      },
      window.location.origin,
    );
  });
}

export function fetchLatestSubmissionViaBridge(
  problemSlug: string | null,
  timeoutMs = 5000,
): Promise<{ ok: boolean; submission?: DetectedSubmissionEvent | null; reason?: string }> {
  if (!isAllowedPageOrigin(window.location.origin)) {
    return Promise.resolve({ ok: false, submission: null, reason: "unsupported_origin" });
  }
  const requestId =
    typeof crypto?.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve({ ok: false, submission: null, reason: "bridge_timeout" });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (
        !data ||
        data.channel !== MONACO_BRIDGE_CHANNEL ||
        data.type !== "TRACKWISE_SUBMISSION_FETCH_RESULT" ||
        data.requestId !== requestId
      ) {
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve({
        ok: Boolean(data.ok),
        submission: (data.submission as DetectedSubmissionEvent | null) ?? null,
        reason: typeof data.reason === "string" ? data.reason : undefined,
      });
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        channel: MONACO_BRIDGE_CHANNEL,
        type: "TRACKWISE_FETCH_LATEST_SUBMISSION",
        requestId,
        problemSlug,
      },
      window.location.origin,
    );
  });
}

export function fetch30DaySubmissionsViaBridge(
  days = 30,
  timeoutMs = 10000,
): Promise<{ ok: boolean; submissions: DetectedSubmissionEvent[]; reason?: string }> {
  if (!isAllowedPageOrigin(window.location.origin)) {
    return Promise.resolve({ ok: false, submissions: [], reason: "unsupported_origin" });
  }
  const requestId =
    typeof crypto?.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve({ ok: false, submissions: [], reason: "bridge_timeout" });
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (
        !data ||
        data.channel !== MONACO_BRIDGE_CHANNEL ||
        data.type !== "TRACKWISE_SUBMISSION_30D_RESULT" ||
        data.requestId !== requestId
      ) {
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve({
        ok: Boolean(data.ok),
        submissions: Array.isArray(data.submissions)
          ? (data.submissions as DetectedSubmissionEvent[])
          : [],
      });
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        channel: MONACO_BRIDGE_CHANNEL,
        type: "TRACKWISE_FETCH_30D_SUBMISSIONS",
        requestId,
        days,
      },
      window.location.origin,
    );
  });
}

const INSTALLED_KEY = "__trackwiseContentScriptInstalled";

if (typeof window !== "undefined" && typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  const winRecord = window as unknown as Record<string, unknown>;
  if (!winRecord[INSTALLED_KEY]) {
    winRecord[INSTALLED_KEY] = true;

    const initialMeta = readLivePageMeta();
    logSyncStage("extension_initialized", { topFrame: window.top === window });
    if (initialMeta.supported && initialMeta.slug) {
      logSyncStage("leetcode_page_detected", {
        slug: initialMeta.slug,
        title: initialMeta.title,
      });
    }

    // Listen for live LeetCode submission verdicts posted from the MAIN-world fetch observer.
    if (window.top === window) {
      window.addEventListener("message", (event: MessageEvent) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const data = event.data as Record<string, unknown> | null;
        if (
          !data ||
          data.channel !== MONACO_BRIDGE_CHANNEL ||
          data.type !== "TRACKWISE_SUBMISSION_DETECTED" ||
          !data.submission ||
          typeof data.submission !== "object"
        ) {
          return;
        }
        const submission = data.submission as DetectedSubmissionEvent;
        if (!submission.externalSubmissionId || !submission.problemSlug) return;
        logSyncStage("submission_data_extracted", {
          externalSubmissionId: submission.externalSubmissionId,
          problemSlug: submission.problemSlug,
          outcome: submission.outcome,
          language: submission.language,
          source: submission.source,
        });
        try {
          chrome.runtime.sendMessage({
            type: "TRACKWISE_SW_SUBMISSION_DETECTED",
            submission,
          });
        } catch {
          // Extension context invalidated during reload; ignore safely.
        }
      });
    }

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== "object") {
        return false;
      }

      if (message.type === "TRACKWISE_GET_PAGE_META") {
        sendResponse(readLivePageMeta());
        return false;
      }

      if (message.type === "TRACKWISE_READ_EDITOR_CODE") {
        (async () => {
          const res = await extractEditorCodeViaBridge();
          sendResponse(res);
        })();
        return true;
      }

      if (message.type === "TRACKWISE_FETCH_LATEST_SUBMISSION") {
        (async () => {
          const slug =
            typeof message.problemSlug === "string"
              ? message.problemSlug
              : readLivePageMeta().slug;
          const res = await fetchLatestSubmissionViaBridge(slug);
          sendResponse(res);
        })();
        return true;
      }

      if (message.type === "TRACKWISE_FETCH_30D_SUBMISSIONS") {
        (async () => {
          const days = typeof message.days === "number" ? message.days : 30;
          const res = await fetch30DaySubmissionsViaBridge(days);
          sendResponse(res);
        })();
        return true;
      }

      return false;
    });

    // Notify service worker on top-frame SPA navigations (URL & heading only; zero code reads).
    if (window.top === window) {
      let lastHref = window.location.href;
      let lastSlug = readLivePageMeta().slug ?? "";
      let lastTitle = readLivePageMeta().title ?? "";

      const emitIfChanged = () => {
        const current = readLivePageMeta();
        const nextSlug = current.slug ?? "";
        const nextTitle = current.title ?? "";
        if (window.location.href !== lastHref || nextSlug !== lastSlug || nextTitle !== lastTitle) {
          lastHref = window.location.href;
          lastSlug = nextSlug;
          lastTitle = nextTitle;
          try {
            chrome.runtime.sendMessage({
              type: "TRACKWISE_SW_TAB_META_CHANGED",
              meta: current,
            });
          } catch {
            // Extension context invalidated during reload; ignore safely.
          }
        }
      };

      let debounceTimer: number | null = null;
      const scheduleEmit = () => {
        if (window.location.href !== lastHref) {
          emitIfChanged();
          return;
        }
        if (debounceTimer !== null) {
          window.clearTimeout(debounceTimer);
        }
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          emitIfChanged();
        }, 60);
      };

      window.addEventListener("popstate", () => window.setTimeout(emitIfChanged, 50));
      const observer = new MutationObserver(() => scheduleEmit());
      if (document.documentElement) {
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          characterData: false,
        });
      }
    }
  }
}
