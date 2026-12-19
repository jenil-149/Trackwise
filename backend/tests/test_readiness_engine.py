"""Tests for Sprint 6 Interview Readiness engine (8 PRD 7.11 dimensions) and problem slug APIs."""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from fastapi.testclient import TestClient

from app.schemas import SubmissionOutcome
from app.storage import InMemoryStore
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID, make_token

_CLEAN_CPP = """
#include <vector>
#include <unordered_map>
using namespace std;

class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int, int> seenIndex;
        for (int i = 0; i < static_cast<int>(nums.size()); ++i) {
            int complement = target - nums[i];
            if (seenIndex.count(complement)) {
                return {seenIndex[complement], i};
            }
            seenIndex[nums[i]] = i;
        }
        return {};
    }
};
""".strip()


def test_accepted_alone_leaves_readiness_insufficient_and_has_no_hiring_score(
    client: TestClient, store: InMemoryStore
) -> None:
    token_a = make_token(USER_A_ID)
    # Record Accepted submissions without reflections, analyses, or explanations
    import asyncio

    asyncio.run(
        store.insert_submission_idempotent(
            user=type("U", (), {"user_id": USER_A_ID})(),
            problem_id=TWO_SUM_ID,
            provider="leetcode_public",
            external_submission_id="acc-only-1",
            language="cpp",
            outcome=SubmissionOutcome.ACCEPTED,
            submitted_at=datetime.now(UTC),
            ingestion_status="synced",
            metadata={},
        )
    )

    resp = client.get("/api/v1/readiness", headers={"Authorization": f"Bearer {token_a}"})
    assert resp.status_code == 200
    body = resp.json()

    assert "overall_score" not in body
    assert "hiring_score" not in body
    assert len(body["dimensions"]) == 8
    assert body["insufficient_evidence_count"] == 8
    for dim in body["dimensions"]:
        assert dim["status"] == "insufficient_evidence"
        assert dim["score"] is None


def test_readiness_assessment_evaluates_explanation_and_transient_code_without_persisting_code(
    client: TestClient, store: InMemoryStore, caplog
) -> None:
    caplog.set_level(logging.INFO)
    token_a = make_token(USER_A_ID)
    token_b = make_token(USER_B_ID)
    secret_marker = "SECRET_MARKER_RAW_CPP_DO_NOT_STORE"
    code_with_marker = f"// {secret_marker}\n{_CLEAN_CPP}"

    # 1. Submitting source_code without consent_confirmed=True is rejected with code redacted
    rejected = client.post(
        "/api/v1/readiness/assess",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "approach_summary": "Use a hash map because single pass finds complements in O(1).",
            "source_code": code_with_marker,
            "consent_confirmed": False,
        },
    )
    assert rejected.status_code == 422
    assert secret_marker not in rejected.text

    # 2. Consented explanation + transient C++ analysis succeeds and stores zero raw code
    res = client.post(
        "/api/v1/readiness/assess",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "source_trigger": "extension_explain",
            "approach_summary": (
                "Using an unordered_map lets us look up the complement in O(1) because we track "
                "prior indices instead of scanning twice."
            ),
            "correctness_invariant": (
                "Loop invariant: seenIndex always holds every element before index i, guaranteeing "
                "earlier complements are matched once."
            ),
            "time_complexity": "O(n) single pass over nums",
            "space_complexity": "O(n) hash map storage in worst case",
            "edge_cases": ["empty or single-element vector", "duplicate values like [3, 3]"],
            "communication_notes": "First state brute force O(n^2), then tradeoff hash map O(n).",
            "source_code": code_with_marker,
            "language": "cpp",
            "consent_confirmed": True,
        },
    )
    assert res.status_code == 201
    data = res.json()
    dims = {d["dimension"]: d for d in data["dimensions"]}

    assert dims["approach_selection"]["status"] in {"developing", "ready"}
    assert dims["correctness_reasoning"]["status"] in {"developing", "ready"}
    assert dims["complexity_reasoning"]["status"] in {"developing", "ready"}
    assert dims["edge_case_handling"]["status"] in {"developing", "ready"}
    assert dims["code_readability"]["status"] in {"developing", "ready"}
    assert dims["decomposition"]["status"] in {"developing", "ready"}
    assert dims["communication"]["status"] in {"developing", "ready"}
    # Independence was not logged yet, so it must stay insufficient_evidence
    assert dims["independence"]["status"] == "insufficient_evidence"
    assert dims["independence"]["score"] is None

    # Option C guarantee: zero raw code stored in assessment record or logs
    assert len(store.readiness_assessments) == 1
    stored_json = store.readiness_assessments[0].model_dump_json()
    assert secret_marker not in stored_json
    assert store.readiness_assessments[0].explanation_summary["code_sha256"]
    assert secret_marker not in caplog.text

    # User B remains completely isolated
    res_b = client.get("/api/v1/readiness", headers={"Authorization": f"Bearer {token_b}"})
    assert res_b.status_code == 200
    assert res_b.json()["insufficient_evidence_count"] == 8
    assert res_b.json()["recent_assessments"] == []


def test_problem_slug_filter_and_idempotent_resolve(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)

    listed = client.get(
        "/api/v1/problems",
        headers={"Authorization": f"Bearer {token_a}"},
        params={"slug": "two-sum"},
    )
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["id"] == str(TWO_SUM_ID)

    resolved_existing = client.post(
        "/api/v1/problems/resolve",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"problem_slug": "two-sum", "provider": "leetcode"},
    )
    assert resolved_existing.status_code == 200
    assert resolved_existing.json()["id"] == str(TWO_SUM_ID)

    resolved_new = client.post(
        "/api/v1/problems/resolve",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_slug": "valid-anagram",
            "title": "Valid Anagram",
            "difficulty": "Easy",
            "provider": "leetcode",
        },
    )
    assert resolved_new.status_code == 200
    body = resolved_new.json()
    assert body["slug"] == "valid-anagram"
    assert body["external_url"] == "https://leetcode.com/problems/valid-anagram/"

    resolved_again = client.post(
        "/api/v1/problems/resolve",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"problem_slug": "valid-anagram", "provider": "leetcode"},
    )
    assert resolved_again.status_code == 200
    assert resolved_again.json()["id"] == body["id"]


def test_problem_status_filter_new_and_solved(client: TestClient) -> None:
    token_a = make_token(USER_A_ID)

    client.post(
        "/api/v1/problems/resolve",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_slug": "valid-anagram",
            "title": "Valid Anagram",
            "difficulty": "Easy",
            "provider": "leetcode",
        },
    )
    sub_res = client.post(
        "/api/v1/submissions",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "problem_id": str(TWO_SUM_ID),
            "language": "cpp",
            "outcome": "Accepted",
        },
    )
    assert sub_res.status_code in (200, 201)

    new_only = client.get(
        "/api/v1/problems",
        headers={"Authorization": f"Bearer {token_a}"},
        params={"status": "New"},
    )
    assert new_only.status_code == 200
    assert any(item["slug"] == "valid-anagram" for item in new_only.json()["items"])
    assert all(item["user_status"] == "New" for item in new_only.json()["items"])

    solved_only = client.get(
        "/api/v1/problems",
        headers={"Authorization": f"Bearer {token_a}"},
        params={"status": "Solved"},
    )
    assert solved_only.status_code == 200
    assert any(item["id"] == str(TWO_SUM_ID) for item in solved_only.json()["items"])
    assert all(item["user_status"] == "Solved" for item in solved_only.json()["items"])
