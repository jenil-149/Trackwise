# Trackwise Chrome Extension (Manifest V3)

In-editor Chrome Side-Panel companion for progressive Level `1–5` hints, Option C deterministic C++ code inspection, and 8-dimension explanation readiness on LeetCode — built for zero-cost unpacked installation and strict source-code privacy.

---

## 1. Extension Architecture (MV3)

- **`public/manifest.template.json`**: Declares `manifest_version: 3`, `sidePanel`, minimal permissions (`sidePanel`, `tabs`, `storage`, `scripting`), scoped host permissions (`https://leetcode.com/*`, `http://localhost:8000/*`, `https://*.supabase.co/*`), and a pinned public `"key"` for unpacked builds (`chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd`). Zero secrets live inside the extension bundle.
- **`src/background/service-worker.ts`**: Manages side-panel behavior, keeps the active Chrome `tab.url` slug authoritative across SPA route shifts, dynamically injects content/page bridges if a tab was open before extension install, and routes explicit extraction requests.
- **`src/content/content-script.ts` (ISOLATED world) & `src/content/page-bridge.ts` + `editor-detector.ts` (MAIN world)**: Strictly silent on page load and keystrokes. Only when the user clicks an explicit action does `ISOLATED -> MAIN` send a `requestId`-validated `window.postMessage` (origin + channel verified) to read the active editor model (`window.monaco`, AMD `require`, React Fiber, CodeMirror, or visible `.view-lines` fallback).
- **`src/sidepanel/App.tsx`**: Compact three-tab workspace (**Get Hint**, **Analyse Code**, **Explain**) with secondary toggles collapsed behind `<details>` disclosures by default.

---

## 2. Free Unpacked Installation (Without Chrome Web Store)

1. Build or download the ZIP archive:
   ```bash
   cd extension
   npm ci
   npm run package
   ```
   This outputs `extension/release/trackwise-extension-v0.1.0.zip`.
2. **Extract the `.zip` archive** to a permanent local directory (for example `extension/extracted/`).
3. Open `chrome://extensions` in Google Chrome, Brave, or Edge and enable **Developer mode**.
4. Click **Load unpacked** and **select the extracted directory that directly contains `manifest.json`** — do **not** select the `.zip` file itself or a nested `assets/` subfolder.
5. Verify your backend `.env` allows the unpacked extension origin:
   ```env
   ALLOWED_ORIGINS=http://localhost:3000,chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd
   ```
6. Optional release builds for Chrome Web Store submission (`--mode webstore`, which strips `"key"`): run `npm run package:webstore`.

---

## 3. Authentication & Web-to-Extension Pairing

### Method A — One-Time Encrypted Pairing Code (Recommended)
1. Sign into the Trackwise Web App and open **Settings** (`/settings`).
2. Click **Generate one-time pairing code**. Your browser encrypts your session tokens locally with `AES-256-GCM` WebCrypto and sends only `SHA-256(codeId)`, ciphertext, and IV to `POST /api/v1/me/extension-pairing` (`120s` TTL).
3. Paste the `codeId.key` string into the **Pairing code** tab inside the extension side panel and click **Connect account**.
4. Claiming (`POST /api/v1/extension/pairing/claim`) atomically wipes the ciphertext and IV on the backend so codes are strictly single-use.

### Method B — Email & Password Sign-In
1. Click the gear icon inside the extension header and verify **Backend API URL**, **Supabase URL**, and **Supabase Publishable Key** (`extension/.env.example`).
2. Switch to **Email & Password** and sign in directly. Tokens refresh cleanly in `chrome.storage.local`.

---

## 4. Supported Side-Panel Actions

- **Get Hint:** Requests backend-gated Level `1–5` hints (`POST /api/v1/mentor/hint`) or Clarify turns, renders concise bulleted guidance and collapsible RAG Evidence chips, and optionally runs a consented Option C code review (`POST /api/v1/mentor/review`) that also records structured submission & mistake patterns.
- **Analyse Code:** Reads the editor **only on click**, submits transient code to `POST /api/v1/submissions` (`leetcode_extension`) + `POST /api/v1/submissions/{id}/analyse`, and displays Tree-sitter C++ findings (`Observed`, `Risk`, `Uncertainty`).
- **Explain:** Submits structured reasoning (`approach`, `time/space complexity`, `edge cases`, plus collapsible invariant/walkthrough/optional consented code check) to `POST /api/v1/readiness/assess` across the 8 Interview Readiness dimensions.
- **Manual Paste Fallback:** Each code flow keeps a collapsible fallback textarea so you can paste code directly whenever LeetCode's editor instance is inaccessible.

---

## 5. Privacy, Permissions & Limitations

- **Minimal Permissions:** `sidePanel`, `tabs` (active URL slug only), `storage` (local session/hint levels), and `scripting` (explicit-action fallback injection). No `activeTab`, `<all_urls>`, `cookies`, or background keystroke listeners.
- **Zero Code Retention:** Raw source code is never captured automatically, never written to extension logs or storage, and immediately discarded after FastAPI inspection (`Option C`).
- **Known LeetCode Limitations:**
  - If LeetCode updates its React/Monaco internals or mounts an out-of-viewport virtualized file, `.view-lines` DOM fallback reads only rendered viewport lines — use **Paste code manually (fallback)** for long solutions.
  - Non-C++ languages skip deterministic Tree-sitter rules cleanly with explicit `unsupported_language` limitations while Mentor/Readiness flows still run.

---

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Database request failed (400)` or pairing claim fails | Migration `0010` not applied to Supabase Cloud, expired (`>120s`), or already claimed code | Ensure `0010_readiness_and_exports.sql` is applied on Supabase and generate a fresh pairing code in Web `/settings`. |
| `Failed to fetch` / CORS error from extension | Backend `ALLOWED_ORIGINS` missing `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd` | Update `.env` `ALLOWED_ORIGINS` and restart FastAPI. |
| Side panel shows stale problem after switching LeetCode problem | Tab was in background or extension reloaded mid-session | Click the refresh icon in the side-panel header (`tab.url` slug clears cached state automatically). |
| `Could not detect an active editor automatically` | Tab opened before extension install or Monaco still initializing | Click **Read LeetCode editor** once editor loads, or paste code in the fallback textarea. |
