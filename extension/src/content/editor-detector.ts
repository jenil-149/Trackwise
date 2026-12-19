import { normalizeEditorLanguage } from "../shared/problem";
import type { EditorExtractResult } from "../shared/types";

interface MonacoModelLike {
  getValue?: () => string;
  getLanguageId?: () => string;
  isDisposed?: () => boolean;
  uri?: { toString?: () => string };
}

interface MonacoEditorInstanceLike {
  getValue?: () => string;
  getModel?: () => MonacoModelLike | null;
  getDomNode?: () => HTMLElement | null;
  hasTextFocus?: () => boolean;
}

interface MonacoGlobalLike {
  editor?: {
    getModels?: () => MonacoModelLike[];
    getEditors?: () => MonacoEditorInstanceLike[];
  };
}

interface FiberLike {
  return?: FiberLike | null;
  stateNode?: { editor?: MonacoEditorInstanceLike; view?: unknown } | null;
  memoizedProps?: Record<string, unknown> | null;
  memoizedState?: { memoizedState?: unknown; next?: unknown } | null;
}

function readFromEditorInstance(
  editor: MonacoEditorInstanceLike | null | undefined,
): { code: string; language: string } | null {
  if (!editor) return null;
  const model = typeof editor.getModel === "function" ? editor.getModel() : null;
  if (model && typeof model.isDisposed === "function" && model.isDisposed()) {
    return null;
  }
  const value =
    model && typeof model.getValue === "function"
      ? model.getValue()
      : typeof editor.getValue === "function"
        ? editor.getValue()
        : "";
  if (!value || !value.trim()) return null;
  const lang =
    model && typeof model.getLanguageId === "function"
      ? normalizeEditorLanguage(model.getLanguageId())
      : detectDomLanguageFallback();
  return { code: value, language: lang };
}

function detectDomLanguageFallback(): string {
  const modeEl = document.querySelector<HTMLElement>("[data-mode-id]");
  const modeId = modeEl?.getAttribute("data-mode-id");
  if (modeId) {
    return normalizeEditorLanguage(modeId);
  }
  return "cpp";
}

function isElementVisibleAndConnected(el: HTMLElement | null | undefined): boolean {
  if (!el || !el.isConnected) return false;
  const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
  if (rect && rect.width === 0 && rect.height === 0) return false;
  return true;
}

function tryMonacoEditors(monacoObj: MonacoGlobalLike | undefined): EditorExtractResult | null {
  const editors = monacoObj?.editor?.getEditors?.();
  if (!Array.isArray(editors) || editors.length === 0) return null;

  const ranked: Array<{ score: number; code: string; language: string }> = [];
  for (const editor of editors) {
    const extracted = readFromEditorInstance(editor);
    if (!extracted) continue;
    const dom = typeof editor.getDomNode === "function" ? editor.getDomNode() : null;
    if (dom && !dom.isConnected) {
      // Skip detached/unmounted editors from earlier SPA routes.
      continue;
    }
    let score = 0;
    if (typeof editor.hasTextFocus === "function" && editor.hasTextFocus()) score += 100;
    if (isElementVisibleAndConnected(dom)) score += 50;
    if (dom?.closest(".monaco-editor")) score += 10;
    ranked.push({ score, ...extracted });
  }

  if (ranked.length === 0) return null;
  ranked.sort((a, b) => b.score - a.score || b.code.length - a.code.length);
  return { ok: true, code: ranked[0].code, language: ranked[0].language };
}

function tryMonacoModels(monacoObj: MonacoGlobalLike | undefined): EditorExtractResult | null {
  const models = monacoObj?.editor?.getModels?.();
  if (!Array.isArray(models) || models.length === 0) return null;

  const domMode = document.querySelector<HTMLElement>("[data-mode-id]")?.getAttribute("data-mode-id");
  const normalizedDomLang = domMode ? normalizeEditorLanguage(domMode) : null;

  const candidates: Array<{ score: number; code: string; language: string }> = [];
  for (let idx = 0; idx < models.length; idx++) {
    const model = models[idx];
    if (!model || (typeof model.isDisposed === "function" && model.isDisposed())) continue;
    const val = typeof model.getValue === "function" ? model.getValue() : "";
    if (!val || !val.trim()) continue;
    const uriStr = typeof model.uri?.toString === "function" ? model.uri.toString().toLowerCase() : "";
    if (uriStr.includes("output") || uriStr.includes("readonly") || uriStr.includes("testcase")) {
      continue;
    }
    const lang =
      typeof model.getLanguageId === "function"
        ? normalizeEditorLanguage(model.getLanguageId())
        : detectDomLanguageFallback();

    let score = idx; // Later models tend to be more recently mounted on SPA navigation.
    if (normalizedDomLang && lang === normalizedDomLang) score += 50;
    if (uriStr.includes("solution") || uriStr.includes("inmemory://model")) score += 10;
    candidates.push({ score, code: val, language: lang });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || b.code.length - a.code.length);
  return { ok: true, code: candidates[0].code, language: candidates[0].language };
}

function extractEditorFromUnknownRef(
  candidate: unknown,
  visited: Set<unknown>,
  depth = 0,
): { code: string; language: string } | null {
  if (!candidate || typeof candidate !== "object" || depth > 2 || visited.has(candidate)) {
    return null;
  }
  visited.add(candidate);

  const asEditor = candidate as MonacoEditorInstanceLike;
  if (typeof asEditor.getValue === "function" || typeof asEditor.getModel === "function") {
    const res = readFromEditorInstance(asEditor);
    if (res) return res;
  }

  const record = candidate as Record<string, unknown>;
  if ("current" in record && record.current && record.current !== candidate) {
    const nested = extractEditorFromUnknownRef(record.current, visited, depth + 1);
    if (nested) return nested;
  }
  if ("editor" in record && record.editor && record.editor !== candidate) {
    const nested = extractEditorFromUnknownRef(record.editor, visited, depth + 1);
    if (nested) return nested;
  }
  return null;
}

