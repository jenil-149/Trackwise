import http from "k6/http";
import { check, sleep } from "k6";
import {
  SUMMARY_TREND_STATS,
  buildSanitizedSummary,
  createMetrics,
  recordResponse,
  resolveTokenPool,
} from "./lib/auth.js";

const BACKEND_URL = (__ENV.BACKEND_URL || "https://trackwise-backend-ypmt.onrender.com").replace(/\/+$/, "");
const FRONTEND_URL = (__ENV.FRONTEND_URL || "https://trackwise-seven-roan.vercel.app").replace(/\/+$/, "");
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || "k6-summary.json";

const metrics = createMetrics();

export const options = {
  vus: Number(__ENV.K6_VUS || "1"),
  duration: __ENV.K6_DURATION || "30s",
  summaryTrendStats: SUMMARY_TREND_STATS,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{endpoint:health}": ["p(95)<1000"],
    "http_req_duration{endpoint:read_api}": ["p(95)<1500"],
    status_401: ["count==0"],
    status_403: ["count==0"],
    status_429: ["count==0"],
    status_5xx: ["count==0"],
    network_errors: ["count==0"],
  },
};

export function setup() {
  const hasAuth = Boolean(
    __ENV.TEST_ACCOUNTS_JSON || (__ENV.TEST_EMAIL && __ENV.TEST_PASSWORD) || __ENV.ACCESS_TOKEN,
  );
  if (!hasAuth) {
    return { tokens: [] };
  }
  const { tokens } = resolveTokenPool(__ENV, { requireAuth: false });
  return { tokens };
}

export default function (data) {
  const backendHealth = http.get(`${BACKEND_URL}/health`, {
    tags: { endpoint: "health", route: "backend_health" },
  });
  recordResponse(backendHealth, metrics, "backend_health");
  check(backendHealth, { "backend health 200": (r) => r.status === 200 });

  const frontendHealth = http.get(`${FRONTEND_URL}/api/health`, {
    tags: { endpoint: "health", route: "frontend_health" },
  });
  recordResponse(frontendHealth, metrics, "frontend_health");
  check(frontendHealth, { "frontend health 200": (r) => r.status === 200 });

  if (data.tokens.length > 0) {
    const token = data.tokens[(__VU - 1) % data.tokens.length];
    const headers = { Authorization: `Bearer ${token}` };
    const endpoints = [
      ["problems", "/api/v1/problems?limit=10"],
      ["learner_profile", "/api/v1/learner-profile"],
      ["analytics", "/api/v1/analytics?window_days=30"],
      ["workout", "/api/v1/workout"],
    ];
    for (const [name, path] of endpoints) {
      const res = http.get(`${BACKEND_URL}${path}`, {
        headers,
        tags: { endpoint: "read_api", route: name },
      });
      recordResponse(res, metrics, name);
      check(res, { [`${name} 200`]: (r) => r.status === 200 });
    }
    // Pace strictly under 60 req/min/user (4 auth calls / ~5s = ~48 req/min).
    sleep(4.8);
  } else {
    sleep(1);
  }
}

export function handleSummary(data) {
  const hasAuth = Boolean(
    __ENV.TEST_ACCOUNTS_JSON || (__ENV.TEST_EMAIL && __ENV.TEST_PASSWORD) || __ENV.ACCESS_TOKEN,
  );
  const summary = buildSanitizedSummary(data, {
    suite: "health_and_read",
    authenticated: hasAuth,
    vus: options.vus,
    duration: options.duration,
  });
  return {
    [SUMMARY_PATH]: `${JSON.stringify(summary, null, 2)}\n`,
    stdout: `k6 health_and_read summary written to ${SUMMARY_PATH} (authenticated=${hasAuth})\n`,
  };
}
