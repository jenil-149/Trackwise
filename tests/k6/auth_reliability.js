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
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || "k6-reliability-summary.json";
const SLEEP_SECONDS = Number(__ENV.K6_SLEEP_SECONDS || "4.8"); // 4 calls / ~4.8s = ~50 req/min (< 60/min cap)

const metrics = createMetrics();

const ENDPOINTS = [
  ["problems", "/api/v1/problems?limit=10"],
  ["learner_profile", "/api/v1/learner-profile"],
  ["analytics", "/api/v1/analytics?window_days=30"],
  ["workout", "/api/v1/workout"],
];

export const options = {
  vus: 1,
  duration: __ENV.K6_DURATION || "30s",
  summaryTrendStats: SUMMARY_TREND_STATS,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{endpoint:read_api}": ["p(95)<1500"],
    status_401: ["count==0"],
    status_403: ["count==0"],
    status_429: ["count==0"],
    status_5xx: ["count==0"],
    network_errors: ["count==0"],
  },
};

export function setup() {
  const { tokens } = resolveTokenPool(__ENV, { requireAuth: true });
  return { tokens };
}

export default function (data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const headers = { Authorization: `Bearer ${token}` };

  for (const [key, path] of ENDPOINTS) {
    const res = http.get(`${BACKEND_URL}${path}`, {
      headers,
      tags: { endpoint: "read_api", route: key },
    });
    recordResponse(res, metrics, key);
    check(res, { [`${key} 200`]: (r) => r.status === 200 });
  }

  sleep(SLEEP_SECONDS);
}

export function handleSummary(data) {
  const summary = buildSanitizedSummary(data, {
    suite: "auth_reliability",
    vus: options.vus,
    duration: options.duration,
  });
  return {
    [SUMMARY_PATH]: `${JSON.stringify(summary, null, 2)}\n`,
    stdout: `k6 auth_reliability summary written to ${SUMMARY_PATH}\n`,
  };
}
