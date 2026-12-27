# Trackwise Chrome Extension (Manifest V3)

In-editor Chrome Side-Panel companion for progressive Level `1–5` hints (with explicit user-request priority), per-problem session conversation history, transient in-memory C++ code inspection (including incomplete-code guidance), and 8-dimension explanation readiness on LeetCode.

---

## 1. Extension Architecture (MV3)

- **`public/manifest.template.json`**: Declares `manifest_version: 3`, `sidePanel`, minimal permissions (`sidePanel`, `tabs`, `storage`, `scripting`), scoped host permissions (`https://leetcode.com/*`, `https://trackwise-backend-ypmt.onrender.com/*`, `http://localhost:8000/*`, `https://*.supabase.co/*`), `all_frames: false` content scripts, and a pinned public `"key"` for unpacked builds (`chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd`). Zero secrets live inside the extension bundle.
- **`src/background/service-worker.ts`**: Configures `setPanelBehavior({ openPanelOnActionClick: true })`, keeps the active Chrome `tab.url` slug authoritative across SPA route shifts, serializes submission queue/dedup updates in `chrome.storage.local` via a promise lock, dynamically injects content/page bridges if a tab was open before install, and routes explicit extraction requests.
- **`src/content/content-script.ts` (ISOLATED world) & `src/content/page-bridge.ts` + `editor-detector.ts` (MAIN world)**: Uses a single `requestFromBridge()` helper (`requestId` + origin + channel validated) and a lightweight `head`/URL SPA observer. Never captures code automatically or on keystrokes; reads the active editor model only on explicit button click.
- **`src/sidepanel/App.tsx`**: Three-tab workspace (**Get Hint**, **Analyse Code**, **Explain**).
  - **Get Hint** maintains separate per-problem conversation histories in `chrome.storage.session` (never stores raw source code; cleared on sign-out). Typing a question when turns already exist sends **Ask Mentor** (`advance_level: false`) so explicit requests take priority without burning hint levels.
  - **Analyse Code** renders deterministic **Progress**, **Next step**, **Consider**, **Issue**, and **Potential** sections even for unfinished or non-C++ snippets.
  - **Settings** exposes only the self-hosted **Backend API URL** override (validated HTTPS or localhost) and Extension ID. Public Supabase URL and publishable key are fixed at build time via `extension/.env` / GitHub Actions vars (never editable in the UI).

---

## 2. Free Unpacked Installation (Without Chrome Web Store)

1. Build or download the ZIP archive:
   ```bash
   cd extension
   cp .env.example .env   # set VITE_API_BASE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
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
6. Optional Chrome Web Store build (`--mode webstore`, which strips `"key"` and `http://localhost:8000/*`): run `npm run package:webstore && npm run verify:webstore`.
7. **Sync web app download:** Users download directly from `/settings` (`/api/extension/download`). After rebuilding, copy the archive into `frontend/public/downloads/` and verify:
   ```bash
   cp release/trackwise-extension-v0.1.0.zip ../frontend/public/downloads/trackwise-extension-v0.1.0.zip
   npm run verify:release
   ```
   `extension/package.json` is the single version source of truth (`verify-release.mjs` checks alignment across `manifest.template.json`, `frontend/src/app/api/extension/download/route.ts`, `frontend/src/components/extension-connect-panel.tsx`, and the `frontend/public/downloads/` archive).

---

## 3. Authentication & Web-to-Extension Pairing

### Method A — One-Time Encrypted Pairing Code (Recommended)
1. Sign into the Trackwise Web App and open **Settings** (`/settings`).
2. Click **Generate one-time pairing code**. Your browser encrypts your session tokens locally with `AES-256-GCM` WebCrypto and sends only `SHA-256(codeId)`, ciphertext, and IV to `POST /api/v1/me/extension-pairing` (`300s` / 5-minute TTL).
3. Paste the `codeId.key` string into the **Pairing code** tab inside the extension side panel and click **Connect account**.
   - Client strips whitespace/newlines, enforces a 60s timeout for Render cold starts, parses FastAPI validation errors cleanly, and validates base64/AES-GCM decryption errors.
4. Claiming (`POST /api/v1/extension/pairing/claim`) atomically wipes the ciphertext and IV on the backend so codes are strictly single-use.

### Method B — Email & Password Sign-In
1. Switch to **Email & Password** inside the side panel and sign in directly using the build-time public Supabase configuration. Tokens refresh automatically in `chrome.storage.local` and all per-user storage keys (local + session) are wiped on sign-out.

---

## 4. Supported Side-Panel Actions

- **Get Hint:** Requests backend-gated Level `1–5` hints (`POST /api/v1/mentor/hint`, prompt `mentor-v3`) or explicit follow-up questions (`advance_level: false`). Preserves per-problem thread history across tab switches in `chrome.storage.session` with a **New session** button. Optionally runs a consented transient code review (`POST /api/v1/mentor/review`).
- **Analyse Code:** Reads the editor **only on click**, posts to `POST /api/v1/submissions` + `POST /api/v1/submissions/{id}/analyse`, and displays structured **Progress / Next step / Consider / Issue / Potential** guidance (including incomplete C++ body, missing fallback return, and stalled `while` loop checks).
- **Explain:** Submits structured reasoning (`approach`, `time/space complexity`, `edge cases`, plus collapsible invariant/walkthrough/optional consented code check) to `POST /api/v1/readiness/assess` across the 8 Interview Readiness dimensions.
- **Manual Paste Fallback:** Each code flow keeps a collapsible fallback textarea whenever LeetCode's editor instance is inaccessible.

---

## 5. Privacy, Permissions & Limitations

- **Minimal Permissions:** `sidePanel`, `tabs` (active URL slug only), `storage` (`local` for auth/config/queue/hint level capped at 200 slugs, `session` for per-problem conversation history capped at 25 problems × 20 turns), and `scripting` (explicit-action fallback injection).
- **Sign-out isolation:** Signing out clears `trackwise_ext_session`, `trackwise_hint_levels`, `trackwise_synced_submission_ids`, `trackwise_pending_submissions`, `trackwise_submission_sync_state`, and `trackwise_problem_sessions` (keeping only `trackwise_ext_config`).
- **Zero Code Retention:** Raw source code is never captured automatically, never written to `chrome.storage.local`, `chrome.storage.session`, or logs, and discarded after FastAPI inspection.
- **Known Limitations:**
  - If LeetCode mounts an out-of-viewport virtualized editor, `.view-lines` DOM fallback reads only rendered lines — use manual paste for long solutions.
  - Non-C++ languages return `unsupported_language` for deterministic AST rules while Mentor/Readiness flows remain available.

---

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Pairing returns `503` | `SUPABASE_SERVICE_ROLE_KEY` missing on backend | Set `SUPABASE_SERVICE_ROLE_KEY` on Render / backend `.env` and restart. |
| Pairing returns `404` / expired | Code expired (`>5 min`), already used, or web app & extension point to different backends | Generate a fresh code in Web `/settings` and verify **Backend API URL** in Settings matches the web app's backend. |
| `Failed to fetch` / CORS error | Backend `ALLOWED_ORIGINS` missing `chrome-extension://nddkdoadlpbjclmnamkbfbdnebeodmmd` | Update `ALLOWED_ORIGINS` on backend and restart. |
| Side panel shows stale problem | Tab reloaded mid-session | Click the refresh icon in the side-panel header. |
| `Could not detect an active editor automatically` | Tab opened before install or Monaco still initializing | Click **Read LeetCode editor** once loaded, or paste code in the fallback textarea. |