function tryReactFiberMonaco(): EditorExtractResult | null {
  const containers = Array.from(
    document.querySelectorAll<HTMLElement>(".monaco-editor, [data-mode-id]"),
  );
  for (const container of containers) {
    if (!container.isConnected) continue;
    const keys = Object.keys(container);
    const fiberKey = keys.find(
      (k) =>
        k.startsWith("__reactFiber$") ||
        k.startsWith("__reactInternalInstance$") ||
        k.startsWith("__reactProps$"),
    );
    if (!fiberKey) continue;

    let current = (container as unknown as Record<string, unknown>)[fiberKey] as
      | FiberLike
      | undefined
      | null;
    const visited = new Set<unknown>();
    let hops = 0;

    while (current && hops < 40) {
      hops += 1;
      const candidates: unknown[] = [
        current.stateNode?.editor,
        current.stateNode,
        current.memoizedProps?.editor,
        current.memoizedProps?.editorRef,
        current.memoizedProps?.value,
      ];

      let stateNode = current.memoizedState;
      let stateSteps = 0;
      while (stateNode && stateSteps < 40) {
        stateSteps += 1;
        candidates.push(stateNode.memoizedState);
        stateNode = (stateNode.next as FiberLike["memoizedState"]) ?? null;
      }

      for (const item of candidates) {
        const res = extractEditorFromUnknownRef(item, visited);
        if (res) {
          return { ok: true, code: res.code, language: res.language };
        }
      }

      // Some React components pass `value` cleanly alongside editor metadata props.
      const props = current.memoizedProps;
      const propsVal = props?.value;
      const looksLikeEditorProps = Boolean(
        props &&
          ("language" in props ||
            "defaultLanguage" in props ||
            "onMount" in props ||
            "beforeMount" in props ||
            "options" in props),
      );
      if (typeof propsVal === "string" && propsVal.trim() && looksLikeEditorProps) {
        const propsLang = props?.language ?? props?.defaultLanguage;
        return {
          ok: true,
          code: propsVal,
          language:
            typeof propsLang === "string"
              ? normalizeEditorLanguage(propsLang)
              : detectDomLanguageFallback(),
        };
      }

      current = current.return ?? null;
    }
  }
  return null;
}

function tryCodeMirrorEditor(): EditorExtractResult | null {
  const cmContent = document.querySelector<HTMLElement>(".cm-editor .cm-content");
  if (!cmContent) return null;
  const cmView = (
    cmContent as unknown as {
      cmView?: { view?: { state?: { doc?: { toString?: () => string } } } };
    }
  ).cmView;
  const text = cmView?.view?.state?.doc?.toString?.();
  if (text && text.trim()) {
    return { ok: true, code: text, language: detectDomLanguageFallback() };
  }
  return null;
}

function resolveMonacoGlobal(): MonacoGlobalLike | undefined {
  const direct = (window as unknown as { monaco?: MonacoGlobalLike }).monaco;
  if (direct?.editor) return direct;
  const amdRequire = (window as unknown as { require?: (id: string) => unknown }).require;
  if (typeof amdRequire === "function") {
    try {
      const candidate = amdRequire("vs/editor/editor.main") as MonacoGlobalLike | undefined;
      if (candidate?.editor) return candidate;
    } catch {
      // Ignore AMD lookup miss when bundled without RequireJS.
    }
  }
  return direct;
}

function tryMonacoVisibleDomLinesFallback(): EditorExtractResult | null {
  const lines = Array.from(document.querySelectorAll<HTMLElement>(".monaco-editor .view-lines .view-line"));
  if (lines.length === 0) return null;
  const text = lines
    .map((el) => (el.textContent ?? "").replace(/\u00a0/g, " "))
    .join("\n")
    .trimEnd();
  if (!text.trim()) return null;
  return { ok: true, code: text, language: detectDomLanguageFallback() };
}

export function detectEditorCodeOnce(): EditorExtractResult {
  const monacoObj = resolveMonacoGlobal();

  const fromEditors = tryMonacoEditors(monacoObj);
  if (fromEditors) return fromEditors;

  const fromFiber = tryReactFiberMonaco();
  if (fromFiber) return fromFiber;

  const fromModels = tryMonacoModels(monacoObj);
  if (fromModels) return fromModels;

  const fromCm = tryCodeMirrorEditor();
  if (fromCm) return fromCm;

  const fromVisibleDom = tryMonacoVisibleDomLinesFallback();
  if (fromVisibleDom) return fromVisibleDom;

  const hasMonacoDom = Boolean(document.querySelector(".monaco-editor, [data-mode-id]"));
  return {
    ok: false,
    code: "",
    language: detectDomLanguageFallback(),
    reason: hasMonacoDom ? "editor_model_not_ready" : "monaco_unavailable",
  };
}

export async function detectEditorCodeWithRetry(
  maxWaitMs = 1200,
  intervalMs = 200,
): Promise<EditorExtractResult> {
  const start = Date.now();
  let last = detectEditorCodeOnce();
  if (last.ok) return last;

  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, intervalMs));
    last = detectEditorCodeOnce();
    if (last.ok) return last;
  }
  return last;
}
