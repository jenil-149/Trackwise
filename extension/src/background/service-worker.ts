import { parseLeetCodeTabUrl } from "../shared/problem";
import { logSyncStage } from "../shared/submissions";
import type {
  DetectedSubmissionEvent,
  EditorExtractResult,
  PageMetaResult,
  SubmissionSyncRecord,
  SubmissionSyncState,
} from "../shared/types";
import { getValidAccessToken } from "../sidepanel/lib/auth";
import { loadExtensionConfig } from "../sidepanel/lib/storage";

const HINT_STATE_KEY = "trackwise_hint_levels";
const SYNCED_IDS_KEY = "trackwise_synced_submission_ids";
const PENDING_QUEUE_KEY = "trackwise_pending_submissions";
const SYNC_STATE_KEY = "trackwise_submission_sync_state";

if (typeof chrome !== "undefined" && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(async () => {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  });
}

if (typeof chrome !== "undefined" && chrome.action?.onClicked) {
  chrome.action.onClicked.addListener(async (tab) => {
    if (tab.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  });
}

function isLeetCodeUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "leetcode.com" || parsed.hostname.endsWith(".leetcode.com"))
    );
  } catch {
    return false;
  }
}

async function ensureInjectedOnLeetCodeTab(tabId: number): Promise<boolean> {
  if (!chrome.scripting?.executeScript) return false;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["page-bridge.js"],
      world: "MAIN",
    });
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["content-script.js"],
      world: "ISOLATED",
    });
    return true;
  } catch {
    return false;
  }
}

export async function getActiveTabMeta(
  targetTab?: chrome.tabs.Tab,
): Promise<{ tabId: number | null; meta: PageMetaResult }> {
  let tab = targetTab;
  if (!tab) {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  }
  if (!tab?.id) {
    return {
      tabId: null,
      meta: { slug: null, title: null, url: null, supported: false },
    };
  }
  const meta = parseLeetCodeTabUrl(tab.url, tab.title);
  if (!meta.supported || !meta.slug) {
    return { tabId: tab.id, meta };
  }

  try {
    const domMeta = (await chrome.tabs.sendMessage(
      tab.id,
      { type: "TRACKWISE_GET_PAGE_META" },
      { frameId: 0 },
    )) as Partial<PageMetaResult> | undefined;
    // Active tab URL slug is authoritative; never allow stale DOM metadata from an old SPA route.
    if (domMeta?.slug && domMeta.slug.toLowerCase() === meta.slug) {
      return {
        tabId: tab.id,
        meta: {
          slug: meta.slug,
          title: domMeta.title ?? meta.title,
          url: meta.url,
          supported: true,
        },
      };
    }
  } catch {
    // Fallback to authoritative tab.url/title if content script is not injected yet.
  }
  return { tabId: tab.id, meta };
}

async function broadcastActiveTabMeta(tab?: chrome.tabs.Tab): Promise<void> {
  const { meta } = await getActiveTabMeta(tab);
  try {
    await chrome.runtime.sendMessage({
      type: "TRACKWISE_SP_ACTIVE_TAB_UPDATED",
      meta,
    });
  } catch {
    // No side panel listener currently open; ignore safely.
  }
}

if (typeof chrome !== "undefined" && chrome.tabs?.onActivated && chrome.tabs?.onUpdated) {
  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    try {
      const tab = await chrome.tabs.get(tabId);
      await broadcastActiveTabMeta(tab);
    } catch {
      // Tab closed before lookup; ignore.
    }
  });

  chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
    if (!tab.active) return;
    if (changeInfo.url || changeInfo.title || changeInfo.status === "complete") {
      await broadcastActiveTabMeta(tab);
    }
  });
}

