import http from "k6/http";
import { Counter, Trend } from "k6/metrics";

export const SUMMARY_TREND_STATS = ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"];
export const SAFE_READ_REQ_PER_MIN_PER_USER = 52; // Margin under backend 60 req/min/user limiter.

export function createMetrics() {
  return {
    status2xx: new Counter("status_2xx"),
    status401: new Counter("status_401"),
    status403: new Counter("status_403"),
    status429: new Counter("status_429"),
    status5xx: new Counter("status_5xx"),
    networkErrors: new Counter("network_errors"),
    endpoints: {
      backend_health: new Trend("ep_backend_health_ms", true),
      frontend_health: new Trend("ep_frontend_health_ms", true),
      problems: new Trend("ep_problems_ms", true),
      learner_profile: new Trend("ep_learner_profile_ms", true),
      analytics: new Trend("ep_analytics_ms", true),
      workout: new Trend("ep_workout_ms", true),
    },
  };
}

export function recordResponse(res, metrics, endpointKey) {
  if (!res || res.status === 0 || (res.error_code && res.error_code !== 0)) {
    metrics.networkErrors.add(1);
  } else if (res.status >= 200 && res.status < 300) {
    metrics.status2xx.add(1);
  } else if (res.status === 401) {
    metrics.status401.add(1);
  } else if (res.status === 403) {
    metrics.status403.add(1);
  } else if (res.status === 429) {
    metrics.status429.add(1);
  } else if (res.status >= 500) {
    metrics.status5xx.add(1);
  }
  const trend = endpointKey ? metrics.endpoints[endpointKey] : null;
  if (trend && res && typeof res.timings?.duration === "number") {
    trend.add(res.timings.duration);
  }
}

export function fetchAccessToken({ supabaseUrl, publishableKey, email, password }) {
  if (!supabaseUrl || !publishableKey) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required to mint a fresh JWT.");
  }
  if (!email || !password) {
    throw new Error("Test account email and password are required to mint a fresh JWT.");
  }
  const url = `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/token?grant_type=password`;
  const res = http.post(url, JSON.stringify({ email, password }), {
    headers: {
      apikey: publishableKey,
      "Content-Type": "application/json",
    },
    tags: { endpoint: "auth_token" },
  });
  if (res.status !== 200) {
    throw new Error(`Supabase password login failed with HTTP ${res.status} (credentials not logged).`);
  }
  let body;
  try {
    body = res.json();
  } catch (_e) {
    throw new Error("Supabase auth response was not valid JSON.");
  }
  if (!body || typeof body.access_token !== "string" || body.access_token.length < 20) {
    throw new Error("Supabase auth response did not include a valid access_token.");
  }
  return body.access_token;
}

export function verifyToken({ backendUrl, token }) {
  const res = http.get(`${backendUrl.replace(/\/+$/, "")}/api/v1/problems?limit=1`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { endpoint: "auth_preflight" },
  });
  if (res.status !== 200) {
    throw new Error(`Auth pre-flight failed with HTTP ${res.status} on GET /api/v1/problems?limit=1.`);
  }
}

export function resolveTokenPool(env, { requireAuth = true } = {}) {
  const backendUrl = (env.BACKEND_URL || "https://trackwise-backend-ypmt.onrender.com").replace(/\/+$/, "");
  const supabaseUrl = (env.SUPABASE_URL || "").replace(/\/+$/, "");
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY || "";

  let tokens = [];
  if (env.TEST_ACCOUNTS_JSON) {
    let accounts;
    try {
      accounts = JSON.parse(env.TEST_ACCOUNTS_JSON);
    } catch (_e) {
      throw new Error("TEST_ACCOUNTS_JSON must be valid JSON array of {email, password}.");
    }
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw new Error("TEST_ACCOUNTS_JSON must be a non-empty array.");
    }
    tokens = accounts.map((acct) =>
      fetchAccessToken({
        supabaseUrl,
        publishableKey,
        email: acct.email,
        password: acct.password,
      }),
    );
  } else if (env.TEST_EMAIL && env.TEST_PASSWORD) {
    tokens = [
      fetchAccessToken({
        supabaseUrl,
        publishableKey,
        email: env.TEST_EMAIL,
        password: env.TEST_PASSWORD,
      }),
    ];
  } else if (env.ACCESS_TOKEN) {
    tokens = [env.ACCESS_TOKEN.trim()];
  } else if (requireAuth) {
    throw new Error(
      "Provide TEST_ACCOUNTS_JSON, or TEST_EMAIL + TEST_PASSWORD (+ SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY), or ACCESS_TOKEN.",
    );
  }

  for (let i = 0; i < tokens.length; i++) {
    verifyToken({ backendUrl, token: tokens[i] });
  }
  return { backendUrl, tokens };
}

export function buildSanitizedSummary(data, meta) {
  const wantedMetrics = [
    "http_req_duration",
    "http_req_duration{endpoint:health}",
    "http_req_duration{endpoint:read_api}",
    "http_req_waiting",
    "http_req_failed",
    "http_reqs",
    "checks",
    "status_2xx",
    "status_401",
    "status_403",
    "status_429",
    "status_5xx",
    "network_errors",
    "ep_backend_health_ms",
    "ep_frontend_health_ms",
    "ep_problems_ms",
    "ep_learner_profile_ms",
    "ep_analytics_ms",
    "ep_workout_ms",
  ];
  const metrics = {};
  for (const key of wantedMetrics) {
    const metric = data.metrics && data.metrics[key];
    if (metric) {
      metrics[key] = { type: metric.type, values: metric.values };
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    ...meta,
    metrics,
  };
}
