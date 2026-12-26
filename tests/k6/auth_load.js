import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";
import {
  SAFE_READ_REQ_PER_MIN_PER_USER,
  SUMMARY_TREND_STATS,
  buildSanitizedSummary,
  createMetrics,
  recordResponse,
  resolveTokenPool,
} from "./lib/auth.js";

const BACKEND_URL = (__ENV.BACKEND_URL || "https://trackwise-backend-ypmt.onrender.com").replace(/\/+$/, "");
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || "k6-load-summary.json";
const TARGET_VUS = Number(__ENV.TARGET_VUS || "5");
const DURATION = __ENV.TARGET_DURATION || "30s";
let detectedAccounts = Number(__ENV.K6_ACCOUNT_COUNT || "0");
if (detectedAccounts <= 0 && __ENV.TEST_ACCOUNTS_JSON) {
  try {
    const parsed = JSON.parse(__ENV.TEST_ACCOUNTS_JSON);
    if (Array.isArray(parsed) && parsed.length > 0) detectedAccounts = parsed.length;
  } catch (_e) {
    detectedAccounts = 1;
  }
}
const ACCOUNT_COUNT = Math.max(1, detectedAccounts || 1);
// Each iteration makes 4 authenticated read requests. Pace strictly below 60 req/min/user.
const ITERATIONS_PER_MIN = Math.max(
  1,
  Math.floor((Math.max(1, ACCOUNT_COUNT) * SAFE_READ_REQ_PER_MIN_PER_USER) / 4),
);

const metrics = createMetrics();

const ENDPOINTS = [
  ["problems", "/api/v1/problems?limit=10"],
  ["learner_profile", "/api/v1/learner-profile"],
  ["analytics", "/api/v1/analytics?window_days=30"],
  ["workout", "/api/v1/workout"],
];

export const options = {
  scenarios: {
    controlled_read_load: {
      executor: "constant-arrival-rate",
      rate: Number(__ENV.TARGET_RATE_PER_MIN || String(ITERATIONS_PER_MIN)),
      timeUnit: "1m",
      duration: DURATION,
      preAllocatedVUs: TARGET_VUS,
      maxVUs: Math.max(TARGET_VUS, Number(__ENV.TARGET_MAX_VUS || String(TARGET_VUS))),
    },
  },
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
  const tokenIdx = exec.scenario.iterationInTest % data.tokens.length;
  const token = data.tokens[tokenIdx];
  const headers = { Authorization: `Bearer ${token}` };

  for (const [key, path] of ENDPOINTS) {
    const res = http.get(`${BACKEND_URL}${path}`, {
      headers,
      tags: { endpoint: "read_api", route: key },
    });
    recordResponse(res, metrics, key);
    check(res, { [`${key} 200`]: (r) => r.status === 200 });
  }
}

export function handleSummary(data) {
  const summary = buildSanitizedSummary(data, {
    suite: "auth_load",
    vus: TARGET_VUS,
    duration: DURATION,
    ratePerMin: Number(__ENV.TARGET_RATE_PER_MIN || String(ITERATIONS_PER_MIN)),
    accountCount: ACCOUNT_COUNT,
  });
  return {
    [SUMMARY_PATH]: `${JSON.stringify(summary, null, 2)}\n`,
    stdout: `k6 auth_load summary written to ${SUMMARY_PATH}\n`,
  };
}
