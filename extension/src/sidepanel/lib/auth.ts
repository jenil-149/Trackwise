import type { ExtensionConfig, StoredAuthSession } from "../../shared/types";
import { loadStoredSession, saveStoredSession } from "./storage";

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function fromBase64Url(b64url: string): Uint8Array {
  const pad = b64url.length % 4 === 0 ? "" : "=".repeat(4 - (b64url.length % 4));
  return fromBase64(b64url.replace(/-/g, "+").replace(/_/g, "/") + pad);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function parseJwtMetadata(accessToken: string): { email: string; expiresAt: number } {
  const fallbackExp = Math.floor(Date.now() / 1000) + 1800;
  try {
    const parts = accessToken.split(".");
    if (parts.length < 2) return { email: "Signed in", expiresAt: fallbackExp };
    const json = new TextDecoder().decode(fromBase64Url(parts[1]));
    const parsed = JSON.parse(json) as { email?: string; exp?: number };
    const exp = typeof parsed.exp === "number" && parsed.exp > 0 ? parsed.exp : fallbackExp;
    return { email: parsed.email ?? "Signed in", expiresAt: exp };
  } catch {
    return { email: "Signed in", expiresAt: fallbackExp };
  }
}

export async function signInWithEmailPassword(
  config: ExtensionConfig,
  email: string,
  password: string,
): Promise<StoredAuthSession> {
  if (!config.supabaseUrl || !config.supabasePublishableKey) {
    throw new Error("Configure Supabase URL & publishable key or pair from Trackwise Settings.");
  }
  const resp = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: config.supabasePublishableKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const body = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: { email?: string };
    error_description?: string;
    msg?: string;
  };
  if (!resp.ok || !body.access_token || !body.refresh_token) {
    throw new Error(body.error_description || body.msg || "Email/password sign-in failed.");
  }
  const session: StoredAuthSession = {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    email: body.user?.email ?? email.trim(),
    expiresAt: Math.floor(Date.now() / 1000) + Number(body.expires_in ?? 3600),
  };
  await saveStoredSession(session);
  return session;
}

export async function claimPairingCode(
  config: ExtensionConfig,
  rawPairingString: string,
): Promise<StoredAuthSession> {
  const cleaned = rawPairingString.trim();
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx <= 0 || dotIdx === cleaned.length - 1) {
    throw new Error("Invalid pairing code format.");
  }
  const codeId = cleaned.slice(0, dotIdx);
  const keyB64Url = cleaned.slice(dotIdx + 1);

  const claimResp = await fetch(`${config.apiBaseUrl}/api/v1/extension/pairing/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code_id: codeId }),
  });
  const claimData = (await claimResp.json().catch(() => ({}))) as {
    encrypted_session?: string;
    iv?: string;
    detail?: string;
  };
  if (!claimResp.ok || !claimData.encrypted_session || !claimData.iv) {
    throw new Error(claimData.detail || "Pairing code is invalid, expired, or already used.");
  }

  const aesKey = await globalThis.crypto.subtle.importKey(
    "raw",
    toArrayBuffer(fromBase64Url(keyB64Url)),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const decryptedBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(fromBase64(claimData.iv)) },
    aesKey,
    toArrayBuffer(fromBase64(claimData.encrypted_session)),
  );
  const tokens = JSON.parse(new TextDecoder().decode(decryptedBuf)) as {
    access_token?: string;
    refresh_token?: string;
  };
  if (!tokens.access_token || !tokens.refresh_token) {
    throw new Error("Decrypted pairing payload was incomplete.");
  }

  const meta = parseJwtMetadata(tokens.access_token);
  const session: StoredAuthSession = {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    email: meta.email,
    expiresAt: meta.expiresAt,
  };
  await saveStoredSession(session);
  return session;
}

export async function getValidAccessToken(config: ExtensionConfig): Promise<string | null> {
  const session = await loadStoredSession();
  if (!session) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (session.expiresAt - nowSec > 60) {
    return session.accessToken;
  }
  if (!config.supabaseUrl || !config.supabasePublishableKey) {
    return session.accessToken;
  }
  try {
    const resp = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        apikey: config.supabasePublishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh_token: session.refreshToken }),
    });
    if (!resp.ok) {
      await saveStoredSession(null);
      return null;
    }
    const body = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: { email?: string };
    };
    if (!body.access_token || !body.refresh_token) {
      await saveStoredSession(null);
      return null;
    }
    const refreshed: StoredAuthSession = {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      email: body.user?.email ?? session.email,
      expiresAt: Math.floor(Date.now() / 1000) + Number(body.expires_in ?? 3600),
    };
    await saveStoredSession(refreshed);
    return refreshed.accessToken;
  } catch {
    return session.accessToken;
  }
}

export async function signOutExtension(): Promise<void> {
  await saveStoredSession(null);
}
