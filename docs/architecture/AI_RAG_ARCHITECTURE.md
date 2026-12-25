# AI & Hybrid RAG Architecture

Technical specification of Trackwise's retrieval-augmented generation (RAG) pipeline, embedding architecture, prompt engineering (`llm-v2`, `mentor-v3`, `rag-qa-v2`), guardrails, and privacy guarantees—grounded directly in `backend/app/rag/`, `backend/app/mentor/`, and `backend/app/prompts/`.

---

## 1. End-to-End RAG Pipeline

```mermaid
flowchart LR
    Src["Sources:<br/>Curated DSA JSON<br/>AST Findings<br/>Aggregated Mistakes"] --> Chunk["chunker.py<br/>Atomic insight chunks<br/>(no raw code)"]
    Chunk --> Hash["SHA-256 content_hash<br/>deduplication"]
    Hash --> Emb["embeddings.py<br/>gemini-embedding-001<br/>(768d, validated)"]
    Emb --> Store[("knowledge_chunks<br/>VECTOR(768) + GIN(fts)")]

    Query["User Query"] --> QEmb["Query Embedding<br/>(fallback: sparse-only)"]
    QEmb --> RPC["hybrid_search_knowledge_chunks<br/>Dense Top-25 + Sparse Top-25"]
    Store --> RPC
    RPC --> RRF["RRF Fusion (k=60)<br/>+ Metadata Reranking"]
    RRF --> Ctx["Bounded Context<br/>+ Few-Shot Examples<br/>+ Nonced UNTRUSTED_*"]
    Ctx --> LLM["Gemini 2.5 Flash-Lite<br/>(Structured Pydantic Output)"]
    LLM --> Guard["Citation Allowlist<br/>+ Leakage Check<br/>+ Single Retry / Fallback"]
    Guard --> Resp["Validated Response<br/>+ Verified Sources"]
```

---

## 2. Embedding Architecture (`backend/app/rag/embeddings.py`)

| Parameter | Actual Configured Value | Source |
|---|---|---|
| Provider | `google` (`google-genai` SDK, lazy import) | `config.py` |
| Model | `gemini-embedding-001` | `config.py` (`DEFAULT_EMBEDDING_MODEL`) |
| Dimensions | **`768`** (explicit `output_dimensionality=768`) | `config.py`, `0007_knowledge_chunks_pgvector.sql` |
| Embedding Version | `emb-v1` | `config.py` (`embedding_version`) |
| Validation | Exact length `768`, finite floats (no NaN/Inf), non-zero L2 norm | `validate_embedding_vector()` |
| Similarity Metric | Cosine distance (`<=>` with `vector_cosine_ops` HNSW index) | `0007`, `0009` |
| Retry & Rate Limit | `embedding_max_retries=3`, `embedding_timeout_seconds=12.0`, `embedding_rate_limit_per_minute=10` | `config.py` |

- `384d` embeddings remain a future experiment; production schema locks `VECTOR(768)`.
- When query embeddings fail or Gemini is unconfigured, `HybridRetriever` degrades automatically to **sparse-only PostgreSQL FTS** (`p_query_embedding IS NULL`) without breaking the request.

---

## 3. Chunking Strategy (`backend/app/rag/chunker.py`)

- **Principle:** One independent learning insight per chunk (`20–4000` characters, `CHUNK_SCHEMA_VERSION = "chunk-v1"`).
- **Allowed `source_type` values:**
  - Global verified (`user_id IS NULL`): `dsa_curated`, `interview_rubric`
  - Private user-owned (`user_id = auth.uid()`): `verified_finding`, `aggregated_mistake`
- **Deduplication:** Canonical lowercase SHA-256 over `source_type | source_id | category | normalized_content`, enforced by unique index `knowledge_chunks_dedup_idx`.
- **Zero raw code:** `build_analysis_finding_chunks` indexes only AST metrics (loop depth, nested scans, line range), `pattern_code`, `observed_evidence`, `inferred_risk`, and `uncertainty_note`.

---

## 4. Hybrid Retrieval & Reciprocal Rank Fusion (`retriever.py` + `0009`)

1. **Ownership Filtering First:** Both `dense_candidates` (top 25) and `sparse_candidates` (top 25) enforce `(kc.user_id IS NULL AND kc.is_verified = TRUE) OR (v_uid IS NOT NULL AND kc.user_id = v_uid)` **inside** the SQL CTEs.
2. **Sparse Query Construction:** Strips stopwords and caps at `12` terms before passing to `websearch_to_tsquery('english', ...)`.
3. **Reciprocal Rank Fusion (RRF):**

