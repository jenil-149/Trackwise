import { validateApiBaseUrl } from "../../shared/problem";
import type { ExtensionConfig, StoredAuthSession } from "../../shared/types";

const CONFIG_KEY = "trackwise_ext_config";
const SESSION_KEY = "trackwise_ext_session";
const HINT_STATE_KEY = "trackwise_hint_levels";

function hasChromeStorage(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
}

export const DEFAULT_PRODUCTION_API_URL = "https://trackwise-backend-ypmt.onrender.com";

export function getDefaultConfig(): ExtensionConfig {
  const apiBaseUrl =
    (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
    DEFAULT_PRODUCTION_API_URL;
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || "";
  const supabasePublishableKey =
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || "";
  return {
    apiBaseUrl: apiBaseUrl.replace(/\/$/, ""),
    supabaseUrl: supabaseUrl.replace(/\/$/, ""),
    supabasePublishableKey,
  };
}

export async function loadExtensionConfig(): Promise<ExtensionConfig> {
  const defaults = getDefaultConfig();
  if (!hasChromeStorage()) {
    return defaults;
  }
  const res = await chrome.storage.local.get(CONFIG_KEY);
  const saved = res[CONFIG_KEY] as Partial<ExtensionConfig> | undefined;
  const savedApi = saved?.apiBaseUrl?.trim() ?? "";
  const savedSupabaseUrl = saved?.supabaseUrl?.trim() ?? "";
  const savedSupabaseKey = saved?.supabasePublishableKey?.trim() ?? "";
  return {
    apiBaseUrl: savedApi ? validateApiBaseUrl(savedApi) : defaults.apiBaseUrl,
    supabaseUrl: (savedSupabaseUrl || defaults.supabaseUrl).replace(/\/$/, ""),
    supabasePublishableKey: savedSupabaseKey || defaults.supabasePublishableKey,
  };
}

export async function saveExtensionConfig(config: ExtensionConfig): Promise<ExtensionConfig> {
  const defaults = getDefaultConfig();
  const rawApi = config.apiBaseUrl.trim();
  const apiBaseUrl = rawApi ? validateApiBaseUrl(rawApi) : defaults.apiBaseUrl;
  const supabaseUrl = (config.supabaseUrl.trim() || defaults.supabaseUrl).replace(/\/$/, "");
  const supabasePublishableKey =
    config.supabasePublishableKey.trim() || defaults.supabasePublishableKey;

  // Store only explicit non-default overrides so future releases update defaults cleanly.
  const overrides: Partial<ExtensionConfig> = {};
  if (apiBaseUrl !== defaults.apiBaseUrl) {
    overrides.apiBaseUrl = apiBaseUrl;
  }
  if (supabaseUrl !== defaults.supabaseUrl) {
    overrides.supabaseUrl = supabaseUrl;
  }
  if (supabasePublishableKey !== defaults.supabasePublishableKey) {
    overrides.supabasePublishableKey = supabasePublishableKey;
  }

  if (hasChromeStorage()) {
    if (Object.keys(overrides).length === 0) {
      await chrome.storage.local.remove(CONFIG_KEY);
    } else {
      await chrome.storage.local.set({ [CONFIG_KEY]: overrides });
    }
  }
  return { apiBaseUrl, supabaseUrl, supabasePublishableKey };
}

export async function resetExtensionConfig(): Promise<ExtensionConfig> {
  if (hasChromeStorage()) {
    await chrome.storage.local.remove(CONFIG_KEY);
  }
  return getDefaultConfig();
}

export async function loadStoredSession(): Promise<StoredAuthSession | null> {
  if (!hasChromeStorage()) {
    return null;
  }
  const res = await chrome.storage.local.get(SESSION_KEY);
  const sess = res[SESSION_KEY] as StoredAuthSession | undefined;
  if (!sess?.accessToken || !sess?.refreshToken) {
    return null;
  }
  return sess;
}

export async function saveStoredSession(session: StoredAuthSession | null): Promise<void> {
  if (!hasChromeStorage()) {
    return;
  }
  if (!session) {
    await chrome.storage.local.remove(SESSION_KEY);
  } else {
    await chrome.storage.local.set({ [SESSION_KEY]: session });
  }
}

export async function loadHintLevel(slug: string): Promise<number | null> {
  if (!slug || !hasChromeStorage()) return null;
  const res = await chrome.storage.local.get(HINT_STATE_KEY);
  const map = (res[HINT_STATE_KEY] as Record<string, number> | undefined) ?? {};
  const val = map[slug];
  return typeof val === "number" ? val : null;
}

export async function persistHintLevel(slug: string, level: number): Promise<void> {
  if (!slug || !hasChromeStorage()) return;
  const res = await chrome.storage.local.get(HINT_STATE_KEY);
  const map = (res[HINT_STATE_KEY] as Record<string, number> | undefined) ?? {};
  map[slug] = level;
  await chrome.storage.local.set({ [HINT_STATE_KEY]: map });
}