async function extractFromTabFrameOrFallback(tabId: number): Promise<EditorExtractResult> {
  const trySend = async (frameId?: number): Promise<EditorExtractResult | null> => {
    try {
      const resp =
        frameId !== undefined
          ? await chrome.tabs.sendMessage(tabId, { type: "TRACKWISE_READ_EDITOR_CODE" }, { frameId })
          : await chrome.tabs.sendMessage(tabId, { type: "TRACKWISE_READ_EDITOR_CODE" });
      return resp as EditorExtractResult;
    } catch {
      return null;
    }
  };

  let res = await trySend(0);
  if (
    res === null ||
    (!res.ok && (res.reason === "bridge_timeout" || res.reason === "content_script_unavailable"))
  ) {
    // Already-open tab before install/reload or missing MAIN-world bridge: inject dynamically on click.
    const injected = await ensureInjectedOnLeetCodeTab(tabId);
    if (injected) {
      res = await trySend(0);
    }
  }

  if (res?.ok && res.code.trim()) {
    return res;
  }

  const fallbackRes = await trySend();
  if (fallbackRes?.ok && fallbackRes.code.trim()) {
    return fallbackRes;
  }

  return (
    res ?? {
      ok: false,
      code: "",
      language: "cpp",
      reason: "content_script_unavailable",
    }
  );
}

async function storageGet(key: string): Promise<Record<string, unknown>> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return {};
  return chrome.storage.local.get(key);
}

async function storageSet(items: Record<string, unknown>): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.set(items);
}

function broadcastSubmissionSyncState(state: SubmissionSyncState): void {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
  try {
    const maybePromise = chrome.runtime.sendMessage({
      type: "TRACKWISE_SP_SUBMISSION_SYNCED",
      state,
    });
    if (maybePromise && typeof maybePromise.catch === "function") {
      maybePromise.catch(() => {});
    }
  } catch {
    // Side panel closed; persisted state will load when opened.
  }
}

export async function getSubmissionSyncState(): Promise<SubmissionSyncState> {
  const [stateData, queueData] = await Promise.all([
    storageGet(SYNC_STATE_KEY),
    storageGet(PENDING_QUEUE_KEY),
  ]);
  const stored = stateData[SYNC_STATE_KEY] as SubmissionSyncState | undefined;
  const queue = Array.isArray(queueData[PENDING_QUEUE_KEY])
    ? (queueData[PENDING_QUEUE_KEY] as DetectedSubmissionEvent[])
    : [];
  return {
    status: stored?.status ?? "idle",
    lastSynced: stored?.lastSynced ?? null,
    pendingCount: queue.length,
    error: stored?.error ?? null,
  };
}

async function enqueuePendingSubmission(sub: DetectedSubmissionEvent): Promise<number> {
  const data = await storageGet(PENDING_QUEUE_KEY);
  const existing = Array.isArray(data[PENDING_QUEUE_KEY])
    ? (data[PENDING_QUEUE_KEY] as DetectedSubmissionEvent[])
    : [];
  const filtered = existing.filter(
    (item) => item.externalSubmissionId !== sub.externalSubmissionId,
  );
  const updated = [sub, ...filtered].slice(0, 50);
  await storageSet({ [PENDING_QUEUE_KEY]: updated });
  return updated.length;
}

async function dequeuePendingSubmission(externalSubmissionId: string): Promise<number> {
  const data = await storageGet(PENDING_QUEUE_KEY);
  const existing = Array.isArray(data[PENDING_QUEUE_KEY])
    ? (data[PENDING_QUEUE_KEY] as DetectedSubmissionEvent[])
    : [];
  const updated = existing.filter(
    (item) => item.externalSubmissionId !== externalSubmissionId,
  );
  await storageSet({ [PENDING_QUEUE_KEY]: updated });
  return updated.length;
}

