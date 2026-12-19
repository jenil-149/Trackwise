"use client";

import { Check, Copy, DownloadSimple, Key, PuzzlePiece } from "@phosphor-icons/react";
import { useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { apiFetch } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import type { ExtensionPairingCreateResponse } from "@/types/api";

const EXTENSION_VERSION = "0.1.0";

const INSTALL_STEPS = [
  {
    title: "Download",
    detail: `Click Download extension to obtain trackwise-extension-v${EXTENSION_VERSION}.zip.`,
  },
  {
    title: "Extract",
    detail:
      "Extract the ZIP archive into a permanent folder. Do not load the ZIP file directly into Chrome.",
  },
  {
    title: "Open Chrome Extensions",
    detail: "Navigate to chrome://extensions in Chrome and enable Developer mode.",
  },
  {
    title: "Load extension",
    detail: "Click Load unpacked and select the extracted folder containing manifest.json.",
  },
  {
    title: "Open LeetCode",
    detail: "Open a LeetCode problem and click the Trackwise icon to open the side panel.",
  },
  {
    title: "Connect your account",
    detail: "Sign in inside the side panel or paste the one-time pairing code generated below.",
  },
];

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function ExtensionConnectPanel({
  accessToken,
  downloadUrl = "/api/extension/download",
}: {
  accessToken: string;
  downloadUrl?: string;
}) {
  const [downloaded, setDownloaded] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statusBadge = pairingCode
    ? { label: "Pairing ready · await connect", tone: "border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--ok)]" }
    : downloaded
      ? {
          label: "Downloaded · not confirmed installed",
          tone: "border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--warn)]",
        }
      : {
          label: "Not connected",
          tone: "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)]",
        };

  async function handleGeneratePairingCode() {
    setCreating(true);
    setError(null);
    setCopied(false);

    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const activeAccess = session?.access_token ?? accessToken;
      const activeRefresh = session?.refresh_token ?? "";
      if (!activeAccess || !activeRefresh) {
        throw new Error(
          "An active browser session with refresh token is required. Sign in again to pair.",
        );
      }
      if (!globalThis.crypto?.subtle) {
        throw new Error("WebCrypto is required in your browser to encrypt extension pairing.");
      }

      const codeBytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      const keyBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
      const ivBytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const codeId = toHex(codeBytes);

      const digest = await globalThis.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(codeId),
      );
      const codeIdHash = toHex(new Uint8Array(digest));

      const aesKey = await globalThis.crypto.subtle.importKey(
        "raw",
        keyBytes,
        { name: "AES-GCM" },
        false,
        ["encrypt"],
      );
      const payloadBytes = new TextEncoder().encode(
        JSON.stringify({ access_token: activeAccess, refresh_token: activeRefresh }),
      );
      const encryptedBuf = await globalThis.crypto.subtle.encrypt(
        { name: "AES-GCM", iv: ivBytes },
        aesKey,
        payloadBytes,
      );

      const created = await apiFetch<ExtensionPairingCreateResponse>(
        "/api/v1/me/extension-pairing",
        activeAccess,
        {
          method: "POST",
          body: JSON.stringify({
            code_id_hash: codeIdHash,
            encrypted_session: toBase64(new Uint8Array(encryptedBuf)),
            iv: toBase64(ivBytes),
          }),
        },
      );

      setPairingCode(`${codeId}.${toBase64Url(keyBytes)}`);
      setExpiresAt(created.expires_at);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate pairing code.");
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!pairingCode || !navigator.clipboard) return;
    await navigator.clipboard.writeText(pairingCode);
    setCopied(true);
  }

  return (
    <section
      aria-labelledby="extension-connect-heading"
      className="space-y-5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <PuzzlePiece size={20} className="text-[var(--accent)]" aria-hidden="true" />
            <h2
              id="extension-connect-heading"
              className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              Trackwise Chrome Extension
            </h2>
            <span className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
              v{EXTENSION_VERSION}
            </span>
          </div>
          <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
            Get coding guidance while solving problems on LeetCode.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`rounded-[var(--radius-sm)] border px-2.5 py-1 text-[length:var(--text-xs)] font-medium ${statusBadge.tone}`}
          >
            {statusBadge.label}
          </span>
          <a
            href={downloadUrl}
            download={`trackwise-extension-v${EXTENSION_VERSION}.zip`}
            onClick={() => setDownloaded(true)}
            className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <DownloadSimple size={15} aria-hidden="true" />
            <span>Download extension</span>
          </a>
        </div>
      </div>

      <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {INSTALL_STEPS.map((step, idx) => (
          <li
            key={step.title}
            className="flex gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-3 text-[length:var(--text-xs)]"
          >
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] font-semibold tabular-nums text-[var(--accent)]"
            >
              {idx + 1}
            </span>
            <div className="space-y-0.5">
              <p className="font-semibold text-[var(--text)]">
                Step {idx + 1} — {step.title}
              </p>
              <p className="text-[var(--text-secondary)]">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      <details className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-[length:var(--text-xs)]">
        <summary className="cursor-pointer font-semibold text-[var(--text)]">
          Troubleshooting
        </summary>
        <dl className="mt-2.5 space-y-2 text-[var(--text-secondary)]">
          <div>
            <dt className="font-semibold text-[var(--text)]">Extension not visible?</dt>
            <dd>Click the Chrome puzzle-piece toolbar icon and pin Trackwise Coding Companion.</dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--text)]">Developer mode disabled?</dt>
            <dd>Open chrome://extensions and toggle Developer mode on in the top-right corner.</dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--text)]">Invalid manifest error?</dt>
            <dd>
              Extract the ZIP first and select the folder that directly contains manifest.json (not
              the ZIP archive itself or its assets subfolder).
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--text)]">Extension not connecting?</dt>
            <dd>
              Generate a fresh one-time pairing code (valid for 2 minutes) or verify the Backend API
              URL inside extension settings.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-[var(--text)]">LeetCode page not detected?</dt>
            <dd>
              Open a problem URL matching leetcode.com/problems/... and click Refresh in the side
              panel header.
            </dd>
          </div>
        </dl>
      </details>

      <div className="space-y-3 border-t border-[var(--border)] pt-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleGeneratePairingCode}
            disabled={creating}
            className="inline-flex min-h-[var(--control-md)] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-[length:var(--text-sm)] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            <Key size={16} aria-hidden="true" />
            <span>{creating ? "Generating code..." : "Generate one-time pairing code"}</span>
          </button>
          <span className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
            Single-use encrypted connection code (expires in 2 minutes).
          </span>
        </div>

        {error ? (
          <p role="alert" className="text-[length:var(--text-sm)] text-[var(--danger)]">
            {error}
          </p>
        ) : null}

        {pairingCode ? (
          <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--ok-border)] bg-[var(--ok-soft)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[length:var(--text-xs)] font-semibold text-[var(--ok)]">
                One-time pairing code ready
              </span>
              {expiresAt ? (
                <span className="font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
                  Expires <FormattedTimestamp iso={expiresAt} />
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-[length:var(--text-xs)] text-[var(--text)]">
                {pairingCode}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
              >
                {copied ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    <span>Copy code</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
