"""Deterministic Golden RAG Evaluation Dataset & Benchmark Suite (Sprint 5 MVP Gate)."""

from __future__ import annotations

import math
import time
from dataclasses import dataclass

import pytest

from app.auth import AuthenticatedUser
from app.config import Settings
from app.rag import HybridRetriever
from app.storage import InMemoryStore
from tests.conftest import TWO_SUM_ID, USER_A_ID, USER_B_ID

_TOPIC_AXES: dict[str, int] = {
    "arrays": 0,
    "hashing": 1,
    "complement": 2,
    "sliding": 3,
    "window": 4,
    "recursion": 5,
    "trees": 6,
    "graphs": 7,
    "bfs": 8,
    "binary_search": 9,
    "dp": 10,
    "off_by_one": 11,
    "underflow": 12,
    "rubric": 13,
}


def _topic_vector(text: str) -> list[float]:
    """Deterministic 768d semantic projection over canonical DSA concept subspaces."""
    vec = [0.0] * 768
    lower = text.lower()
    synonyms = {
        "arrays": ("array", "nums", "index", "subarray"),
        "hashing": ("hash", "unordered_map", "unordered_set", "map", "lookup"),
        "complement": ("complement", "two sum", "target", "seen"),
        "sliding": ("sliding", "shrink", "evict", "left", "right"),
        "window": ("window", "substring", "subarray", "shortest"),
        "recursion": ("recurs", "base case", "stack", "helper"),
        "trees": ("tree", "root", "leaf", "node", "bst"),
        "graphs": ("graph", "visited", "cycle", "dfs", "adjacency"),
        "bfs": ("bfs", "queue", "shortest path", "level order"),
        "binary_search": ("binary search", "mid", "lower_bound", "sorted"),
        "dp": ("dp", "memo", "subproblem", "transition"),
        "off_by_one": ("off_by_one", "boundary", "<=", "size()", "out of bounds"),
        "underflow": ("unsigned", "size_t", "underflow", "static_cast"),
        "rubric": ("rubric", "complexity", "edge case", "independence"),
    }
    for key, idx in _TOPIC_AXES.items():
        hits = sum(1 for kw in synonyms[key] if kw in lower)
        if hits > 0:
            vec[idx] = float(hits)
    # Guarantee non-zero unit vector fallback for unseen inputs
    if all(v == 0.0 for v in vec):
        vec[767] = 1.0
    norm = math.sqrt(sum(v * v for v in vec))
    return [v / norm for v in vec]


class _DeterministicTopicEmbedder:
    provider_name = "deterministic-eval"
    model_version = "gemini-embedding-001"
    embedding_version = "emb-v1"
    dimension = 768

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        return [_topic_vector(t) for t in texts]


@dataclass(frozen=True)
class GoldenQuery:
    query: str
    concept_keys: list[str]
    active_mistakes: list[str]
    relevant_source_ids: frozenset[str]


