// MAIN-world Monaco/editor & submission observer bridge.
// Zero chrome.* APIs, zero tokens, zero automatic source-code capture.

import {
  extractCheckSubmissionId,
  extractProblemSlugFromUrl,
  logSyncStage,
  normalizeSubmissionOutcome,
  parseLeetCodeCheckPayload,
} from "../shared/submissions";
import type { DetectedSubmissionEvent } from "../shared/types";
import { detectEditorCodeWithRetry } from "./editor-detector";

const CHANNEL = "trackwise-monaco-bridge";
const INSTALLED_KEY = "__trackwisePageBridgeInstalled";
const FETCH_HOOKED_KEY = "__trackwiseSubmissionFetchHooked";

const pendingSubmitSlugs = new Map<string, string>();
const recentSubmissionsBySlug = new Map<string, DetectedSubmissionEvent>();
const emittedSubmissionIds = new Set<string>();

function emitDetectedSubmission(sub: DetectedSubmissionEvent): void {
  recentSubmissionsBySlug.set(sub.problemSlug, sub);
  if (emittedSubmissionIds.has(sub.externalSubmissionId)) {
    return;
  }
  emittedSubmissionIds.add(sub.externalSubmissionId);
  if (emittedSubmissionIds.size > 100) {
    const oldest = emittedSubmissionIds.values().next().value;
    if (oldest) emittedSubmissionIds.delete(oldest);
  }
  logSyncStage("submission_detected", {
    externalSubmissionId: sub.externalSubmissionId,
    problemSlug: sub.problemSlug,
    outcome: sub.outcome,
    source: sub.source,
  });
  window.postMessage(
    {
      channel: CHANNEL,
      type: "TRACKWISE_SUBMISSION_DETECTED",
      submission: sub,
    },
    window.location.origin,
  );
}

export function installSubmissionObserver(targetWindow: Window = window): void {
  const winRecord = targetWindow as unknown as Record<string, unknown>;
  if (winRecord[FETCH_HOOKED_KEY] || typeof targetWindow.fetch !== "function") {
    return;
  }
  winRecord[FETCH_HOOKED_KEY] = true;

  const originalFetch = targetWindow.fetch.bind(targetWindow);
  targetWindow.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const response = await originalFetch(input, init);
    try {
      const submitSlug =
        requestUrl.includes("/submit") ? extractProblemSlugFromUrl(requestUrl) : null;
      const checkSubId = extractCheckSubmissionId(requestUrl);

      if (submitSlug && response.ok) {
        const cloned = response.clone();
        cloned
          .json()
          .then((body: unknown) => {
            if (body && typeof body === "object" && "submission_id" in body) {
              const sid = String((body as { submission_id: unknown }).submission_id);
              if (sid) pendingSubmitSlugs.set(sid, submitSlug);
            }
          })
          .catch(() => {});
      } else if (checkSubId && response.ok) {
        const cloned = response.clone();
        cloned
          .json()
          .then((body: unknown) => {
            if (!body || typeof body !== "object") return;
            const fallbackSlug =
              pendingSubmitSlugs.get(checkSubId) ??
              extractProblemSlugFromUrl(targetWindow.location.href);
            const parsed = parseLeetCodeCheckPayload(
              checkSubId,
              body as Record<string, unknown>,
              fallbackSlug,
            );
            if (parsed) {
              pendingSubmitSlugs.delete(checkSubId);
              emitDetectedSubmission(parsed);
            }
          })
          .catch(() => {});
      }
    } catch {
      // Never interfere with LeetCode's own network calls.
    }
    return response;
  };
}

