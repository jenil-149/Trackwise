// MAIN-world Monaco/editor bridge. Zero chrome.* APIs, zero tokens, zero automatic capture.
// Reads editor models ONLY when explicitly requested via validated postMessage.

import { detectEditorCodeWithRetry } from "./editor-detector";

const CHANNEL = "trackwise-monaco-bridge";
const INSTALLED_KEY = "__trackwisePageBridgeInstalled";

if (!(window as unknown as Record<string, unknown>)[INSTALLED_KEY]) {
  (window as unknown as Record<string, unknown>)[INSTALLED_KEY] = true;

  window.addEventListener("message", async (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }
    const data = event.data as Record<string, unknown> | null;
    if (
      !data ||
      data.channel !== CHANNEL ||
      data.type !== "TRACKWISE_READ_EDITOR" ||
      typeof data.requestId !== "string" ||
      !data.requestId
    ) {
      return;
    }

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
  });
}
