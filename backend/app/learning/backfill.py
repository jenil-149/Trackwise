"""Bounded, non-blocking LeetCode metadata enrichment and curated topicTag mapping."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import TYPE_CHECKING

import httpx

from app.auth import AuthenticatedUser
from app.schemas import Difficulty, ProblemSummary, TopicTagMappingRow

if TYPE_CHECKING:
    from app.storage import TrackwiseStore

logger = logging.getLogger("trackwise.backfill")

_LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql"
_QUESTION_TAGS_QUERY = """
query questionTopicTags($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionId
    difficulty
    topicTags {
      name
      slug
    }
  }
}
"""


@dataclass(frozen=True)
class LeetCodeQuestionMetadata:
    slug: str
    question_id: str | None
    difficulty: Difficulty
    topic_tags: list[tuple[str, str]]  # (slug, name)


def _normalize_difficulty(raw: str | None) -> Difficulty:
    if not raw:
        return Difficulty.UNKNOWN
    cleaned = raw.strip().title()
    for d in (Difficulty.EASY, Difficulty.MEDIUM, Difficulty.HARD):
        if cleaned == d.value:
            return d
    return Difficulty.UNKNOWN


async def fetch_leetcode_problem_metadata(
    *,
    slug: str,
    transport: httpx.AsyncBaseTransport | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> LeetCodeQuestionMetadata | None:
    """Fetch public problem difficulty and topicTags cleanly; never blocks ingestion on failure."""
    clean_slug = slug.strip().lower()
    if not clean_slug:
        return None
    try:
        if http_client is not None and transport is None:
            resp = await http_client.post(
                _LEETCODE_GRAPHQL_URL,
                headers={"Content-Type": "application/json", "Referer": "https://leetcode.com"},
                json={"query": _QUESTION_TAGS_QUERY, "variables": {"titleSlug": clean_slug}},
            )
        else:
            async with httpx.AsyncClient(timeout=4.0, transport=transport) as client:
                resp = await client.post(
                    _LEETCODE_GRAPHQL_URL,
                    headers={
                        "Content-Type": "application/json",
                        "Referer": "https://leetcode.com",
                    },
                    json={"query": _QUESTION_TAGS_QUERY, "variables": {"titleSlug": clean_slug}},
                )
        if resp.status_code != 200:
            return None
        payload = resp.json()
        question = (
            payload.get("data", {}).get("question")
            if isinstance(payload, dict) and isinstance(payload.get("data"), dict)
            else None
        )
        if not isinstance(question, dict):
            return None
        raw_tags = question.get("topicTags") or []
        tags: list[tuple[str, str]] = []
        for tag in raw_tags:
            if not isinstance(tag, dict):
                continue
            tag_slug = str(tag.get("slug") or "").strip().lower()
            tag_name = str(tag.get("name") or tag_slug).strip()
            if tag_slug:
                tags.append((tag_slug, tag_name))
        qid = str(question.get("questionId") or "").strip() or None
        return LeetCodeQuestionMetadata(
            slug=clean_slug,
            question_id=qid,
            difficulty=_normalize_difficulty(question.get("difficulty")),
            topic_tags=tags,
        )
    except Exception as exc:  # pragma: no cover - defensive boundary
        logger.debug("Non-blocking LeetCode metadata fetch failed for slug=%s: %s", clean_slug, exc)
        return None


def map_topic_tags_to_concepts(
    *,
    topic_tags: list[tuple[str, str]],
    mappings: list[TopicTagMappingRow],
) -> list[TopicTagMappingRow]:
    """Deterministically resolve curated topicTag mappings; unmapped tags stay ignored."""
    by_slug = {
        m.tag_slug.strip().lower(): m for m in mappings if m.provider == "leetcode" and m.is_active
    }
    matched: list[TopicTagMappingRow] = []
    seen_concept_ids: set[str] = set()
    for tag_slug, _name in topic_tags:
        mapping = by_slug.get(tag_slug.strip().lower())
        if mapping is None or mapping.concept_id is None:
            continue
        cid = str(mapping.concept_id)
        if cid not in seen_concept_ids:
            seen_concept_ids.add(cid)
            matched.append(mapping)
    matched.sort(key=lambda m: (m.priority, m.tag_slug))
    return matched


_ENRICH_CONCURRENCY = 3


async def enrich_problems_with_curated_tags(
    store: TrackwiseStore,
    user: AuthenticatedUser,
    *,
    problems: list[ProblemSummary],
    max_requests: int = 10,
    transport: httpx.AsyncBaseTransport | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> int:
    """Enrich up to `max_requests` untagged problems using curated topic_tag_mappings."""
    if max_requests <= 0 or not problems:
        return 0

    candidates: list[ProblemSummary] = []
    seen_pids: set[str] = set()
    for prob in problems:
        pid = str(prob.id)
        if pid in seen_pids or prob.concepts:
            continue
        seen_pids.add(pid)
        candidates.append(prob)
        if len(candidates) >= max_requests:
            break

    if not candidates:
        return 0

    mappings = await store.list_topic_tag_mappings(user, provider="leetcode")
    if not mappings:
        return 0

    sem = asyncio.Semaphore(_ENRICH_CONCURRENCY)

    async def _fetch_one(
        prob: ProblemSummary, shared_client: httpx.AsyncClient | None
    ) -> LeetCodeQuestionMetadata | None:
        async with sem:
            return await fetch_leetcode_problem_metadata(
                slug=prob.slug,
                transport=transport,
                http_client=shared_client,
            )

    if http_client is not None and transport is None:
        fetched = await asyncio.gather(
            *(_fetch_one(prob, http_client) for prob in candidates),
            return_exceptions=True,
        )
    elif transport is None and len(candidates) > 1:
        async with httpx.AsyncClient(timeout=4.0) as local_client:
            fetched = await asyncio.gather(
                *(_fetch_one(prob, local_client) for prob in candidates),
                return_exceptions=True,
            )
    else:
        fetched = await asyncio.gather(
            *(_fetch_one(prob, None) for prob in candidates),
            return_exceptions=True,
        )

    enriched_count = 0
    for prob, meta in zip(candidates, fetched, strict=True):
        if isinstance(meta, BaseException) or meta is None:
            continue
        matched = map_topic_tags_to_concepts(topic_tags=meta.topic_tags, mappings=mappings)
        concept_ids = [m.concept_id for m in matched if m.concept_id is not None]
        updated = await store.apply_problem_enrichment(
            user,
            problem_id=prob.id,
            concept_ids=concept_ids,
            difficulty=meta.difficulty if prob.difficulty == Difficulty.UNKNOWN else None,
            topic_tag_slugs=[slug for slug, _ in meta.topic_tags],
        )
        if updated:
            enriched_count += 1
    return enriched_count