export async function syncDetectedSubmission(
  submission: DetectedSubmissionEvent,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<SubmissionSyncState> {
  const config = await loadExtensionConfig();
  const token = await getValidAccessToken(config);
  const currentState = await getSubmissionSyncState();

  if (!token) {
    const pendingCount = await enqueuePendingSubmission(submission);
    const nextState: SubmissionSyncState = {
      status: "auth_required",
      lastSynced: currentState.lastSynced ?? null,
      pendingCount,
      error: "Connect or sign in to Trackwise to sync this LeetCode submission.",
    };
    await storageSet({ [SYNC_STATE_KEY]: nextState });
    broadcastSubmissionSyncState(nextState);
    return nextState;
  }

  const syncedData = await storageGet(SYNCED_IDS_KEY);
  const syncedIds = Array.isArray(syncedData[SYNCED_IDS_KEY])
    ? (syncedData[SYNCED_IDS_KEY] as string[])
    : [];
  if (syncedIds.includes(submission.externalSubmissionId)) {
    const pendingCount = await dequeuePendingSubmission(submission.externalSubmissionId);
    const duplicateState: SubmissionSyncState = {
      status: "duplicate",
      lastSynced: {
        externalSubmissionId: submission.externalSubmissionId,
        problemSlug: submission.problemSlug,
        outcome: submission.outcome,
        language: submission.language,
        submittedAt: submission.submittedAt,
        deduplicated: true,
        syncedAt: new Date().toISOString(),
      },
      pendingCount,
      error: null,
    };
    await storageSet({ [SYNC_STATE_KEY]: duplicateState });
    broadcastSubmissionSyncState(duplicateState);
    return duplicateState;
  }

  broadcastSubmissionSyncState({ ...currentState, status: "syncing", error: null });
  logSyncStage("backend_request_initiated", {
    externalSubmissionId: submission.externalSubmissionId,
    problemSlug: submission.problemSlug,
    outcome: submission.outcome,
    language: submission.language,
  });

  try {
    const resolveResp = await fetchImpl(`${config.apiBaseUrl}/api/v1/problems/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        provider: "leetcode",
        problem_slug: submission.problemSlug,
        title: submission.problemTitle ?? undefined,
      }),
    });

    if (resolveResp.status === 401) {
      const pendingCount = await enqueuePendingSubmission(submission);
      const authState: SubmissionSyncState = {
        status: "auth_required",
        lastSynced: currentState.lastSynced ?? null,
        pendingCount,
        error: "Authentication expired. Reconnect your account and retry sync.",
      };
      await storageSet({ [SYNC_STATE_KEY]: authState });
      broadcastSubmissionSyncState(authState);
      return authState;
    }

    if (!resolveResp.ok) {
      throw new Error(`Failed to resolve problem (${resolveResp.status})`);
    }
    const problem = (await resolveResp.json()) as { id: string };

    const metadata: Record<string, unknown> = { source: submission.source };
    if (submission.runtimeDisplay) metadata.runtime_display = submission.runtimeDisplay;
    if (submission.memoryDisplay) metadata.memory_display = submission.memoryDisplay;

    const subResp = await fetchImpl(`${config.apiBaseUrl}/api/v1/submissions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        problem_id: problem.id,
        provider: "leetcode_extension",
        external_submission_id: submission.externalSubmissionId,
        language: submission.language,
        outcome: submission.outcome,
        submitted_at: submission.submittedAt,
        metadata,
      }),
    });

    logSyncStage("backend_response_received", {
      httpStatus: subResp.status,
      externalSubmissionId: submission.externalSubmissionId,
    });

    if (subResp.status === 401) {
      const pendingCount = await enqueuePendingSubmission(submission);
      const authState: SubmissionSyncState = {
        status: "auth_required",
        lastSynced: currentState.lastSynced ?? null,
        pendingCount,
        error: "Authentication expired. Reconnect your account and retry sync.",
      };
      await storageSet({ [SYNC_STATE_KEY]: authState });
      broadcastSubmissionSyncState(authState);
      return authState;
    }

    if (!subResp.ok) {
      throw new Error(`Backend rejected submission (${subResp.status})`);
    }

    const saved = (await subResp.json()) as {
      id: string;
      deduplicated?: boolean;
      outcome?: DetectedSubmissionEvent["outcome"];
      language?: string;
      submitted_at?: string;
    };

    const nextIds = [
      submission.externalSubmissionId,
      ...syncedIds.filter((id) => id !== submission.externalSubmissionId),
    ].slice(0, 200);
    await storageSet({ [SYNCED_IDS_KEY]: nextIds });
    const pendingCount = await dequeuePendingSubmission(submission.externalSubmissionId);

    const record: SubmissionSyncRecord = {
      submissionId: saved.id,
      externalSubmissionId: submission.externalSubmissionId,
      problemSlug: submission.problemSlug,
      outcome: saved.outcome ?? submission.outcome,
      language: saved.language ?? submission.language,
      submittedAt: saved.submitted_at ?? submission.submittedAt,
      deduplicated: Boolean(saved.deduplicated),
      syncedAt: new Date().toISOString(),
    };

    logSyncStage("submission_saved", {
      submissionId: record.submissionId,
      externalSubmissionId: record.externalSubmissionId,
      deduplicated: record.deduplicated,
      outcome: record.outcome,
    });

    const finalState: SubmissionSyncState = {
      status: record.deduplicated ? "duplicate" : "saved",
      lastSynced: record,
      pendingCount,
      error: null,
    };
    await storageSet({ [SYNC_STATE_KEY]: finalState });
    broadcastSubmissionSyncState(finalState);
    return finalState;
  } catch (err) {
    const pendingCount = await enqueuePendingSubmission(submission);
    const errState: SubmissionSyncState = {
      status: "queued",
      lastSynced: currentState.lastSynced ?? null,
      pendingCount,
      error:
        err instanceof Error
          ? `${err.message}. Queued safely for retry.`
          : "Network error saving submission. Queued safely for retry.",
    };
    await storageSet({ [SYNC_STATE_KEY]: errState });
    broadcastSubmissionSyncState(errState);
    return errState;
  }
}

