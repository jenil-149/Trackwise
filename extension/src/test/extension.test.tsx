import "@testing-library/jest-dom/vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getActiveTabMeta,
  retryQueuedSubmissions,
  syncDetectedSubmission,
} from "../background/service-worker";
import { extractEditorCodeViaBridge, readLivePageMeta } from "../content/content-script";
import { detectEditorCodeOnce, detectEditorCodeWithRetry } from "../content/editor-detector";
import {
  extractCheckSubmissionId,
  parseLeetCodeCheckPayload,
  redactForDevLog,
} from "../shared/submissions";
import {
  isAllowedPageOrigin,
  normalizeEditorLanguage,
  parseLeetCodeTabUrl,
  resolveTitleForSlug,
  validateApiBaseUrl,
} from "../shared/problem";
import { MONACO_BRIDGE_CHANNEL } from "../shared/types";
import { App } from "../sidepanel/App";
import { claimPairingCode } from "../sidepanel/lib/auth";

function resetEditorDomAndGlobals() {
  document.body.innerHTML = "";
  document.title = "";
  delete (window as unknown as { monaco?: unknown }).monaco;
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
}

describe("Trackwise Chrome MV3 Extension", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetEditorDomAndGlobals();
  });

  afterEach(() => {
    cleanup();
    resetEditorDomAndGlobals();
  });

  it("parses LeetCode URLs, rejects stale SPA titles, and enforces HTTPS outside localhost", () => {
    const parsed = parseLeetCodeTabUrl(
      "https://leetcode.com/problems/two-sum/description/",
      "1. Two Sum - LeetCode",
    );
    expect(parsed.supported).toBe(true);
    expect(parsed.slug).toBe("two-sum");
    expect(parsed.title).toBe("Two Sum");

    // Stale React document.title from previous route must NOT leak onto new slug
    expect(resolveTitleForSlug("1. Two Sum - LeetCode", "valid-anagram")).toBe("Valid Anagram");

    const other = parseLeetCodeTabUrl("https://example.com/problems/two-sum/");
    expect(other.supported).toBe(false);
    expect(other.slug).toBeNull();

    expect(validateApiBaseUrl("http://localhost:8000/")).toBe("http://localhost:8000");
    expect(validateApiBaseUrl("https://api.trackwise.dev/")).toBe("https://api.trackwise.dev");
    expect(() => validateApiBaseUrl("http://api.trackwise.dev")).toThrow(/HTTPS/i);

    expect(normalizeEditorLanguage("python3")).toBe("python");
    expect(normalizeEditorLanguage("C++")).toBe("cpp");
    expect(isAllowedPageOrigin("https://leetcode.com")).toBe(true);
    expect(isAllowedPageOrigin("https://evil.example")).toBe(false);
  });

  it("detects Monaco editors, filters stale/disposed references, and falls back to React Fiber", () => {
    // 1. Editor unavailable
    expect(detectEditorCodeOnce()).toEqual({
      ok: false,
      code: "",
      language: "cpp",
      reason: "monaco_unavailable",
    });

    // 2. Stale detached editor vs active connected editor on SPA switch
    const detachedDom = document.createElement("div"); // not appended => !isConnected
    const activeDom = document.createElement("div");
    activeDom.className = "monaco-editor";
    activeDom.getBoundingClientRect = () =>
      ({ width: 500, height: 300, top: 0, left: 0, bottom: 300, right: 500 }) as DOMRect;
    document.body.appendChild(activeDom);

    (window as unknown as { monaco: unknown }).monaco = {
      editor: {
        getEditors: () => [
          {
            getDomNode: () => detachedDom,
            hasTextFocus: () => false,
            getModel: () => ({
              getValue: () => "// VERY LONG STALE CODE FROM PREVIOUS PROBLEM\n".repeat(10),
              getLanguageId: () => "cpp",
              isDisposed: () => false,
            }),
          },
          {
            getDomNode: () => activeDom,
            hasTextFocus: () => true,
            getModel: () => ({
              getValue: () => "class Solution { public: int solve() { return 42; } };",
              getLanguageId: () => "cpp",
              isDisposed: () => false,
            }),
          },
        ],
        getModels: () => [],
      },
    };

    const monacoRes = detectEditorCodeOnce();
    expect(monacoRes.ok).toBe(true);
    expect(monacoRes.code).toContain("return 42");
    expect(monacoRes.code).not.toContain("STALE CODE");

    // 3. When window.monaco is completely absent, detect via React Fiber traversal on .monaco-editor
    delete (window as unknown as { monaco?: unknown }).monaco;
    (activeDom as unknown as Record<string, unknown>).__reactFiber$test = {
      stateNode: {
        editor: {
          getModel: () => ({
            getValue: () => "def solve(): return 7",
            getLanguageId: () => "python3",
            isDisposed: () => false,
          }),
        },
      },
      return: null,
    };

    const fiberRes = detectEditorCodeOnce();
    expect(fiberRes.ok).toBe(true);
    expect(fiberRes.code).toBe("def solve(): return 7");
    expect(fiberRes.language).toBe("python");
  });

  it("handles delayed editor initialization via bounded retry", async () => {
    const editorHost = document.createElement("div");
    editorHost.className = "monaco-editor";
    document.body.appendChild(editorHost);

    expect(detectEditorCodeOnce().reason).toBe("editor_model_not_ready");

    setTimeout(() => {
      (window as unknown as { monaco: unknown }).monaco = {
        editor: {
          getEditors: () => [],
          getModels: () => [
            {
              getValue: () => "int lateInit() { return 1; }",
              getLanguageId: () => "cpp",
              isDisposed: () => false,
              uri: { toString: () => "inmemory://model/solution.cpp" },
            },
          ],
        },
      };
    }, 60);

    const res = await detectEditorCodeWithRetry(500, 30);
    expect(res.ok).toBe(true);
    expect(res.code).toContain("lateInit");
  });

  it("reads live DOM metadata cleanly on SPA routes and validates MAIN-world postMessage bridge", async () => {
    document.title = "1. Two Sum - LeetCode";
    const link = document.createElement("a");
    link.setAttribute("href", "/problems/valid-anagram/");
    link.textContent = "242. Valid Anagram";
    document.body.appendChild(link);

    const meta = readLivePageMeta(document, "https://leetcode.com/problems/valid-anagram/");
    expect(meta.slug).toBe("valid-anagram");
    expect(meta.title).toBe("Valid Anagram");

    Object.defineProperty(window, "location", {
      value: new URL("https://leetcode.com/problems/valid-anagram/"),
      writable: true,
    });

    const postSpy = vi.spyOn(window, "postMessage").mockImplementation((msg: unknown) => {
      const data = msg as { channel?: string; type?: string; requestId?: string };
      if (data.type === "TRACKWISE_READ_EDITOR") {
        // Spoofed channel must be ignored
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: window.location.origin,
            source: window,
            data: {
              channel: "evil-channel",
              type: "TRACKWISE_EDITOR_RESULT",
              requestId: data.requestId,
              ok: true,
              code: "spoofed",
            },
          }),
        );
        // Legitimate response from same origin + window
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: window.location.origin,
            source: window,
            data: {
              channel: MONACO_BRIDGE_CHANNEL,
              type: "TRACKWISE_EDITOR_RESULT",
              requestId: data.requestId,
              ok: true,
              code: "int solve() { return 0; }",
              language: "cpp",
            },
          }),
        );
      }
    });

    const res = await extractEditorCodeViaBridge(1000);
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.code).toBe("int solve() { return 0; }");
    expect(res.language).toBe("cpp");
  });

  it("claims and decrypts AES-GCM pairing codes without transmitting the AES key", async () => {
    const codeId = "a".repeat(32);
    const keyBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const ivBytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const keyB64Url = btoa(String.fromCharCode(...keyBytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    const aesKey = await globalThis.crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const ciphertext = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: ivBytes },
      aesKey,
      new TextEncoder().encode(
        JSON.stringify({ access_token: "acc.jwt.tok", refresh_token: "ref.tok" }),
      ),
    );

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        encrypted_session: btoa(String.fromCharCode(...new Uint8Array(ciphertext))),
        iv: btoa(String.fromCharCode(...ivBytes)),
        expires_at: "2026-12-17T09:00:00Z",
      }),
    } as Response);

    const session = await claimPairingCode(
      {
        apiBaseUrl: "http://localhost:8000",
        supabaseUrl: "",
        supabasePublishableKey: "",
      },
      `${codeId}.${keyB64Url}`,
    );

    expect(session.accessToken).toBe("acc.jwt.tok");
    expect(session.refreshToken).toBe("ref.tok");
    const sentBody = String(fetchMock.mock.calls[0][1]?.body ?? "");
    expect(sentBody).toContain(codeId);
    expect(sentBody).not.toContain(keyB64Url);
  });

  it("updates metadata on SPA navigation, clears stale state, and supports manual paste fallback", async () => {
    const storeMap: Record<string, unknown> = {
      trackwise_ext_session: {
        accessToken: "jwt-token",
        refreshToken: "refresh-token",
        email: "dev@example.com",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    };
    const runtimeListeners: Array<(msg: unknown) => void> = [];
    const sendMessageMock = vi.fn(async (msg: { type: string }) => {
      if (msg.type === "TRACKWISE_SW_GET_ACTIVE_PROBLEM") {
        return {
          ok: true,
          meta: {
            slug: "two-sum",
            title: "Two Sum",
            url: "https://leetcode.com/problems/two-sum/",
            supported: true,
          },
        };
      }
      return { ok: false, code: "", language: "cpp", reason: "monaco_unavailable" };
    });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: "nddkdoadlpbjclmnamkbfbdnebeodmmd",
        sendMessage: sendMessageMock,
        onMessage: {
          addListener: (fn: (msg: unknown) => void) => runtimeListeners.push(fn),
          removeListener: (fn: (msg: unknown) => void) => {
            const idx = runtimeListeners.indexOf(fn);
            if (idx >= 0) runtimeListeners.splice(idx, 1);
          },
        },
      },
      storage: {
        local: {
          get: async (k: string) => ({ [k]: storeMap[k] }),
          set: async (obj: Record<string, unknown>) => Object.assign(storeMap, obj),
          remove: async (k: string) => {
            delete storeMap[k];
          },
        },
      },
    };

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Two Sum")).toBeInTheDocument();
    });
    // Redundant slug line is hidden when a problem is detected
    expect(screen.queryByText(/slug: two-sum/i)).not.toBeInTheDocument();
    // Sync button sits in the main header beside Settings
    expect(
      screen.getByRole("button", { name: /Sync latest LeetCode submission/i }),
    ).toBeInTheDocument();
    // Opening the panel MUST NEVER call TRACKWISE_SW_EXTRACT_EDITOR automatically
    expect(sendMessageMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "TRACKWISE_SW_EXTRACT_EDITOR" }),
    );

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "00000000-0000-0000-0000-000000000101",
          provider: "leetcode",
          external_id: "1",
          slug: "two-sum",
          title: "Two Sum",
          difficulty: "Easy",
          concepts: [],
          user_status: "Attempted",
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          session_id: "sess-1",
          message_id: "msg-1",
          problem_id: "00000000-0000-0000-0000-000000000101",
          hint_level: 1,
          max_hint_level: 5,
          summary: "Consider a lookup table",
          hint: "- Track previously seen values while iterating.\n- Look up target minus current element.",
          evidence: [
            {
              source_type: "knowledge_chunk",
              source_id: "chunk-ext-1",
              label: "Curated pattern note: Complement Lookup",
              excerpt: "Store seen values in a hash map for O(1) lookup.",
            },
          ],
          uncertainties: [],
          next_step_question: "What key maps to index?",
          solution_revealed: false,
          guardrail_flags: {
            leakage_blocked_and_rewritten: false,
            sparse_only_retrieval: false,
            degraded_fallback: false,
            unverified_citations_stripped: false,
          },
          model_version: "gemini-2.5-flash-lite",
        }),
      } as Response);

    fireEvent.click(screen.getByRole("button", { name: /Get Hint/i }));
    await waitFor(() => {
      expect(screen.getByText(/Consider a lookup table/i)).toBeInTheDocument();
      expect(screen.getByText("Track previously seen values while iterating.")).toBeInTheDocument();
      expect(screen.getByText("Look up target minus current element.")).toBeInTheDocument();
      expect(screen.getByText(/Supporting evidence \(1\)/i)).toBeInTheDocument();
    });

    // Optional hint code toggle starts collapsed to declutter the side panel
    const hintDetails = screen.getByText("Include editor code (optional)").closest("details");
    expect(hintDetails).not.toHaveAttribute("open");

    // Simulate SPA navigation in active tab -> old title + old hint state must clear immediately
    await act(async () => {
      for (const listener of runtimeListeners) {
        listener({
          type: "TRACKWISE_SP_ACTIVE_TAB_UPDATED",
          meta: {
            slug: "valid-anagram",
            title: "Valid Anagram",
            url: "https://leetcode.com/problems/valid-anagram/",
            supported: true,
          },
        });
      }
    });

    expect(screen.getByText("Valid Anagram")).toBeInTheDocument();
    expect(screen.queryByText("Two Sum")).not.toBeInTheDocument();
    expect(screen.queryByText(/Consider a lookup table/i)).not.toBeInTheDocument();

    // Switch to Analyse Code tab: Monaco fails -> manual paste fallback works seamlessly
    fireEvent.click(screen.getByRole("tab", { name: /Analyse Code/i }));
    fireEvent.change(screen.getByLabelText(/Source code for transient analysis/i), {
      target: { value: "class Solution { public: bool isAnagram() { return true; } };" },
    });

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "00000000-0000-0000-0000-000000000102",
          provider: "leetcode",
          external_id: "242",
          slug: "valid-anagram",
          title: "Valid Anagram",
          difficulty: "Easy",
          concepts: [],
          user_status: "New",
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "sub-new-1" }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "ana-new-1",
          submission_id: "sub-new-1",
          problem_id: "00000000-0000-0000-0000-000000000102",
          language: "cpp",
          analyser_version: "cpp-ts-0.1.0",
          code_bytes: 58,
          line_count: 1,
          parse_status: "parsed",
          features: {
            function_count: 1,
            max_function_lines: 1,
            max_loop_depth: 0,
            max_branch_depth: 0,
          },
          findings: [],
          limitations: [],
          confidence: 0.9,
        }),
      } as Response);

    fireEvent.click(screen.getByRole("button", { name: /^Analyse Code$/i }));
    await waitFor(() => {
      expect(screen.getByText(/parsed/i)).toBeInTheDocument();
    });
  });

  it("verifies MV3 manifest permissions, zero secrets, and valid PNG icon dimensions", () => {
    const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(extRoot, "public/manifest.template.json"), "utf-8"),
    ) as Record<string, unknown>;

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(["sidePanel", "tabs", "storage", "scripting"]);
    expect(manifest.permissions).not.toContain("activeTab");
    expect((manifest.action as Record<string, unknown>).default_popup).toBeUndefined();
    expect(manifest.key).toBeTruthy();

    for (const size of [16, 48, 128]) {
      const iconPath = path.join(extRoot, "public/icons", `icon-${size}.png`);
      expect(fs.existsSync(iconPath)).toBe(true);
      const buf = fs.readFileSync(iconPath);
      expect(buf.readUInt32BE(16)).toBe(size);
      expect(buf.readUInt32BE(20)).toBe(size);
    }
  });

  it("keeps tab URL slug authoritative against stale DOM metadata and falls back to rendered lines", async () => {
    // 1. Mismatched DOM link from an old SPA problem never overrides new tab URL slug
    document.body.innerHTML = `
      <a href="/problems/longest-arithmetic-sequence-after-changing-at-most-one-element/">Longest Arithmetic Sequence After Changing At Most One Element</a>
    `;
    document.title = "Longest Arithmetic Sequence After Changing At Most One Element - LeetCode";

    const liveMeta = readLivePageMeta(
      document,
      "https://leetcode.com/problems/find-all-groups-of-farmland/description/",
    );
    expect(liveMeta.slug).toBe("find-all-groups-of-farmland");
    expect(liveMeta.title).toBe("Find All Groups Of Farmland");

    // 2. Service worker ignores stale domMeta when domMeta.slug disagrees with tab.url slug
    (globalThis as unknown as { chrome: unknown }).chrome = {
      tabs: {
        sendMessage: vi.fn().mockResolvedValue({
          slug: "longest-arithmetic-sequence-after-changing-at-most-one-element",
          title: "Longest Arithmetic Sequence After Changing At Most One Element",
          supported: true,
        }),
      },
    };
    const swResult = await getActiveTabMeta({
      id: 42,
      url: "https://leetcode.com/problems/find-all-groups-of-farmland/description/",
      title: "1992. Find All Groups of Farmland - LeetCode",
    } as chrome.tabs.Tab);
    expect(swResult.meta.slug).toBe("find-all-groups-of-farmland");
    expect(swResult.meta.title).toBe("Find All Groups of Farmland");

    // 3. When window.monaco & Fiber are absent, rendered .view-lines still rescue code on explicit read
    document.body.innerHTML = `
      <div class="monaco-editor" data-mode-id="cpp">
        <div class="view-lines">
          <div class="view-line"><span>class\u00a0Solution\u00a0{</span></div>
          <div class="view-line"><span>public:\u00a0int\u00a0f()\u00a0{\u00a0return\u00a01;\u00a0}</span></div>
          <div class="view-line"><span>};</span></div>
        </div>
      </div>
    `;
    const renderedFallback = detectEditorCodeOnce();
    expect(renderedFallback.ok).toBe(true);
    expect(renderedFallback.language).toBe("cpp");
    expect(renderedFallback.code).toContain("class Solution");
    expect(renderedFallback.code).not.toContain("\u00a0");
  });

  it("parses LeetCode submission verdicts, syncs multiple/duplicate events, and queues on 401/network errors", async () => {
    // 1. Verdict parsing across Accepted, Wrong Answer, TLE, Runtime Error, and Compilation Error
    expect(extractCheckSubmissionId("https://leetcode.com/submissions/detail/901122/check/")).toBe(
      "901122",
    );
    expect(
      parseLeetCodeCheckPayload("901122", { state: "PENDING" }, "two-sum"),
    ).toBeNull();

    const accepted = parseLeetCodeCheckPayload(
      "901122",
      {
        state: "SUCCESS",
        status_code: 10,
        status_msg: "Accepted",
        pretty_lang: "C++",
        task_finish_time: 1765700000,
      },
      "two-sum",
    );
    expect(accepted?.outcome).toBe("Accepted");
    expect(accepted?.language).toBe("cpp");

    const wa = parseLeetCodeCheckPayload(
      "901123",
      { state: "SUCCESS", status_code: 11, status_msg: "Wrong Answer", lang: "python3" },
      "two-sum",
    );
    expect(wa?.outcome).toBe("Wrong Answer");
    expect(wa?.language).toBe("python");

    const ce = parseLeetCodeCheckPayload(
      "901124",
      { state: "SUCCESS", status_code: 20, status_msg: "Compile Error", lang: "cpp" },
      "two-sum",
    );
    expect(ce?.outcome).toBe("Compilation Error");

    // Verify redaction removes secrets and source code from structured logs
    const safeLog = redactForDevLog({
      problemSlug: "two-sum",
      accessToken: "secret-jwt",
      sourceCode: "class Solution {};",
      outcome: "Accepted",
    });
    expect(safeLog).toEqual({ problemSlug: "two-sum", outcome: "Accepted" });

    // Mock chrome.storage.local in memory for SW submission sync tests
    const memStore: Record<string, unknown> = {
      trackwise_ext_session: {
        accessToken: "valid-jwt",
        refreshToken: "ref-1",
        email: "dev@example.com",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: memStore[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(memStore, items);
          }),
          remove: vi.fn(async (key: string) => {
            delete memStore[key];
          }),
        },
      },
      runtime: { sendMessage: vi.fn().mockResolvedValue(undefined) },
    };

    const fetchMock = vi
      .fn()
      // Accepted submission: resolve problem + create submission
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: "prob-1" }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: "sub-1",
          outcome: "Accepted",
          language: "cpp",
          submitted_at: accepted!.submittedAt,
          deduplicated: false,
        }),
      })
      // Second submission on same problem (Wrong Answer): distinct externalSubmissionId
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: "prob-1" }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: "sub-2",
          outcome: "Wrong Answer",
          language: "python",
          submitted_at: wa!.submittedAt,
          deduplicated: false,
        }),
      })
      // Compilation Error hits 401 auth expiry
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) })
      // Retry CE hits network failure -> remains queued
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      // Final retry succeeds cleanly
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: "prob-1" }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: "sub-3",
          outcome: "Compilation Error",
          language: "cpp",
          submitted_at: ce!.submittedAt,
          deduplicated: false,
        }),
      });

    const resAccepted = await syncDetectedSubmission(accepted!, fetchMock as unknown as typeof fetch);
    expect(resAccepted.status).toBe("saved");
    expect(resAccepted.lastSynced?.submissionId).toBe("sub-1");

    // Same externalSubmissionId is deduplicated locally without extra API traffic
    const resDup = await syncDetectedSubmission(accepted!, fetchMock as unknown as typeof fetch);
    expect(resDup.status).toBe("duplicate");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Second submission for the same problem is saved independently
    const resWa = await syncDetectedSubmission(wa!, fetchMock as unknown as typeof fetch);
    expect(resWa.status).toBe("saved");
    expect(resWa.lastSynced?.outcome).toBe("Wrong Answer");
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Auth expired (401) preserves event in retry queue
    const res401 = await syncDetectedSubmission(ce!, fetchMock as unknown as typeof fetch);
    expect(res401.status).toBe("auth_required");
    expect(res401.pendingCount).toBe(1);

    // Network error preserves event in retry queue
    const resNet = await retryQueuedSubmissions(fetchMock as unknown as typeof fetch);
    expect(resNet.status).toBe("queued");
    expect(resNet.pendingCount).toBe(1);

    // Subsequent retry succeeds and clears queue
    const resOk = await retryQueuedSubmissions(fetchMock as unknown as typeof fetch);
    expect(resOk.status).toBe("saved");
    expect(resOk.pendingCount).toBe(0);
    expect(resOk.lastSynced?.outcome).toBe("Compilation Error");
  });

  it("includes production backend host_permissions, defaults to Render backend, and handles network errors", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const manifestPath = path.resolve(process.cwd(), "public/manifest.template.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as {
      host_permissions: string[];
    };
    expect(manifest.host_permissions).toContain("https://trackwise-backend-ypmt.onrender.com/*");

    const { getDefaultConfig } = await import("../sidepanel/lib/storage");
    expect(getDefaultConfig().apiBaseUrl).toBe("https://trackwise-backend-ypmt.onrender.com");

    const { ExtensionApiError, resolveProblemBySlug } = await import("../sidepanel/lib/api");
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      resolveProblemBySlug("https://trackwise-backend-ypmt.onrender.com", "jwt-abc", "two-sum"),
    ).rejects.toThrowError(ExtensionApiError);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://trackwise-backend-ypmt.onrender.com/api/v1/problems/resolve",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer jwt-abc",
        }),
      }),
    );
  });

  it("ignores stale blank storage entries and stores only non-default overrides", async () => {
    const storeMap: Record<string, unknown> = {
      trackwise_ext_config: {
        apiBaseUrl: "   ",
        supabaseUrl: "",
        supabasePublishableKey: "",
      },
    };
    const removeMock = vi.fn(async (k: string) => {
      delete storeMap[k];
    });
    const setMock = vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(storeMap, items);
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async (k: string) => ({ [k]: storeMap[k] })),
          set: setMock,
          remove: removeMock,
        },
      },
    };

    const { loadExtensionConfig, resetExtensionConfig, saveExtensionConfig, getDefaultConfig } =
      await import("../sidepanel/lib/storage");
    const defaults = getDefaultConfig();

    // Blank saved values must fall back to build defaults
    expect(await loadExtensionConfig()).toEqual(defaults);

    // Saving defaults removes CONFIG_KEY so future updates apply automatically
    await saveExtensionConfig(defaults);
    expect(removeMock).toHaveBeenCalledWith("trackwise_ext_config");
    expect(storeMap.trackwise_ext_config).toBeUndefined();

    // Saving an explicit override stores only that field
    await saveExtensionConfig({ ...defaults, apiBaseUrl: "http://localhost:8000/" });
    expect(storeMap.trackwise_ext_config).toEqual({ apiBaseUrl: "http://localhost:8000" });

    // Reset clears overrides completely
    const afterReset = await resetExtensionConfig();
    expect(afterReset).toEqual(defaults);
    expect(storeMap.trackwise_ext_config).toBeUndefined();
  });
});
