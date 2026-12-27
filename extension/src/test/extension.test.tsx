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
import { claimPairingCode, getValidAccessToken, signOutExtension } from "../sidepanel/lib/auth";
import {
  HINT_STATE_KEY,
  loadExtensionConfig,
  PENDING_QUEUE_KEY,
  SESSION_KEY,
  SYNC_STATE_KEY,
  SYNCED_IDS_KEY,
} from "../sidepanel/lib/storage";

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

    // Optional hint code toggle starts collapsed; opt in before navigating to verify consent resets
    const hintDetails = screen.getByText("Include editor code (optional)").closest("details");
    expect(hintDetails).not.toHaveAttribute("open");
    const hintConsentCheckbox = screen.getByRole("checkbox", {
      name: /Send editor code for review & pattern tracking/i,
    });
    fireEvent.click(hintConsentCheckbox);
    expect(hintConsentCheckbox).toBeChecked();

    // Simulate SPA navigation in active tab -> old title, hint state, and code consent must clear immediately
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
    expect(hintConsentCheckbox).not.toBeChecked();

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
      expect(screen.getByText(/^parsed$/i)).toBeInTheDocument();
      expect(screen.getByText(/1 function parsed/i)).toBeInTheDocument();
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
      // Accepted submission: single POST /api/v1/submissions (no redundant resolve hop)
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
      // Final retry succeeds cleanly in 1 request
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
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/submissions$/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
      problem_slug: "two-sum",
      provider: "leetcode_extension",
      external_submission_id: accepted!.externalSubmissionId,
    });

    // Same externalSubmissionId is deduplicated locally without extra API traffic
    const resDup = await syncDetectedSubmission(accepted!, fetchMock as unknown as typeof fetch);
    expect(resDup.status).toBe("duplicate");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second submission for the same problem is saved independently in 1 call
    const resWa = await syncDetectedSubmission(wa!, fetchMock as unknown as typeof fetch);
    expect(resWa.status).toBe("saved");
    expect(resWa.lastSynced?.outcome).toBe("Wrong Answer");
    expect(fetchMock).toHaveBeenCalledTimes(2);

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

  it("clears all per-user storage on sign-out, hardens pairing errors, and hides editable Supabase fields", async () => {
    const memStore: Record<string, unknown> = {
      trackwise_ext_config: {
        apiBaseUrl: "http://insecure.example.com",
        supabaseUrl: "http://evil.example.com",
        supabasePublishableKey: "override-key",
      },
      [SESSION_KEY]: {
        accessToken: "expired-jwt",
        refreshToken: "ref-1",
        email: "a@example.com",
        expiresAt: Math.floor(Date.now() / 1000) - 10,
      },
      [SYNCED_IDS_KEY]: ["100"],
      [PENDING_QUEUE_KEY]: [
        {
          externalSubmissionId: "101",
          problemSlug: "two-sum",
          outcome: "Accepted",
          language: "cpp",
          submittedAt: "2026-12-25T00:00:00Z",
          source: "leetcode_submit_check",
        },
      ],
      [SYNC_STATE_KEY]: { status: "saved", pendingCount: 1 },
      [HINT_STATE_KEY]: { "two-sum": 3 },
    };

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { id: "nddkdoadlpbjclmnamkbfbdnebeodmmd" },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: memStore[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => Object.assign(memStore, items)),
          remove: vi.fn(async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            for (const k of list) delete memStore[k];
          }),
        },
      },
    };

    // Corrupted HTTP API URL recovers safely and ignores stored Supabase overrides
    const loadedCfg = await loadExtensionConfig();
    expect(loadedCfg.apiBaseUrl).toMatch(/^https:\/\/|http:\/\/localhost/);
    expect(loadedCfg.supabaseUrl).not.toBe("http://evil.example.com");
    expect(loadedCfg.supabasePublishableKey).not.toBe("override-key");

    // Expired token with missing Supabase config returns null instead of stale JWT
    expect(
      await getValidAccessToken({
        apiBaseUrl: "https://api.trackwise.dev",
        supabaseUrl: "",
        supabasePublishableKey: "",
      }),
    ).toBeNull();
    expect(memStore[SESSION_KEY]).toBeUndefined();

    // Re-seed session, then sign out -> all per-user keys must be wiped, config preserved
    memStore[SESSION_KEY] = {
      accessToken: "jwt-2",
      refreshToken: "ref-2",
      email: "b@example.com",
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };
    await signOutExtension();
    expect(memStore[SESSION_KEY]).toBeUndefined();
    expect(memStore[SYNCED_IDS_KEY]).toBeUndefined();
    expect(memStore[PENDING_QUEUE_KEY]).toBeUndefined();
    expect(memStore[SYNC_STATE_KEY]).toBeUndefined();
    expect(memStore[HINT_STATE_KEY]).toBeUndefined();
    expect(memStore.trackwise_ext_config).toBeDefined();

    // Pairing validation handles whitespace, short code IDs, 422 array detail, and bad ciphertext
    const cfg = {
      apiBaseUrl: "https://api.trackwise.dev",
      supabaseUrl: "",
      supabasePublishableKey: "",
    };
    await expect(claimPairingCode(cfg, "short.key")).rejects.toThrow(/incomplete/i);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({ detail: [{ msg: "String should have at least 16 characters" }] }),
    } as Response);
    await expect(claimPairingCode(cfg, `${"a".repeat(32)}.key`)).rejects.toThrow(
      /at least 16 characters/i,
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ encrypted_session: "AAAA", iv: "BBBB" }),
    } as Response);
    await expect(claimPairingCode(cfg, `${"a".repeat(32)}\n.badkey`)).rejects.toThrow(
      /decrypt pairing code/i,
    );

    // 502 HTML, 429, and 400 map to distinct user-facing messages instead of "invalid/expired"
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error("not json");
      },
    } as unknown as Response);
    await expect(claimPairingCode(cfg, `${"a".repeat(32)}.key`)).rejects.toThrow(
      /waking up or temporarily unavailable/i,
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({}),
    } as Response);
    await expect(claimPairingCode(cfg, `${"a".repeat(32)}.key`)).rejects.toThrow(
      /too many pairing attempts/i,
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({}),
    } as Response);
    await expect(claimPairingCode(cfg, `${"a".repeat(32)}.key`)).rejects.toThrow(/server error/i);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({}),
    } as Response);
    await expect(claimPairingCode(cfg, `${"a".repeat(32)}.key`)).rejects.toThrow(
      /invalid, expired, or already used/i,
    );

    // Transient 503 during token refresh must NOT wipe stored session
    memStore[SESSION_KEY] = {
      accessToken: "stale-but-kept",
      refreshToken: "ref-token",
      email: "dev@example.com",
      expiresAt: Math.floor(Date.now() / 1000) - 10,
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({}),
    } as Response);
    const keptToken = await getValidAccessToken({
      apiBaseUrl: "https://api.trackwise.dev",
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
    });
    expect(keptToken).toBe("stale-but-kept");
    expect(memStore[SESSION_KEY]).toBeDefined();

    // Settings UI must NOT render editable Supabase URL or key inputs
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Extension settings/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Extension settings/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Backend API URL/i)).toBeInTheDocument();
    });
    expect(screen.queryByLabelText(/Supabase URL/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Supabase Publishable Key/i)).not.toBeInTheDocument();
  });

  it("keeps manifest content scripts scoped to top frame (all_frames: false)", () => {
    const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(extRoot, "public/manifest.template.json"), "utf-8"),
    ) as { content_scripts: Array<{ all_frames: boolean }> };
    for (const cs of manifest.content_scripts) {
      expect(cs.all_frames).toBe(false);
    }
  });

  it("persists per-problem conversation history across tab switches, prioritizes explicit questions, and renders incomplete analysis guidance", async () => {
    const localMap: Record<string, unknown> = {
      [SESSION_KEY]: {
        accessToken: "jwt-token",
        refreshToken: "refresh-token",
        email: "dev@example.com",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    };
    const sessionMap: Record<string, unknown> = {};
    const runtimeListeners: Array<(msg: unknown) => void> = [];

    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: "nddkdoadlpbjclmnamkbfbdnebeodmmd",
        sendMessage: vi.fn(async (msg: { type: string }) => {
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
        }),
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
          get: async (k: string) => ({ [k]: localMap[k] }),
          set: async (obj: Record<string, unknown>) => Object.assign(localMap, obj),
          remove: async (keys: string | string[]) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) delete localMap[k];
          },
        },
        session: {
          get: async (k: string) => ({ [k]: sessionMap[k] }),
          set: async (obj: Record<string, unknown>) => Object.assign(sessionMap, obj),
          remove: async (keys: string | string[]) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionMap[k];
          },
        },
      },
    };

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "prob-1",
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
          session_id: "sess-a",
          message_id: "msg-a1",
          problem_id: "prob-1",
          hint_level: 1,
          max_hint_level: 5,
          summary: "Check complement lookup",
          hint: "- Store seen values in a hash map.",
          evidence: [],
          uncertainties: [],
          next_step_question: "What key maps to the index?",
          solution_revealed: false,
          guardrail_flags: {
            leakage_blocked_and_rewritten: false,
            sparse_only_retrieval: false,
            degraded_fallback: false,
            unverified_citations_stripped: false,
          },
          model_version: "gemini-2.5-flash-lite",
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          session_id: "sess-a",
          message_id: "msg-a2",
          problem_id: "prob-1",
          hint_level: 1,
          max_hint_level: 5,
          summary: "Duplicate values check",
          hint: "- Process lookup before inserting the current index.",
          evidence: [],
          uncertainties: [],
          next_step_question: "What happens when target is 2 * x?",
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

    render(<App />);
    await waitFor(() => expect(screen.getByText("Two Sum")).toBeInTheDocument());

    // First hint turn
    fireEvent.click(screen.getByRole("button", { name: /^Get Hint$/i }));
    await waitFor(() => expect(screen.getByText("Check complement lookup")).toBeInTheDocument());

    // Explicit follow-up question sends advance_level: false
    fireEvent.change(screen.getByLabelText(/Ask specifically/i), {
      target: { value: "What about duplicate values?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Ask Mentor$/i }));
    await waitFor(() => expect(screen.getByText("Duplicate values check")).toBeInTheDocument());
    expect(screen.getByText("What about duplicate values?")).toBeInTheDocument();
    const askBody = JSON.parse(String(fetchMock.mock.calls[2][1]?.body ?? "{}")) as {
      advance_level?: boolean;
      question?: string;
    };
    expect(askBody.advance_level).toBe(false);
    expect(askBody.question).toBe("What about duplicate values?");

    // Navigate away to a different problem -> history is isolated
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
    expect(screen.queryByText("Check complement lookup")).not.toBeInTheDocument();
    expect(screen.queryByText("Duplicate values check")).not.toBeInTheDocument();

    // Navigate back to Two Sum -> exact conversation restored with ZERO extra fetch calls
    const callsBeforeReturn = fetchMock.mock.calls.length;
    await act(async () => {
      for (const listener of runtimeListeners) {
        listener({
          type: "TRACKWISE_SP_ACTIVE_TAB_UPDATED",
          meta: {
            slug: "two-sum",
            title: "Two Sum",
            url: "https://leetcode.com/problems/two-sum/",
            supported: true,
          },
        });
      }
    });
    await waitFor(() => {
      expect(screen.getByText("Check complement lookup")).toBeInTheDocument();
      expect(screen.getByText("Duplicate values check")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeReturn);

    // Raw source code is never stored in session storage
    const serializedSession = JSON.stringify(sessionMap);
    expect(serializedSession).not.toContain("source_code");

    // Incomplete C++ analysis displays Progress, Next step, Consider, and Issue sections
    fireEvent.click(screen.getByRole("tab", { name: /Analyse Code/i }));
    fireEvent.change(screen.getByLabelText(/Source code for transient analysis/i), {
      target: { value: "class Solution { int f(int l, int r) { while (l < r) {} } };" },
    });
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "sub-inc-1" }) } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "ana-inc-1",
          submission_id: "sub-inc-1",
          problem_id: "prob-1",
          language: "cpp",
          analyser_version: "cpp-ts-0.1.0",
          code_bytes: 60,
          line_count: 1,
          parse_status: "parsed",
          features: {
            function_count: 1,
            max_function_lines: 1,
            max_loop_depth: 1,
            max_branch_depth: 1,
            loop_count: 1,
          },
          findings: [
            {
              finding_key: "loop_progress_missing:L1",
              pattern_code: "loop_progress_missing",
              severity: "warning",
              line_start: 1,
              line_end: 1,
              observed_evidence: "while condition (l, r) not updated in loop body.",
              inferred_risk: "Loop may not terminate.",
              uncertainty_note: "Ensure pointers advance in every branch.",
              confidence: 0.75,
            },
          ],
          limitations: [],
          confidence: 0.75,
        }),
      } as Response);

    fireEvent.click(screen.getByRole("button", { name: /^Analyse Code$/i }));
    await waitFor(() => {
      expect(screen.getByText(/1 function parsed · 1 loop/i)).toBeInTheDocument();
      expect(screen.getByText(/Issue · loop_progress_missing/i)).toBeInTheDocument();
      expect(screen.getByText(/Update the loop pointer/i)).toBeInTheDocument();
    });

    // Raw code pasted for analysis must NOT leak into chrome.storage.session
    expect(JSON.stringify(sessionMap)).not.toContain("while (l < r) {}");

    // Sign out clears chrome.storage.session as well
    await signOutExtension();
    expect(Object.keys(sessionMap)).toHaveLength(0);
  });

  it("ignores stale blank storage entries, stores only non-default API overrides, and resets cleanly", async () => {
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

    expect(await loadExtensionConfig()).toEqual(defaults);

    await saveExtensionConfig(defaults);
    expect(removeMock).toHaveBeenCalledWith("trackwise_ext_config");
    expect(storeMap.trackwise_ext_config).toBeUndefined();

    await saveExtensionConfig({ ...defaults, apiBaseUrl: "http://localhost:8000/" });
    expect(storeMap.trackwise_ext_config).toEqual({ apiBaseUrl: "http://localhost:8000" });

    const afterReset = await resetExtensionConfig();
    expect(afterReset).toEqual(defaults);
    expect(storeMap.trackwise_ext_config).toBeUndefined();
  });

  it("batches queued submission retries into one POST /api/v1/sync/leetcode_extension and preserves queue on errors", async () => {
    const storeMap: Record<string, unknown> = {
      [SESSION_KEY]: {
        accessToken: "valid-jwt",
        refreshToken: "ref-tok",
        email: "dev@example.com",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
      [SYNCED_IDS_KEY]: ["already-synced-1"],
      [PENDING_QUEUE_KEY]: [
        {
          externalSubmissionId: "already-synced-1",
          problemSlug: "two-sum",
          outcome: "Accepted",
          language: "cpp",
          submittedAt: "2026-12-20T10:00:00.000Z",
          source: "leetcode_submit_check",
        },
        ...Array.from({ length: 25 }, (_, i) => ({
          externalSubmissionId: `queued-${i}`,
          problemSlug: `prob-${i % 5}`,
          outcome: "Wrong Answer" as const,
          language: "cpp",
          submittedAt: `2026-12-20T10:${String(i).padStart(2, "0")}:00.000Z`,
          source: "leetcode_submit_check" as const,
        })),
      ],
    };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: storeMap[key] }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(storeMap, items);
          },
        },
      },
      runtime: { sendMessage: vi.fn().mockResolvedValue(undefined) },
    };

    // 1. 401 keeps all unsynced items in queue
    const fetch401 = vi.fn().mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    const res401 = await retryQueuedSubmissions(fetch401 as unknown as typeof fetch);
    expect(res401.status).toBe("auth_required");
    expect(fetch401).toHaveBeenCalledTimes(1);
    expect((storeMap[PENDING_QUEUE_KEY] as unknown[]).length).toBe(25);

    // 2. Network error keeps all unsynced items in queue
    const fetchErr = vi.fn().mockRejectedValueOnce(new TypeError("offline"));
    const resErr = await retryQueuedSubmissions(fetchErr as unknown as typeof fetch);
    expect(resErr.status).toBe("queued");
    expect(fetchErr).toHaveBeenCalledTimes(1);
    expect((storeMap[PENDING_QUEUE_KEY] as unknown[]).length).toBe(25);

    // 3. Success sends all 25 unsynced items in 1 batched request and preserves newly enqueued item
    const fetchOk = vi.fn().mockImplementationOnce(async (url: string, init: RequestInit) => {
      expect(url).toMatch(/\/api\/v1\/sync\/leetcode_extension$/);
      const body = JSON.parse(init.body as string) as { items: unknown[] };
      expect(body.items).toHaveLength(25);
      // Simulate a brand-new event arriving while batch retry is in flight
      (storeMap[PENDING_QUEUE_KEY] as unknown[]).unshift({
        externalSubmissionId: "new-in-flight",
        problemSlug: "coin-change",
        outcome: "Accepted",
        language: "cpp",
        submittedAt: "2026-12-20T12:00:00.000Z",
        source: "leetcode_submit_check",
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ imported_count: 25, duplicate_count: 0 }),
      };
    });
    const resOk = await retryQueuedSubmissions(fetchOk as unknown as typeof fetch);
    expect(resOk.status).toBe("saved");
    expect(resOk.pendingCount).toBe(1);
    expect(fetchOk).toHaveBeenCalledTimes(1);
    expect((storeMap[PENDING_QUEUE_KEY] as Array<{ externalSubmissionId: string }>)[0].externalSubmissionId).toBe(
      "new-in-flight",
    );
    expect((storeMap[SYNCED_IDS_KEY] as string[])).toContain("queued-0");
    expect((storeMap[SYNCED_IDS_KEY] as string[])).toContain("queued-24");
  });

  it("rejects TRACKWISE_SW_SUBMISSION_DETECTED from missing tab, subframe, or non-LeetCode sender", async () => {
    vi.resetModules();
    let capturedListener:
      | ((
          message: Record<string, unknown>,
          sender: chrome.runtime.MessageSender,
          sendResponse: (resp: unknown) => void,
        ) => boolean)
      | undefined;

    vi.stubGlobal("chrome", {
      runtime: {
        onMessage: {
          addListener: (fn: typeof capturedListener) => {
            capturedListener = fn;
          },
        },
        sendMessage: vi.fn().mockResolvedValue(undefined),
      },
      tabs: {
        onUpdated: { addListener: vi.fn() },
        onActivated: { addListener: vi.fn() },
        query: vi.fn().mockResolvedValue([]),
      },
      action: { onClicked: { addListener: vi.fn() } },
      sidePanel: { setPanelBehavior: vi.fn().mockResolvedValue(undefined) },
      storage: {
        local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
        session: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
      },
    });

    await import("../background/service-worker");
    expect(capturedListener).toBeTypeOf("function");

    const validSubmission = {
      externalSubmissionId: "123456",
      problemSlug: "two-sum",
      outcome: "Accepted",
      language: "cpp",
      submittedAt: "2026-12-27T12:00:00.000Z",
      source: "leetcode_submit_check",
    };

    const badSenders: chrome.runtime.MessageSender[] = [
      {},
      { tab: { id: 1 } as chrome.tabs.Tab, frameId: 1, url: "https://leetcode.com/problems/two-sum/" },
      { tab: { id: 1 } as chrome.tabs.Tab, frameId: 0, url: "https://evil.example/problems/two-sum/" },
    ];

    for (const sender of badSenders) {
      const sendResponse = vi.fn();
      const handledAsync = capturedListener!(
        { type: "TRACKWISE_SW_SUBMISSION_DETECTED", submission: validSubmission },
        sender,
        sendResponse,
      );
      expect(handledAsync).toBe(false);
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ ok: false }),
      );
    }
  });
});
