import http from "k6/http";
import { check, sleep } from "k6";

const BACKEND_URL = (__ENV.BACKEND_URL || "https://trackwise-backend-ypmt.onrender.com").replace(/\/+$/, "");
const FRONTEND_URL = (__ENV.FRONTEND_URL || "https://trackwise-seven-roan.vercel.app").replace(/\/+$/, "");
const ACCESS_TOKEN = __ENV.ACCESS_TOKEN || "";

export const options = {
  vus: 5,
  duration: "30s",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{endpoint:health}": ["p(95)<1000"],
    "http_req_duration{endpoint:read_api}": ["p(95)<1500"],
  },
};

export default function () {
  const backendHealth = http.get(`${BACKEND_URL}/health`, {
    tags: { endpoint: "health" },
  });
  check(backendHealth, {
    "backend health 200": (r) => r.status === 200,
  });

  const frontendHealth = http.get(`${FRONTEND_URL}/api/health`, {
    tags: { endpoint: "health" },
  });
  check(frontendHealth, {
    "frontend health 200": (r) => r.status === 200,
  });

  if (ACCESS_TOKEN) {
    const authHeaders = {
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
      tags: { endpoint: "read_api" },
    };
    const problems = http.get(`${BACKEND_URL}/api/v1/problems?limit=10`, authHeaders);
    check(problems, {
      "problems 200": (r) => r.status === 200,
    });

    const profile = http.get(`${BACKEND_URL}/api/v1/learner-profile`, authHeaders);
    check(profile, {
      "learner-profile 200": (r) => r.status === 200,
    });
  }

  sleep(1);
}