async function fetchRecent30DaySubmissionsOnPage(
  days = 30,
): Promise<DetectedSubmissionEvent[]> {
  const cutoffSec = Math.floor(Date.now() / 1000) - days * 86_400;
  const collected: DetectedSubmissionEvent[] = [];
  const seenIds = new Set<string>();

  const pushEntry = (
    entry: Record<string, unknown>,
    fallbackStatus?: string,
  ): number | null => {
    const rawId = entry.id;
    const rawSlug = entry.titleSlug;
    const slug = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
    if (!rawId || !slug) return null;
    const extId = String(rawId);
    const tsNum = Number(entry.timestamp ?? 0);
    if (Number.isFinite(tsNum) && tsNum > 0 && tsNum < cutoffSec) {
      return tsNum;
    }
    if (seenIds.has(extId)) return Number.isFinite(tsNum) ? tsNum : null;
    seenIds.add(extId);
    collected.push({
      externalSubmissionId: extId,
      problemSlug: slug,
      problemTitle: typeof entry.title === "string" ? entry.title : undefined,
      outcome: normalizeSubmissionOutcome(
        typeof entry.statusDisplay === "string"
          ? entry.statusDisplay
          : fallbackStatus ?? null,
      ),
      language: typeof entry.lang === "string" && entry.lang ? entry.lang : "unknown",
      submittedAt:
        Number.isFinite(tsNum) && tsNum > 0
          ? new Date(tsNum * 1000).toISOString()
          : new Date().toISOString(),
      source: "leetcode_graphql_latest",
    });
    return Number.isFinite(tsNum) ? tsNum : null;
  };

  try {
    for (let page = 0; page < 5; page += 1) {
      const resp = await fetch("/graphql", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `
            query extSubmissionList($offset: Int!, $limit: Int!) {
              submissionList(offset: $offset, limit: $limit) {
                hasNext
                submissions {
                  id
                  title
                  titleSlug
                  timestamp
                  statusDisplay
                  lang
                }
              }
            }
          `,
          variables: { offset: page * 20, limit: 20 },
        }),
      });
      if (!resp.ok) break;
      const body = (await resp.json()) as {
        data?: {
          submissionList?: {
            hasNext?: boolean;
            submissions?: Array<Record<string, unknown>>;
          } | null;
        };
      };
      const subList = body?.data?.submissionList;
      const rows = subList?.submissions ?? [];
      if (rows.length === 0) break;

      let reachedOlder = false;
      for (const row of rows) {
        const ts = pushEntry(row);
        if (ts !== null && ts > 0 && ts < cutoffSec) {
          reachedOlder = true;
        }
      }
      if (reachedOlder || !subList?.hasNext) break;
    }
  } catch {
    // Fallback cleanly below to recentSubmissionList
  }

  if (collected.length === 0) {
    try {
      const userResp = await fetch("/graphql", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: "query globalUserStatus { userStatus { username } }",
          variables: {},
        }),
      });
      if (userResp.ok) {
        const userJson = (await userResp.json()) as {
          data?: { userStatus?: { username?: string | null } };
        };
        const username = userJson?.data?.userStatus?.username?.trim();
        if (username) {
          const subResp = await fetch("/graphql", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: `
                query extRecentFallback($username: String!, $limit: Int!) {
                  recentSubmissionList(username: $username, limit: $limit) {
                    id title titleSlug timestamp statusDisplay lang
                  }
                  recentAcSubmissionList(username: $username, limit: $limit) {
                    id title titleSlug timestamp
                  }
                }
              `,
              variables: { username, limit: 50 },
            }),
          });
          if (subResp.ok) {
            const subJson = (await subResp.json()) as {
              data?: {
                recentSubmissionList?: Array<Record<string, unknown>>;
                recentAcSubmissionList?: Array<Record<string, unknown>>;
              };
            };
            for (const row of subJson?.data?.recentSubmissionList ?? []) pushEntry(row);
            for (const row of subJson?.data?.recentAcSubmissionList ?? []) {
              pushEntry(row, "Accepted");
            }
          }
        }
      }
    } catch {
      // Return whatever collected cleanly
    }
  }

  return collected;
}

