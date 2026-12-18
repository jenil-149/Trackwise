"use client";

import { Check, Copy, Key, PlugsConnected } from "@phosphor-icons/react";
import { useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { apiFetch } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import type { ExtensionPairingCreateResponse } from "@/types/api";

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
  releaseUrl = "https://github.com/jenil-149/Trackwise/releases",
}: {
  accessToken: string;
  releaseUrl?: string;
}) {
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <PlugsConnected size={20} className="text-[var(--accent)]" aria-hidden="true" />
            <h2
              id="extension-connect-heading"
              className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              Chrome Extension (MV3 Side Panel)
            </h2>
          </div>
          <p className="max-w-[var(--measure-prose)] text-[length:var(--text-sm)] text-[var(--text-muted)]">
            Install the free unpacked package without Chrome Web Store fees, then sign in with Email
            + Password or a one-time encrypted pairing code.
          </p>
        </div>

        <a
          href={releaseUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[var(--control-sm)] items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-elevated)]"
        >
          Download extension ZIP
        </a>
      </div>

      <ol className="list-decimal space-y-1 pl-5 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
        <li>Download and extract the latest `trackwise-extension-v*.zip` archive.</li>
        <li>Open `chrome://extensions` in Chrome and enable Developer mode.</li>
        <li>Click Load unpacked and select the extracted folder.</li>
        <li>Open a LeetCode problem and click the Trackwise toolbar icon to open the side panel.</li>
      </ol>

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
            Single-use, 2-minute TTL, AES-GCM encrypted in your browser.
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
