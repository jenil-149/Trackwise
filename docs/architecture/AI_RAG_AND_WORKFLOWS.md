# AI, Hybrid RAG & Core Workflows

Consolidates the embedding/RAG pipeline, prompt versions, guardrails, and end-to-end execution flows.

---

## 1. Hybrid RAG Pipeline

```mermaid
flowchart LR
    Src["Sources:<br/>Curated JSON<br/>AST Findings<br/>Aggregated Mistakes"] --> Chunk["chunker.py<br/>Atomic insight chunks<br/>(zero raw code)"]
    Chunk --> Hash["SHA-256 dedup"]
    Hash --> Emb["embeddings.py<br/>gemini-embedding-001 (768d)"]
    Emb --> Store[("knowledge_chunks<br/>VECTOR(768) + GIN(fts)")]
    Q["User Query"] --> QEmb["Query embedding<br/>(fallback: sparse-only)"]
    QEmb --> RPC["hybrid_search_knowledge_chunks<br/>Dense Top-25 + Sparse Top-25"]
    Store --> RPC
    RPC --> RRF["RRF (k=60) + metadata rerank"]
    RRF --> LLM["Gemini 2.5 Flash-Lite<br/>(Pydantic JSON)"]
    LLM --> Guard["Citation allowlist + leakage check<br/>+ 1 retry / fallback"]
```

- **Embeddings:** `gemini-embedding-001`, explicit `output_dimensionality=768` (`emb-v1`), validated finite non-zero L2 norm, cosine distance (`<=>`). Falls back automatically to sparse-only PostgreSQL FTS when unconfigured or failing.
- **Chunks:** `20–4000` chars (`chunk-v1`). Global (`user_id IS NULL, is_verified = TRUE`): `dsa_curated`, `interview_rubric`. Private (`user_id = auth.uid()`): `verified_finding`, `aggregated_mistake`. Deduplicated via SHA-256. Zero raw source code.
- **RRF & reranking:** SQL CTEs filter ownership **before** taking Top-25 dense and Top-25 sparse (stopwords stripped, max 12 terms). Fusion: $\text{RRF}(d) = \sum 1/(60 + \text{rank}(d))$. Python rerank nudges: concept overlap (`+0.015`), active mistake (`+0.020`), open/reopened (`+0.006`), same problem (`+0.008`), resolved (`-0.004`).

## 2. Prompt Versions & Guardrails

| Path | Endpoint | Prompt | Rules |
|---|---|---|---|
| Code Review | `POST /api/v1/submissions/{id}/analyse-llm` | `llm-v2` | Prerequisite check first, correctness before style, `evidence_refs`, SHA-256 `409` drift guard |
| Mentor Hints | `POST /api/v1/mentor/hint`, `/review` | `mentor-v3` | Explicit user-request priority, L1–5 ceiling, 1–2 concise bullets, zero solution leak at L1–3 |
| RAG Q&A | `POST /api/v1/mentor/ask` | `rag-qa-v2` | Separates current evidence, history, hypothesis, and unsupported claims; `SINGLE_SIGHTING_NOT_RECURRING` |

- **Prompt injection defense:** Nonced `<UNTRUSTED_*>` XML envelopes + `sanitize_untrusted_text`.
- **Citation allowlist:** `validate_cited_chunk_ids` rejects any ID not returned by retrieval.
- **Leakage defense:** Tree-sitter + heuristic detector triggers 1 corrective retry, then deterministic fallback.
- **Outage fallback:** Returns deterministic RAG summary (`degraded_fallback: true`) if evidence exists, or `503` if none matches.
- **Privacy:** Source code is sent to Gemini **only** when `consent_confirmed: true`. Never persisted or logged.

---

## 3. Core Workflows

### Analysis & Mistake Recurrence Lifecycle

```mermaid
flowchart TD
    A["Submit / Sync / Analyse Code"] --> B["Validate JWT & <= 64 KiB payload"]
    B --> C["LF normalize + SHA-256 (bytearray)"]
    C --> D{"cpp?"}
    D -- Yes --> E["Tree-sitter AST + rules"]
    D -- No --> F["unsupported_language limitation"]
    E --> G["Persist immutable submission_analyses"]
    F --> G
    G --> H["Zero bytearray in finally"]
    H --> I["Update detected_mistakes & mastery RPC"]
    I --> J["Background: chunk & embed insights"]
```

```mermaid
stateDiagram-v2
    [*] --> observing : 1st distinct submission
    observing --> open : >= 2 distinct submissions
    open --> improving : clean follow-up streak
    improving --> resolved : sustained clean submissions
    improving --> open : pattern re-detected
    resolved --> reopened : pattern returns
    reopened --> improving : clean follow-up streak
```

### Mentor Hints & Persistent `/mentor` Chat

```mermaid
sequenceDiagram
    actor User
    participant UI as MentorDrawer / RagChatWorkspace
    participant API as FastAPI MentorService
    participant DB as PostgreSQL (RLS)
    participant LLM as Gemini Flash-Lite

    User->>UI: Request hint or send question
    UI->>API: POST /mentor/hint or /mentor/ask (Bearer JWT)
    API->>DB: Load session / last 4 turns + Hybrid RRF retrieval
    API->>LLM: Nonced prompt + bounded context + few-shot
    API->>API: Allowlist citations + leakage check
    API->>DB: append_mentor_turn / append_mentor_chat_turn RPC
    API-->>UI: Validated response + verified evidence
```

### Chrome Extension AES-256-GCM Pairing

```mermaid
sequenceDiagram
    participant Web as Web /settings
    participant API as FastAPI + Supabase
    participant Ext as Chrome Side Panel

    Web->>Web: Generate codeId + AES-256-GCM key, encrypt tokens
    Web->>API: POST /api/v1/me/extension-pairing (hash, ciphertext, iv)
    Ext->>API: POST /api/v1/extension/pairing/claim (codeId)
    API->>API: RPC wipes ciphertext + iv atomically (300s TTL)
    Ext->>Ext: Decrypt in WebCrypto -> chrome.storage.local
```

### Key Error Responses

`401` invalid/expired JWT · `404` missing or other user's resource (anti-IDOR) · `409` SHA-256 buffer drift or hint-level concurrency conflict · `422` redacted validation error · `429` rate limit or daily quota (`Retry-After`) · `503` Gemini outage with no matching evidence.
