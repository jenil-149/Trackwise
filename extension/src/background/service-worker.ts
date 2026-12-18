import { parseLeetCodeTabUrl } from "../shared/problem";
import type { EditorExtractResult, PageMetaResult } from "../shared/types";

const HINT_STATE_KEY = "trackwise_hint_levels";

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