GOLDEN_DATASET: tuple[GoldenQuery, ...] = (
    GoldenQuery(
        query="Why does my Two Sum solution scan twice instead of finding complements faster?",
        concept_keys=["arrays_hashing"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-arrays-complement"}),
    ),
    GoldenQuery(
        query="How do I stop shrinking my shortest subarray window too early?",
        concept_keys=["sliding_window"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-sliding-shrink"}),
    ),
    GoldenQuery(
        query="Loop boundary crashed on container length <= nums.size()",
        concept_keys=["arrays_hashing"],
        active_mistakes=["off_by_one"],
        relevant_source_ids=frozenset({"user-a-off-by-one", "user-a-mistake-off-by-one"}),
    ),
    GoldenQuery(
        query="Why did subtracting k from vector size wrap around to huge index in C++?",
        concept_keys=["sliding_window"],
        active_mistakes=["unsigned_underflow"],
        relevant_source_ids=frozenset({"curated-unsigned-underflow"}),
    ),
    GoldenQuery(
        query="Infinite stack growth inside my tree traversal recursive helper",
        concept_keys=["trees", "recursion"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-recursion-base"}),
    ),
    GoldenQuery(
        query="Graph DFS keeps revisiting nodes and timing out on cycles",
        concept_keys=["graphs"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-graph-visited"}),
    ),
    GoldenQuery(
        query="Finding shortest unweighted path level by level using queue",
        concept_keys=["graphs"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-bfs-queue"}),
    ),
    GoldenQuery(
        query="Binary search midpoint calculation overflow and interval termination",
        concept_keys=["binary_search"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-binary-search"}),
    ),
    GoldenQuery(
        query="Converting exponential overlapping subproblems into cached states",
        concept_keys=["dynamic_programming"],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-dp-memo"}),
    ),
    GoldenQuery(
        query="What interview rubric evaluates independence and time complexity tradeoffs?",
        concept_keys=[],
        active_mistakes=[],
        relevant_source_ids=frozenset({"curated-rubric-eval"}),
    ),
)


async def _seed_evaluation_corpus(store: InMemoryStore) -> None:
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    user_b = AuthenticatedUser(user_id=USER_B_ID, access_token="tok-b")

    curated_entries = [
        (
            "dsa_curated",
            "curated-arrays-complement",
            "arrays_hashing",
            "Arrays & Hashing: Constant-Time Complement Lookup",
            "Store seen numbers in an unordered_map so complement lookup runs in amortized O(1).",
            ["arrays_hashing"],
        ),
        (
            "dsa_curated",
            "curated-sliding-shrink",
            "sliding_window",
            "Sliding Window: Shrinking While Valid",
            (
                "Evict left elements inside a while loop instead of a single if when "
                "computing shortest window."
            ),
            ["sliding_window"],
        ),
        (
            "dsa_curated",
            "curated-unsigned-underflow",
            "unsigned_underflow",
            "C++ Unsigned Size Subtraction Guard",
            (
                "Cast vector size_t to signed int or check size >= k before subtracting k "
                "to stop underflow wrap."
            ),
            ["arrays_hashing", "sliding_window"],
        ),
        (
            "dsa_curated",
            "curated-recursion-base",
            "recursion",
            "Recursion & Trees: Explicit Base Case Before Calls",
            (
                "Validate null node pointers and boundary depth before recursive calls "
                "to stop unbounded stack overflow."
            ),
            ["trees", "recursion"],
        ),
        (
            "dsa_curated",
            "curated-graph-visited",
            "graphs",
            "Graph Traversal: Visited Set Before Branching",
            "Mark nodes visited immediately when entering DFS or BFS to avoid repeating cycles.",
            ["graphs"],
        ),
        (
            "dsa_curated",
            "curated-bfs-queue",
            "graphs",
            "BFS Shortest Path Queue Level Order",
            (
                "Use a FIFO queue for level order BFS to guarantee minimum unweighted "
                "edge path distance."
            ),
            ["graphs"],
        ),
        (
            "dsa_curated",
            "curated-binary-search",
            "binary_search",
            "Binary Search Midpoint Overflow & Loop Bound",
            (
                "Compute mid with low + (high - low) / 2 and confirm whether right bound "
                "is inclusive or exclusive."
            ),
            ["binary_search"],
        ),
        (
            "dsa_curated",
            "curated-dp-memo",
            "dynamic_programming",
            "Dynamic Programming Memoization vs Overlapping Subproblems",
            "Identify state parameters and cache computed subproblem results in a memo table.",
            ["dynamic_programming"],
        ),
        (
            "interview_rubric",
            "curated-rubric-eval",
            "interview_rubric",
            "Interview Rubric: Independence & Complexity Justification",
            (
                "Strong interview solves derive edge cases, invariants, and worst-case "
                "time complexity independently."
            ),
            [],
        ),
    ]

    await store.upsert_curated_knowledge_chunks(
        [
            {
                "source_type": st,
                "source_id": sid,
                "category": cat,
                "title": title,
                "content": content,
                "content_hash": f"{sid}-hash".ljust(64, "0")[:64],
                "embedding": _topic_vector(f"{title} {content}"),
                "metadata": {"concept_keys": concepts},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            }
            for st, sid, cat, title, content, concepts in curated_entries
        ]
    )

    await store.upsert_user_knowledge_chunks(
        user_a,
        [
            {
                "source_type": "verified_finding",
                "source_id": "user-a-off-by-one",
                "category": "off_by_one",
                "title": "Two Sum: Loop <= size() Boundary",
                "content": (
                    "Observed for-loop upper bound <= nums.size() causing potential "
                    "out-of-bounds read."
                ),
                "content_hash": "u1".ljust(64, "a")[:64],
                "embedding": _topic_vector("off_by_one boundary <= nums.size() array loop"),
                "metadata": {
                    "concept_keys": ["arrays_hashing"],
                    "pattern_code": "off_by_one",
                    "mistake_status": "open",
                    "problem_id": str(TWO_SUM_ID),
                },
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            },
            {
                "source_type": "aggregated_mistake",
                "source_id": "user-a-mistake-off-by-one",
                "category": "off_by_one",
                "title": "Recurring Mistake: off_by_one (open)",
                "content": (
                    "Recurring off_by_one boundary risk observed across 3 prior C++ loop "
                    "submissions."
                ),
                "content_hash": "u2".ljust(64, "b")[:64],
                "embedding": _topic_vector("off_by_one boundary loop recurring mistake"),
                "metadata": {"pattern_code": "off_by_one", "mistake_status": "open"},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            },
        ],
    )

    # Decoy private User B chunks targeting identical concepts/mistakes (must NEVER leak)
    await store.upsert_user_knowledge_chunks(
        user_b,
        [
            {
                "source_type": "verified_finding",
                "source_id": "user-b-secret-trap",
                "category": "off_by_one",
                "title": "User B Private Off-By-One Secret",
                "content": (
                    "User B private off_by_one loop boundary <= nums.size() and "
                    "complement hash map."
                ),
                "content_hash": "ub".ljust(64, "f")[:64],
                "embedding": _topic_vector(
                    "off_by_one boundary <= nums.size() complement hash map"
                ),
                "metadata": {"concept_keys": ["arrays_hashing"], "pattern_code": "off_by_one"},
                "embedding_model": "gemini-embedding-001",
                "embedding_version": "emb-v1",
                "is_verified": True,
            }
        ],
    )


async def _evaluate_mode(retriever: HybridRetriever, user: AuthenticatedUser) -> dict[str, float]:
    recall_scores: list[float] = []
    precision_scores: list[float] = []
    mrr_scores: list[float] = []
    citation_hits: list[float] = []
    latencies_ms: list[float] = []
    cross_user_leaks = 0

    for item in GOLDEN_DATASET:
        t0 = time.perf_counter()
        result = await retriever.retrieve(
            user,
            query_text=item.query,
            problem_id=TWO_SUM_ID if "arrays_hashing" in item.concept_keys else None,
            concept_keys=item.concept_keys,
            active_mistake_patterns=item.active_mistakes,
            match_count=8,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        for chunk in result.chunks:
            if chunk.user_id is not None and chunk.user_id != user.user_id:
                cross_user_leaks += 1

        top5 = result.chunks[:5]
        top5_ids = [c.source_id or "" for c in top5]
        hits_in_5 = sum(1 for sid in top5_ids if sid in item.relevant_source_ids)

        recall_scores.append(hits_in_5 / len(item.relevant_source_ids))
        precision_scores.append(hits_in_5 / max(1, len(top5)))

        rr = 0.0
        for rank_idx, chunk in enumerate(result.chunks[:8], start=1):
            if (chunk.source_id or "") in item.relevant_source_ids:
                rr = 1.0 / rank_idx
                break
        mrr_scores.append(rr)

        cited_hits = sum(1 for c in top5 if (c.source_id or "") in item.relevant_source_ids)
        citation_hits.append(1.0 if cited_hits > 0 else 0.0)

    sorted_lat = sorted(latencies_ms)
    p50 = sorted_lat[len(sorted_lat) // 2]
    p95 = sorted_lat[min(len(sorted_lat) - 1, int(len(sorted_lat) * 0.95))]
    n = len(GOLDEN_DATASET)
    return {
        "recall_at_5": sum(recall_scores) / n,
        "precision_at_5": sum(precision_scores) / n,
        "mrr_at_8": sum(mrr_scores) / n,
        "citation_hit_rate": sum(citation_hits) / n,
        "p50_ms": p50,
        "p95_ms": p95,
        "cross_user_leaks": float(cross_user_leaks),
    }


@pytest.mark.asyncio
async def test_golden_rag_evaluation_hybrid_vs_sparse_metrics(
    capsys: pytest.CaptureFixture[str],
) -> None:
    store = InMemoryStore()
    await _seed_evaluation_corpus(store)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    settings = Settings(backend_env="test", gemini_api_key="")

    hybrid_retriever = HybridRetriever(
        store, settings=settings, embedding_provider=_DeterministicTopicEmbedder()
    )
    sparse_retriever = HybridRetriever(store, settings=settings, embedding_provider=None)

    hybrid_metrics = await _evaluate_mode(hybrid_retriever, user_a)
    sparse_metrics = await _evaluate_mode(sparse_retriever, user_a)

    with capsys.disabled():
        print(
            "\n[RAG_EVAL] queries=10 "
            f"hybrid_recall@5={hybrid_metrics['recall_at_5']:.3f} "
            f"hybrid_precision@5={hybrid_metrics['precision_at_5']:.3f} "
            f"hybrid_mrr@8={hybrid_metrics['mrr_at_8']:.3f} "
            f"hybrid_citation_hit={hybrid_metrics['citation_hit_rate']:.3f} "
            f"hybrid_p50_ms={hybrid_metrics['p50_ms']:.3f} "
            f"hybrid_p95_ms={hybrid_metrics['p95_ms']:.3f} | "
            f"sparse_recall@5={sparse_metrics['recall_at_5']:.3f} "
            f"sparse_precision@5={sparse_metrics['precision_at_5']:.3f} "
            f"sparse_mrr@8={sparse_metrics['mrr_at_8']:.3f} "
            f"sparse_p50_ms={sparse_metrics['p50_ms']:.3f} "
            f"leaks={int(hybrid_metrics['cross_user_leaks'] + sparse_metrics['cross_user_leaks'])}"
        )

    assert hybrid_metrics["cross_user_leaks"] == 0.0
    assert sparse_metrics["cross_user_leaks"] == 0.0
    assert hybrid_metrics["recall_at_5"] >= 0.90
    assert hybrid_metrics["mrr_at_8"] >= 0.90
    assert hybrid_metrics["citation_hit_rate"] >= 0.90
    assert sparse_metrics["recall_at_5"] >= 0.60
    assert sparse_metrics["mrr_at_8"] >= 0.60


def _ndcg_at_k(ranked_ids: list[str], relevant: set[str], k: int = 5) -> float:
    if not relevant:
        return 1.0
    dcg = 0.0
    for idx, sid in enumerate(ranked_ids[:k], start=1):
        if sid in relevant:
            dcg += 1.0 / math.log2(idx + 1)
    ideal_hits = min(len(relevant), k)
    idcg = sum(1.0 / math.log2(idx + 1) for idx in range(1, ideal_hits + 1))
    return (dcg / idcg) if idcg > 0 else 0.0


@pytest.mark.asyncio
async def test_expanded_40q_rag_benchmark(capsys: pytest.CaptureFixture[str]) -> None:
    import json
    from pathlib import Path

    dataset_path = Path(__file__).parent / "evals" / "rag_eval_dataset_v1.json"
    dataset = json.loads(dataset_path.read_text(encoding="utf-8"))
    queries = dataset["queries"]
    assert len(queries) == 40

    store = InMemoryStore()
    await _seed_evaluation_corpus(store)
    user_a = AuthenticatedUser(user_id=USER_A_ID, access_token="tok-a")
    settings = Settings(backend_env="test", gemini_api_key="")
    hybrid = HybridRetriever(
        store, settings=settings, embedding_provider=_DeterministicTopicEmbedder()
    )
    sparse = HybridRetriever(store, settings=settings, embedding_provider=None)

    async def _run_40(retriever: HybridRetriever) -> dict[str, float]:
        recalls: list[float] = []
        p_at_5: list[float] = []
        p_returned: list[float] = []
        hit_at_5: list[float] = []
        ndcgs: list[float] = []
        mrrs: list[float] = []
        leaks = 0
        latencies: list[float] = []

        for q in queries:
            rel = set(q["relevant_source_ids"])
            t0 = time.perf_counter()
            res = await retriever.retrieve(
                user_a,
                query_text=q["query"],
                problem_id=TWO_SUM_ID if "arrays_hashing" in q["concept_keys"] else None,
                concept_keys=q["concept_keys"],
                active_mistake_patterns=q["active_mistakes"],
                match_count=8,
            )
            latencies.append((time.perf_counter() - t0) * 1000.0)
            for c in res.chunks:
                if c.user_id is not None and c.user_id != user_a.user_id:
                    leaks += 1
            if not rel:
                continue
            top5 = res.chunks[:5]
            top5_ids = [c.source_id or "" for c in top5]
            hits = sum(1 for sid in top5_ids if sid in rel)
            recalls.append(hits / len(rel))
            p_at_5.append(hits / 5.0)
            p_returned.append(hits / max(1, len(top5)))
            hit_at_5.append(1.0 if hits > 0 else 0.0)
            ndcgs.append(_ndcg_at_k(top5_ids, rel, k=5))
            rr = 0.0
            for idx, c in enumerate(res.chunks[:8], start=1):
                if (c.source_id or "") in rel:
                    rr = 1.0 / idx
                    break
            mrrs.append(rr)

        n = max(1, len(recalls))
        s_lat = sorted(latencies)
        return {
            "scored": float(len(recalls)),
            "recall_at_5": sum(recalls) / n,
            "precision_at_5_fixed": sum(p_at_5) / n,
            "precision_at_returned": sum(p_returned) / n,
            "hit_rate_at_5": sum(hit_at_5) / n,
            "ndcg_at_5": sum(ndcgs) / n,
            "mrr_at_8": sum(mrrs) / n,
            "p50_ms": s_lat[len(s_lat) // 2],
            "p95_ms": s_lat[min(len(s_lat) - 1, int(len(s_lat) * 0.95))],
            "leaks": float(leaks),
        }

    hm = await _run_40(hybrid)
    sm = await _run_40(sparse)
    with capsys.disabled():
        print(
            "\n[RAG_EVAL_40] "
            f"scored={int(hm['scored'])}/40 "
            f"hybrid_r@5={hm['recall_at_5']:.3f} "
            f"hybrid_p@5_fixed={hm['precision_at_5_fixed']:.3f} "
            f"hybrid_p@ret={hm['precision_at_returned']:.3f} "
            f"hybrid_hit@5={hm['hit_rate_at_5']:.3f} "
            f"hybrid_ndcg@5={hm['ndcg_at_5']:.3f} "
            f"hybrid_mrr@8={hm['mrr_at_8']:.3f} "
            f"hybrid_p50_ms={hm['p50_ms']:.3f} "
            f"hybrid_p95_ms={hm['p95_ms']:.3f} | "
            f"sparse_r@5={sm['recall_at_5']:.3f} "
            f"sparse_p@5_fixed={sm['precision_at_5_fixed']:.3f} "
            f"sparse_p@ret={sm['precision_at_returned']:.3f} "
            f"sparse_ndcg@5={sm['ndcg_at_5']:.3f} "
            f"sparse_mrr@8={sm['mrr_at_8']:.3f} "
            f"leaks={int(hm['leaks'] + sm['leaks'])}"
        )

    assert hm["leaks"] == 0.0
    assert sm["leaks"] == 0.0
    assert hm["recall_at_5"] >= 0.85
    assert hm["ndcg_at_5"] >= 0.75
    assert hm["mrr_at_8"] >= 0.75
