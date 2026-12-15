"""Tests for bounded non-blocking LeetCode topicTag enrichment and curated mapping."""

from __future__ import annotations

import httpx

from app.auth import AuthenticatedUser
from app.learning.backfill import enrich_problems_with_curated_tags, map_topic_tags_to_concepts
from app.schemas import Difficulty, JsonImportItem, JsonImportRequest
from app.storage import InMemoryStore
from tests.conftest import USER_A_ID


async def test_curated_topic_mapping_ignores_noisy_unmapped_tags() -> None:
    store = InMemoryStore()
    user = AuthenticatedUser(user_id=USER_A_ID, access_token="t")
    mappings = await store.list_topic_tag_mappings(user, provider="leetcode")

    matched = map_topic_tags_to_concepts(
        topic_tags=[
            ("math", "Math"),
            ("string", "String"),
            ("hash-table", "Hash Table"),
            ("unrecognized-future-tag", "Future Tag"),
        ],
        mappings=mappings,
    )
    assert len(matched) == 1
    assert matched[0].concept_key == "arrays_hashing"


async def test_bounded_enrichment_handles_unmapped_and_network_errors_without_blocking() -> None:
    store = InMemoryStore()
    user = AuthenticatedUser(user_id=USER_A_ID, access_token="t")
    requested_slugs: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        payload = json.loads(request.content.decode("utf-8"))
        slug = payload["variables"]["titleSlug"]
        requested_slugs.append(slug)
        if slug == "contains-duplicate":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "question": {
                            "questionId": "217",
                            "difficulty": "Easy",
                            "topicTags": [
                                {"name": "Array", "slug": "array"},
                                {"name": "Hash Table", "slug": "hash-table"},
                            ],
                        }
                    }
                },
            )
        if slug == "fizz-buzz":
            return httpx.Response(
                200,
                json={
                    "data": {
                        "question": {
                            "questionId": "412",
                            "difficulty": "Easy",
                            "topicTags": [{"name": "Math", "slug": "math"}],
                        }
                    }
                },
            )
        return httpx.Response(503, json={"errors": ["rate limited"]})

    transport = httpx.MockTransport(handler)
    from app.ingestion import ingest_json_batch

    res = await ingest_json_batch(
        store,
        user,
        JsonImportRequest(
            provider="json_import",
            items=[
                JsonImportItem(
                    problem_slug="contains-duplicate", outcome="Accepted", language="cpp"
                ),
                JsonImportItem(problem_slug="fizz-buzz", outcome="Accepted", language="cpp"),
                JsonImportItem(
                    problem_slug="transient-fail", outcome="Wrong Answer", language="cpp"
                ),
                JsonImportItem(problem_slug="over-cap-slug", outcome="Accepted", language="cpp"),
            ],
        ),
        enrichment_limit=3,
        graphql_transport=transport,
    )

    assert res.imported_count == 4
    assert res.failed_count == 0
    assert len(requested_slugs) == 3  # Bounded by enrichment_limit=3

    cd = next(p for p in store.problems.values() if p.slug == "contains-duplicate")
    assert [c.key for c in cd.concepts] == ["arrays_hashing"]
    assert cd.difficulty == Difficulty.EASY

    # Unmapped tags remain explicitly untagged
    fb = next(p for p in store.problems.values() if p.slug == "fizz-buzz")
    assert fb.concepts == []
    assert fb.difficulty == Difficulty.EASY

    # Direct call cap verification
    extra = await enrich_problems_with_curated_tags(
        store, user, problems=[], max_requests=5, transport=transport
    )
    assert extra == 0