async function fetchLatestSubmissionOnPage(
  requestedSlug: string | null,
): Promise<DetectedSubmissionEvent | null> {
  const activeSlug = requestedSlug || extractProblemSlugFromUrl(window.location.href);
  if (activeSlug && recentSubmissionsBySlug.has(activeSlug)) {
    return recentSubmissionsBySlug.get(activeSlug) ?? null;
  }

  // Try LeetCode's same-origin signed-in GraphQL session for recent submission metadata (no cookies stored).
  try {
    const userResp = await fetch("/graphql", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "query globalUserStatus { userStatus { username } }",
        variables: {},
      }),
    });
    if (userResp.ok) {
      const userJson = (await userResp.json()) as {
        data?: { userStatus?: { username?: string | null } };
      };
      const username = userJson?.data?.userStatus?.username?.trim();
      if (username) {
        const subResp = await fetch("/graphql", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: `
              query recentExtSubmissions($username: String!, $limit: Int!) {
                recentSubmissionList(username: $username, limit: $limit) {
                  id title titleSlug timestamp statusDisplay lang
                }
              }
            `,
            variables: { username, limit: 10 },
          }),
        });
        if (subResp.ok) {
          const subJson = (await subResp.json()) as {
            data?: { recentSubmissionList?: Array<Record<string, unknown>> };
          };
          const list = subJson?.data?.recentSubmissionList ?? [];
          const match = activeSlug
            ? list.find((item) => String(item.titleSlug ?? "").toLowerCase() === activeSlug)
            : list[0];
          if (match && match.id && match.titleSlug) {
            const tsNum = Number(match.timestamp ?? 0);
            const sub: DetectedSubmissionEvent = {
              externalSubmissionId: String(match.id),
              problemSlug: String(match.titleSlug).toLowerCase(),
              problemTitle:
                typeof match.title === "string" ? match.title : undefined,
              outcome: normalizeSubmissionOutcome(
                typeof match.statusDisplay === "string" ? match.statusDisplay : null,
              ),
              language:
                typeof match.lang === "string" && match.lang ? match.lang : "unknown",
              submittedAt:
                Number.isFinite(tsNum) && tsNum > 0
                  ? new Date(tsNum * 1000).toISOString()
                  : new Date().toISOString(),
              source: "leetcode_graphql_latest",
            };
            recentSubmissionsBySlug.set(sub.problemSlug, sub);
            return sub;
          }
        }
      }
    }
  } catch {
    // Fallback below to DOM verdict inspection when GraphQL is blocked/offline.
  }

  // Fallback: inspect visible submission verdict badge on /submissions/ or result drawer.
  if (activeSlug) {
    const resultEl = document.querySelector<HTMLElement>(
      '[data-e2e-locator="submission-result"]',
    );
    const resultText = resultEl?.textContent?.trim();
    const matchDetail = window.location.pathname.match(/\/submissions\/(\d+)/);
    if (resultText && matchDetail?.[1]) {
      return {
        externalSubmissionId: matchDetail[1],
        problemSlug: activeSlug,
        outcome: normalizeSubmissionOutcome(resultText),
        language:
          document
            .querySelector<HTMLElement>("[data-mode-id]")
            ?.getAttribute("data-mode-id") ?? "unknown",
        submittedAt: new Date().toISOString(),
        source: "leetcode_dom_fallback",
      };
    }
  }

  return null;
}

if (!(window as unknown as Record<string, unknown>)[INSTALLED_KEY]) {
  (window as unknown as Record<string, unknown>)[INSTALLED_KEY] = true;
  installSubmissionObserver(window);

  window.addEventListener("message", async (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }
    const data = event.data as Record<string, unknown> | null;
    if (
      !data ||
      data.channel !== CHANNEL ||
      typeof data.requestId !== "string" ||
      !data.requestId
    ) {
      return;
    }

    if (data.type === "TRACKWISE_READ_EDITOR") {
      const maxWaitMs =
        typeof data.maxWaitMs === "number" && data.maxWaitMs >= 0 && data.maxWaitMs <= 3000
          ? data.maxWaitMs
          : 1200;

      const result = await detectEditorCodeWithRetry(maxWaitMs, 200);
      window.postMessage(
        {
          channel: CHANNEL,
          type: "TRACKWISE_EDITOR_RESULT",
          requestId: data.requestId,
          ...result,
        },
        window.location.origin,
      );
      return;
    }

    if (data.type === "TRACKWISE_FETCH_LATEST_SUBMISSION") {
      const requestedSlug =
        typeof data.problemSlug === "string" ? data.problemSlug.trim().toLowerCase() : null;
      const submission = await fetchLatestSubmissionOnPage(requestedSlug);
      window.postMessage(
        {
          channel: CHANNEL,
          type: "TRACKWISE_SUBMISSION_FETCH_RESULT",
          requestId: data.requestId,
          ok: Boolean(submission),
          submission,
          reason: submission ? undefined : "no_submission_found",
        },
        window.location.origin,
      );
      return;
    }

    if (data.type === "TRACKWISE_FETCH_30D_SUBMISSIONS") {
      const days = typeof data.days === "number" && data.days > 0 ? data.days : 30;
      const submissions = await fetchRecent30DaySubmissionsOnPage(days);
      window.postMessage(
        {
          channel: CHANNEL,
          type: "TRACKWISE_SUBMISSION_30D_RESULT",
          requestId: data.requestId,
          ok: submissions.length > 0,
          submissions,
        },
        window.location.origin,
      );
    }
  });
}