export async function retryQueuedSubmissions(
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<SubmissionSyncState> {
  const queueData = await storageGet(PENDING_QUEUE_KEY);
  const queue = Array.isArray(queueData[PENDING_QUEUE_KEY])
    ? (queueData[PENDING_QUEUE_KEY] as DetectedSubmissionEvent[])
    : [];
  if (queue.length === 0) {
    return getSubmissionSyncState();
  }
  let latest = await getSubmissionSyncState();
  for (const item of [...queue].reverse()) {
    latest = await syncDetectedSubmission(item, fetchImpl);
    if (latest.status === "auth_required" || latest.status === "queued") {
      break;
    }
  }
  return latest;
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      return false;
    }

    if (message.type === "TRACKWISE_SW_TAB_META_CHANGED" && sender.tab?.active) {
      const meta = message.meta as PageMetaResult | undefined;
      if (meta) {
        chrome.runtime
          .sendMessage({ type: "TRACKWISE_SP_ACTIVE_TAB_UPDATED", meta })
          .catch(() => {});
      }
      return false;
    }

    if (message.type === "TRACKWISE_SW_GET_ACTIVE_PROBLEM") {
      (async () => {
        try {
          const result = await getActiveTabMeta();
          sendResponse({ ok: true, ...result });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to inspect active tab.",
          });
        }
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_EXTRACT_EDITOR") {
      (async () => {
        try {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tab?.id || !isLeetCodeUrl(tab.url)) {
            sendResponse({
              ok: false,
              code: "",
              language: "cpp",
              reason: "unsupported_tab",
            } satisfies EditorExtractResult);
            return;
          }
          const extracted = await extractFromTabFrameOrFallback(tab.id);
          sendResponse(extracted);
        } catch {
          sendResponse({
            ok: false,
            code: "",
            language: "cpp",
            reason: "content_script_unavailable",
          } satisfies EditorExtractResult);
        }
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_SUBMISSION_DETECTED") {
      const submission = message.submission as DetectedSubmissionEvent | undefined;
      if (!submission?.externalSubmissionId || !submission?.problemSlug) {
        sendResponse({ ok: false, error: "Invalid submission event." });
        return false;
      }
      (async () => {
        const state = await syncDetectedSubmission(submission);
        sendResponse({ ok: true, state });
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_GET_SYNC_STATE") {
      (async () => {
        const state = await getSubmissionSyncState();
        sendResponse({ ok: true, state });
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_RETRY_SUBMISSIONS") {
      (async () => {
        const state = await retryQueuedSubmissions();
        sendResponse({ ok: true, state });
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_SYNC_30D_SUBMISSIONS") {
      (async () => {
        try {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tab?.id || !isLeetCodeUrl(tab.url)) {
            sendResponse({
              ok: false,
              error: "Open a leetcode.com tab while signed in to import 30 days of submissions.",
            });
            return;
          }
          const sendBatchFetch = async (): Promise<{
            ok: boolean;
            submissions: DetectedSubmissionEvent[];
          } | null> => {
            try {
              return (await chrome.tabs.sendMessage(
                tab.id!,
                { type: "TRACKWISE_FETCH_30D_SUBMISSIONS", days: 30 },
                { frameId: 0 },
              )) as { ok: boolean; submissions: DetectedSubmissionEvent[] };
            } catch {
              return null;
            }
          };

          let bridgeRes = await sendBatchFetch();
          if (!bridgeRes) {
            const injected = await ensureInjectedOnLeetCodeTab(tab.id);
            if (injected) bridgeRes = await sendBatchFetch();
          }
          const events = bridgeRes?.submissions ?? [];
          if (events.length === 0) {
            sendResponse({
              ok: false,
              error:
                "No submissions found in the last 30 days on your signed-in LeetCode session.",
            });
            return;
          }

          const config = await loadExtensionConfig();
          const token = await getValidAccessToken(config);
          if (!token) {
            sendResponse({ ok: false, error: "Sign in to Trackwise before syncing." });
            return;
          }

          const resp = await fetch(`${config.apiBaseUrl}/api/v1/sync/leetcode_public`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              items: events.slice(0, 100).map((ev) => ({
                problem_slug: ev.problemSlug,
                problem_title: ev.problemTitle ?? undefined,
                external_submission_id: ev.externalSubmissionId,
                language: ev.language,
                outcome: ev.outcome,
                submitted_at: ev.submittedAt,
                metadata: { source: ev.source },
              })),
            }),
          });
          if (!resp.ok) {
            sendResponse({ ok: false, error: `Sync failed (${resp.status}).` });
            return;
          }
          const summary = (await resp.json()) as {
            imported_count: number;
            duplicate_count: number;
          };
          const latestEv = events[0];
          const batchState: SubmissionSyncState = {
            status: summary.imported_count > 0 ? "saved" : "duplicate",
            lastSynced: {
              externalSubmissionId: latestEv.externalSubmissionId,
              problemSlug: latestEv.problemSlug,
              outcome: latestEv.outcome,
              language: latestEv.language,
              submittedAt: latestEv.submittedAt,
              deduplicated: summary.imported_count === 0,
              syncedAt: new Date().toISOString(),
            },
            pendingCount: 0,
            error: null,
          };
          await storageSet({ [SYNC_STATE_KEY]: batchState });
          broadcastSubmissionSyncState(batchState);
          sendResponse({
            ok: true,
            state: batchState,
            importedCount: summary.imported_count,
            duplicateCount: summary.duplicate_count,
          });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Failed 30-day sync.",
          });
        }
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_SYNC_LATEST_SUBMISSION") {
      (async () => {
        try {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tab?.id || !isLeetCodeUrl(tab.url)) {
            sendResponse({
              ok: false,
              error: "Open a supported LeetCode problem tab before fetching submissions.",
            });
            return;
          }
          const slug = parseLeetCodeTabUrl(tab.url, tab.title).slug;
          const sendFetch = async (): Promise<{
            ok: boolean;
            submission?: DetectedSubmissionEvent | null;
            reason?: string;
          } | null> => {
            try {
              return (await chrome.tabs.sendMessage(
                tab.id!,
                { type: "TRACKWISE_FETCH_LATEST_SUBMISSION", problemSlug: slug },
                { frameId: 0 },
              )) as {
                ok: boolean;
                submission?: DetectedSubmissionEvent | null;
                reason?: string;
              };
            } catch {
              return null;
            }
          };

          let bridgeRes = await sendFetch();
          if (!bridgeRes) {
            const injected = await ensureInjectedOnLeetCodeTab(tab.id);
            if (injected) {
              bridgeRes = await sendFetch();
            }
          }
          if (!bridgeRes?.ok || !bridgeRes.submission) {
            sendResponse({
              ok: false,
              error:
                "No recent LeetCode submission verdict found for this problem yet. Submit on LeetCode first or sync via Trackwise Settings.",
            });
            return;
          }
          const state = await syncDetectedSubmission(bridgeRes.submission);
          sendResponse({ ok: true, state });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Failed to sync latest submission.",
          });
        }
      })();
      return true;
    }

    if (message.type === "TRACKWISE_SW_SET_HINT_LEVEL") {
      (async () => {
        const slug = String(message.slug ?? "");
        const level = Number(message.level ?? 1);
        if (slug) {
          const existing = await chrome.storage.local.get(HINT_STATE_KEY);
          const map = (existing[HINT_STATE_KEY] as Record<string, number> | undefined) ?? {};
          map[slug] = level;
          await chrome.storage.local.set({ [HINT_STATE_KEY]: map });
        }
        sendResponse({ ok: true });
      })();
      return true;
    }

    return false;
  });
}
