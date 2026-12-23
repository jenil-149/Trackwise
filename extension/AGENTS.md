# Chrome Extension Agent Instructions (`extension/`)

Domain-specific rules for the Trackwise Chrome Manifest V3 side-panel extension. Inherit all universal rules from root [AGENTS.md](../AGENTS.md).

## 1. Scope & Timing

Per [docs/Trackwise_PRD.md](../docs/Trackwise_PRD.md) (Phase 6 / Section 11 & 25), the extension is a client for the authenticated FastAPI/web APIs and should not block MVP work on the core learning engine (`frontend/` + `backend/` + `supabase/`).

## 2. Locked Stack & Required Skills

- **Platform:** Chrome Manifest V3 + TypeScript/React + `npm` (`package-lock.json`).
- **Required skills:**
  - `chrome-extensions`: Mandatory for MV3 manifest, service worker lifecycle, side panel explicit open trigger (`chrome.action.onClicked` -> `chrome.sidePanel.open`), CSP rules (no `eval()`, `new Function()`, or inline scripts), `tabs` permission rules, and `async/await` messaging (`return true` in async `runtime.onMessage` listeners).
  - `modern-web-guidance`: For side-panel HTML/CSS, accessibility, forms, and safe DOM handling.
  - `ponytail`: Keep bridge and messaging layers minimal; reuse shared API types where practical.

## 3. Security, Privacy & Editor Integration Rules

- **Minimal permissions:** Request only the minimum Chrome host/API permissions required for supported coding platforms.
- **Zero secrets in extension:** Never embed Gemini API keys, Supabase `service_role` keys, or privileged credentials in extension code. Authenticate via user session/token flow against backend APIs.
- **Explicit user action only:** Never capture or transmit editor code automatically or on keystrokes. Read and send editor code only when the user clicks an explicit action (e.g., **Get Hint**, **Analyse Code**, **Explain My Approach**) and clearly indicate what is sent and retained.
- **Monaco / page-bridge boundary:**
  - Do not assume `.monaco-editor` DOM scraping yields complete code; use a narrow page-context bridge if Monaco model access is required.
  - Validate message origin, target, and schema between the page bridge and content script.
  - Never expose `chrome.*` APIs or extension tokens to page scripts.
  - Always support a manual-paste fallback when automatic editor extraction is unavailable or editor instances re-mount.
- **Full UI states:** Preserve selected hint level in session state and render clear loading, timeout, error, and provider-unavailable states.

## 4. Verification Before Done

Run in `extension/` after edits:
- Lint (`npm run lint`)
- Type check (`npx tsc --noEmit`)
- Tests (`npm test`)
- Build & package (`npm run build`, `npm run package`) and verify `manifest.json` references only real generated icons/assets.
