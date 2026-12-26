import http from "k6/http";
import { check, sleep } from "k6";

const BACKEND_URL = (__ENV.BACKEND_URL || "https://trackwise-backend-ypmt.onrender.com").replace(/\/+$/, "");
const FRONTEND_URL = (__ENV.FRONTEND_URL || "https://trackwise-seven-roan.vercel.app").replace(/\/+$/, "");
const ACCESS_TOKEN = __ENV.ACCESS_TOKEN || "";
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || "k6-summary.json";

export const options = {
  vus: Number(__ENV.K6_VUS || "5"),
  duration: __ENV.K6_DURATION || "30s",
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{endpoint:health}": ["p(95)<1000"],
    "http_req_duration{endpoint:read_api}": ["p(95)<1500"],
  },
};

export default function () {
  const backendHealth = http.get(`${BACKEND_URL}/health`, {
    tags: { endpoint: "health", route: "backend_health" },
  });
  check(backendHealth, {
    "backend health 200": (r) => r.status === 200,
  });

  const frontendHealth = http.get(`${FRONTEND_URL}/api/health`, {
    tags: { endpoint: "health", route: "frontend_health" },
  });
  check(frontendHealth, {
    "frontend health 200": (r) => r.status === 200,
  });

  if (ACCESS_TOKEN) {
    const authHeaders = {
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    };
    const endpoints = [
      ["problems", "/api/v1/problems?limit=10"],
      ["learner_profile", "/api/v1/learner-profile"],
      ["analytics", "/api/v1/analytics?window_days=30"],
      ["workout", "/api/v1/workout"],
    ];
    for (const [name, path] of endpoints) {
      const res = http.get(`${BACKEND_URL}${path}`, {
        ...authHeaders,
        tags: { endpoint: "read_api", route: name },
      });
      check(res, {
        [`${name} 200`]: (r) => r.status === 200,
      });
    }
  }

  sleep(1);
}

export function handleSummary(data) {
  // Export only aggregate latency/check metrics — never credentials, headers, or response bodies.
  const metrics = {};
  for (const [key, metric] of Object.entries(data.metrics || {})) {
    if (
      key.startsWith("http_req_duration") ||
      key === "http_req_waiting" ||
      key === "http_req_failed" ||
      key === "http_reqs" ||
      key === "checks"
    ) {
      metrics[key] = { type: metric.type, values: metric.values };
    }
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    authenticated: Boolean(ACCESS_TOKEN),
    vus: options.vus,
    duration: options.duration,
    metrics,
  };
  return {
    [SUMMARY_PATH]: `${JSON.stringify(summary, null, 2)}\n`,
    stdout: `k6 summary written to ${SUMMARY_PATH} (authenticated=${summary.authenticated})\n`,
  };
}
