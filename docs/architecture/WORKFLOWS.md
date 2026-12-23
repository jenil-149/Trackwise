# Trackwise End-to-End Workflows

Sequence and state diagrams for the primary implemented execution paths.

---

## 1. User Authentication Flow

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js Login
    participant Auth as Supabase Auth
    participant CB as Auth Callback
    participant API as FastAPI Backend

    User->>Web: Enter email and password (or sign up)
    Web->>Auth: signInWithPassword or signUp (PKCE)
    Auth-->>CB: Auth code and session cookies
    CB-->>Web: Redirect to /dashboard
    Web->>API: Authorization Bearer JWT
    API->>API: Verify HS256 or JWKS signature and exp
    API-->>Web: Owner-scoped response (RLS enforced)
```

---

## 2. Submission, Transient Analysis & Mastery Update Flow

```mermaid
flowchart TD
    A["User logs / syncs submission<br/>or clicks Analyse Code"] --> B["Validate JWT & payload (<= 64 KiB)"]
    B --> C["Canonicalize LF + SHA-256 hash<br/>(bytearray in memory)"]
    C --> D{"Language == cpp?"}
    D -- Yes --> E["CppTreeSitterAdapter + deterministic rules"]
    D -- No --> F["Record unsupported_language limitation"]
    E --> G["Persist immutable submission_analyses<br/>(zero raw code stored)"]
    F --> G
    G --> H["Zero bytearray in finally block"]
    H --> I["Update detected_mistakes lifecycle"]
    I --> J["Recalculate Problem & Concept Mastery<br/>(transactional RPC)"]
    J --> K["Background: chunk & embed findings<br/>into knowledge_chunks (768d)"]
```

### Mistake Lifecycle State Diagram

```mermaid
stateDiagram-v2
    [*] --> observing : 1st distinct submission
    observing --> open : >= 2 distinct submissions
    open --> improving : clean follow-up streak
    improving --> resolved : sustained clean submissions
    improving --> open : pattern re-detected
    resolved --> reopened : pattern returns later
    reopened --> improving : clean follow-up streak
```

---

## 3. Contextual AI Mentor Sequence (Hint & Transient Review)

```mermaid
sequenceDiagram
    actor User
    participant UI as MentorDrawer or Extension
    participant API as FastAPI Mentor
    participant Ret as HybridRetriever
    participant LLM as Gemini Flash-Lite
    participant DB as PostgreSQL RLS

    User->>UI: Click Get Hint (or Clarify)
    UI->>API: POST /api/v1/mentor/hint (JWT, problem_id)
    API->>DB: get_or_create_mentor_session (hint)
    API->>Ret: Retrieve top chunks (dense + sparse RRF)
    Ret-->>API: Verified chunks + allowed_chunk_ids
    API->>LLM: Nonced prompt + context + few-shot
    alt Leakage detected at L1-L3
        API->>LLM: 1 corrective retry
    end
    LLM-->>API: Structured hint (or degraded fallback)
    API->>API: validate_cited_chunk_ids()
    API->>DB: append_mentor_turn RPC (atomic, server-controlled L1..5)
    DB-->>API: Persisted session + message
    API-->>UI: MentorTurnResponse (hint, evidence, uncertainties)
```

---

## 4. Persistent `/mentor` RAG Chat Flow (`session_type='chat'`)

```mermaid
sequenceDiagram
    actor User
    participant UI as RagChatWorkspace
    participant API as FastAPI Mentor Chat
    participant DB as PostgreSQL RLS
    participant Ret as HybridRetriever
    participant LLM as Gemini Flash-Lite

    UI->>API: GET /api/v1/mentor/sessions?session_type=chat&limit=30
    API->>DB: Paginated metadata query
    DB-->>UI: Sidebar list (no messages loaded yet)

    User->>UI: Click existing thread
    UI->>API: GET /api/v1/mentor/sessions/{id}
    API->>DB: Verify ownership (404 otherwise) + messages
    DB-->>UI: Hydrated thread (cached in memory)

    User->>UI: Send question (optimistic bubble)
    UI->>API: POST /api/v1/mentor/ask (question, session_id?)
    opt Existing session_id
        API->>DB: Load last 4 persisted turns server-side
    end
    API->>Ret: Hybrid RRF retrieval
    API->>LLM: Generate grounded answer + citations
    API->>API: Citation allowlist + leakage check
    opt New thread
        API->>DB: create_chat_session (deterministic <=44 char title)
    end
    API->>DB: append_mentor_chat_turn RPC (atomic user + mentor insert)
    API-->>UI: MentorAskResponse (session_id, session_title, answer, evidence)
```

*On API error (`429`, `503`, network error), the UI rolls back the optimistic user bubble and draft title and surfaces an inline retry alert.*

---

## 5. Chrome MV3 Extension & Encrypted Pairing Flow

```mermaid
sequenceDiagram
    participant Web as Web Settings
    participant API as FastAPI and Supabase
    participant Ext as Chrome Side Panel
    participant Tab as LeetCode Tab

    Web->>Web: Generate codeId and AES-256-GCM key, encrypt tokens
    Web->>API: POST /api/v1/me/extension-pairing (hash, ciphertext, iv)
    Ext->>API: POST /api/v1/extension/pairing/claim (codeId)
    API->>API: RPC wipes ciphertext and iv atomically (120s TTL)
    API-->>Ext: ciphertext and iv
    Ext->>Ext: Decrypt in WebCrypto, store in chrome.storage.local

    Note over Ext,Tab: Explicit user click only (no background scraping)
    Ext->>Tab: Request code (tab URL slug authoritative)
    Tab-->>Ext: Active editor code (or manual paste fallback)
    Ext->>API: POST /submissions and /analyse or /mentor/hint
```

---

## 6. Error & Guardrail Branches

| Failure Scenario | System Behavior | HTTP Status |
|---|---|---|
| Missing/expired/invalid JWT | Rejected before handler execution | `401 Unauthorized` |
| Accessing another user's session/submission | Ownership filter returns empty → generic not-found (anti-IDOR) | `404 Not Found` |
| Code buffer edited after `/analyse` (`SHA-256` mismatch) | Refuses `/analyse-llm` until re-analysed | `409 Conflict` |
| Concurrent hint level race | Optimistic lock conflict inside `append_mentor_turn` | `409 Conflict` |
| Missing consent / invalid input / >80-char title | Redacted validation error (no code echoed) | `422 Unprocessable Content` |
| Rate limit or daily AI/Mentor quota hit | Returns `Retry-After` header; no partial turn persisted | `429 Too Many Requests` |
| Gemini outage with **matching** evidence | Serves deterministic RAG summary (`degraded_fallback: true`) | `200 OK` |
| Gemini outage with **no** matching evidence | Controlled unavailable message; no empty session created | `503 Service Unavailable` |
