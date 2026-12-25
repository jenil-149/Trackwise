import { validateApiBaseUrl } from "../../shared/problem";
import type {
  ExtensionConfig,
  ProblemSessionSnapshot,
  StoredAuthSession,
} from "../../shared/types";

const CONFIG_KEY = "trackwise_ext_config";
export const SESSION_KEY = "trackwise_ext_session";
export const HINT_STATE_KEY = "trackwise_hint_levels";
export const SYNCED_IDS_KEY = "trackwise_synced_submission_ids";
export const PENDING_QUEUE_KEY = "trackwise_pending_submissions";
export const SYNC_STATE_KEY = "trackwise_submission_sync_state";
export const PROBLEM_SESSIONS_KEY = "trackwise_problem_sessions";
const MAX_HINT_LEVEL_ENTRIES = 200;
const MAX_PROBLEM_SESSIONS = 25;
const MAX_TURNS_PER_PROBLEM = 20;

// In-memory fallback only when chrome.storage.session is unavailable (e.g. non-Chrome test env).
const memoryProblemSessions = new Map<string, ProblemSessionSnapshot>();

function hasChromeStorage(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
}

function hasSessionStorage(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.session);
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
  let apiBaseUrl = defaults.apiBaseUrl;
  if (savedApi) {
    try {
      apiBaseUrl = validateApiBaseUrl(savedApi);
    } catch {
      apiBaseUrl = defaults.apiBaseUrl;
    }
  }
  // Supabase URL and publishable key are fixed at build time (never overridden from local storage).
  return {
    apiBaseUrl,
    supabaseUrl: defaults.supabaseUrl,
    supabasePublishableKey: defaults.supabasePublishableKey,
  };
}

export async function saveExtensionConfig(config: ExtensionConfig): Promise<ExtensionConfig> {
  const defaults = getDefaultConfig();
  const safeSupabaseUrl = defaults.supabaseUrl ? validateApiBaseUrl(defaults.supabaseUrl) : "";
  const rawApi = config.apiBaseUrl.trim();
  const cleanedApiUrl = rawApi ? validateApiBaseUrl(rawApi) : defaults.apiBaseUrl;
  if (hasChromeStorage()) {
    // Store only explicit non-default API override so future releases update defaults cleanly.
    if (cleanedApiUrl === defaults.apiBaseUrl) {
      await chrome.storage.local.remove(CONFIG_KEY);
    } else {
      await chrome.storage.local.set({ [CONFIG_KEY]: { apiBaseUrl: cleanedApiUrl } });
    }
  }
  return {
    apiBaseUrl: cleanedApiUrl,
    supabaseUrl: safeSupabaseUrl,
    supabasePublishableKey: defaults.supabasePublishableKey,
  };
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

export async function clearPerUserStorage(): Promise<void> {
  memoryProblemSessions.clear();
  if (hasSessionStorage()) {
    await chrome.storage.session.remove(PROBLEM_SESSIONS_KEY);
  }
  if (!hasChromeStorage()) {
    return;
  }
  await chrome.storage.local.remove([
    SESSION_KEY,
    HINT_STATE_KEY,
    SYNCED_IDS_KEY,
    PENDING_QUEUE_KEY,
    SYNC_STATE_KEY,
  ]);
}

async function readAllProblemSessions(): Promise<Record<string, ProblemSessionSnapshot>> {
  if (hasSessionStorage()) {
    const res = await chrome.storage.session.get(PROBLEM_SESSIONS_KEY);
    return (res[PROBLEM_SESSIONS_KEY] as Record<string, ProblemSessionSnapshot> | undefined) ?? {};
  }
  return Object.fromEntries(memoryProblemSessions.entries());
}

async function writeAllProblemSessions(
  map: Record<string, ProblemSessionSnapshot>,
): Promise<void> {
  if (hasSessionStorage()) {
    await chrome.storage.session.set({ [PROBLEM_SESSIONS_KEY]: map });
    return;
  }
  memoryProblemSessions.clear();
  for (const [k, v] of Object.entries(map)) {
    memoryProblemSessions.set(k, v);
  }
}

export async function loadProblemSession(slug: string): Promise<ProblemSessionSnapshot | null> {
  const key = slug.trim().toLowerCase();
  if (!key) return null;
  const map = await readAllProblemSessions();
  return map[key] ?? null;
}

export async function saveProblemSession(snapshot: ProblemSessionSnapshot): Promise<void> {
  const key = snapshot.slug.trim().toLowerCase();
  if (!key) return;
  const map = await readAllProblemSessions();
  // Never persist raw source code; snapshot contains only structured mentor/analysis state.
  map[key] = {
    ...snapshot,
    slug: key,
    turns: snapshot.turns.slice(-MAX_TURNS_PER_PROBLEM),
    updatedAt: Date.now(),
  };
  const entries = Object.entries(map).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const trimmed = Object.fromEntries(entries.slice(0, MAX_PROBLEM_SESSIONS));
  await writeAllProblemSessions(trimmed);
}

export async function clearProblemSession(slug: string): Promise<void> {
  const key = slug.trim().toLowerCase();
  if (!key) return;
  const map = await readAllProblemSessions();
  if (key in map) {
    delete map[key];
    await writeAllProblemSessions(map);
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
  // Re-insert so Object.keys keeps insertion/recency order when trimming.
  delete map[slug];
  map[slug] = level;
  const keys = Object.keys(map);
  if (keys.length > MAX_HINT_LEVEL_ENTRIES) {
    for (const staleKey of keys.slice(0, keys.length - MAX_HINT_LEVEL_ENTRIES)) {
      delete map[staleKey];
    }
  }
  await chrome.storage.local.set({ [HINT_STATE_KEY]: map });
}