$$
\text{RRF}(d) = \sum_{r \in \{\text{dense}, \text{sparse}\}} \frac{1}{k + \text{rank}_r(d)} \quad (k = 60,\ \text{clamped } [1, 200])
$$

4. **Lightweight Metadata Reranking (Python, `retriever.py`):**
   - Concept overlap boost: `+0.015`
   - Active mistake pattern match: `+0.020`
   - Open/reopened mistake status boost: `+0.006`
   - Same problem boost: `+0.008`
   - Resolved mistake demotion: `-0.004`

---

## 5. Prompt Architecture (`llm-v2`, `mentor-v3`, `rag-qa-v2`) & Few-Shot Library

All three Gemini generation paths live behind explicit prompt versions and structured Pydantic validation:

| Path | Endpoint | Prompt Version | Key Prompt Discipline |
|---|---|---|---|
| Qualitative Code Review | `POST /api/v1/submissions/{id}/analyse-llm` | `llm-v2` (legacy: `llm-v1`) | Prerequisite check first, correctness/root cause before style, `evidence_refs`, `causal_explanation`, `severity`, `confidence` |
| Mentor Progressive Hints | `POST /api/v1/mentor/hint`, `/review` | `mentor-v3` | Explicit user-request priority (level is default + anti-spoil ceiling), 1–2 concise bullets, no repetition of prior turns, zero full-solution leakage at L1–3 |
| Global RAG Q&A | `POST /api/v1/mentor/ask` | `rag-qa-v2` | 4-way separation: current evidence, historical observation, hypothesis, unsupported claim; `SINGLE_SIGHTING_NOT_RECURRING` guard |

- **Reusable Few-Shot Library (`backend/app/prompts/few_shot.py`):** 8 compact examples across `submission_analysis`, `mentor_hint` (L1–L3), and `rag_qa`, selected deterministically by task/concept/hint level under a strict character budget.
- **Deterministic Findings Serializer (`backend/app/prompts/context.py`):** Passes complete structured AST findings, metrics, and limitations (capped at `3200` chars) instead of abbreviated summaries.

---

## 6. Guardrails & Failure Modes

| Failure Mode | Mitigation Status | Mechanism |
|---|---|---|
| Prompt injection via code/comments/chunks | Mitigated | Nonced `<UNTRUSTED_*>` XML envelopes + `sanitize_untrusted_text` |
| Fabricated / unauthorized citations | Mitigated | Server-side allowlist check (`validate_cited_chunk_ids`) against exact `allowed_chunk_ids` |
| Premature solution leakage (Levels 1–3) | Mitigated | Tree-sitter + heuristic leakage detector, 1 corrective retry, then deterministic fallback |
| Gemini outage / timeout / missing key | Mitigated | Lazy SDK import + sparse-only retrieval + deterministic RAG summary (`degraded_fallback: true`); `503` if zero matching evidence |
| Single mistake labeled "recurring" | Mitigated | `SINGLE_SIGHTING_NOT_RECURRING` context label + recurrence threshold `>= 2` distinct submissions |
| Lower hybrid Precision@5 vs sparse-only (baseline) | Resolved on equal K=5 | Expanded 40-query benchmark confirms fixed-K=5 Hybrid RRF outperforms Sparse-only; see [TESTING_AND_EVALUATION.md](../engineering/TESTING_AND_EVALUATION.md) for full metrics & denominator-bias analysis |
| Non-deterministic LLM outputs | Inherent | Mitigated with strict Pydantic schemas, offline deterministic prompt evals (`20` cases), and opt-in live runner (`live_prompt_eval.py`) |

For all measured retrieval/prompt benchmark numbers, dataset categories, and limitations, see [TESTING_AND_EVALUATION.md](../engineering/TESTING_AND_EVALUATION.md).

---

## 7. Privacy Architecture (Transient Code Processing)

- **Transient code handling:** Source code sent to `/analyse`, `/analyse-llm`, `/mentor/review`, or `/readiness/assess` (optional snippet) is parsed/inspected in memory and discarded after the request finishes without persisting or logging raw code. (Immutable Python `str`/`bytes` objects remain until normal garbage collection.)
- **External transmission disclosure:** Source code is sent to Google Gemini **only** when the user explicitly clicks an AI review action with `consent_confirmed: true`. Normal local analysis (`/analyse`) never calls Gemini.
- **Zero raw code persisted:** Neither `submissions`, `submission_analyses`, `llm_feedback`, `knowledge_chunks`, `mentor_messages`, nor `readiness_assessments` store raw source code columns or log source code text. `422` validation errors recursively redact `source_code`, `code_id`, `code_id_hash`, `encrypted_session`, and `iv`.
