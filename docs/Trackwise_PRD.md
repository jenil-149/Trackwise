# Trackwise — Project Requirements & AI Agent Implementation Brief

**Document type:** Product Requirements Document (PRD) + Software Requirements Specification (SRS) + implementation brief  
**Project:** Trackwise  
**Status:** Consolidated target specification  
**Primary audience:** AI coding agents, developers, reviewers, and project contributors  


---

## 1. Purpose of this document

This document defines what Trackwise is intended to become, what it must do, how its major components should work together, and how implementation should be approached. It is written so an AI coding agent can use it as the primary product and engineering brief.

The document combines the requirements and architectural decisions established during project planning. It is not a claim that every described capability already exists in the repository.

### Implementation status labels

- **Existing / reported:** Functionality or technology identified in the current project during earlier review. The agent must verify it in the repository before relying on it.
- **Planned — MVP:** Required for the first useful version of the improved product.
- **Planned — Later:** Valuable extension that should not block the MVP.
- **Verify:** A detail that must be confirmed by inspecting the current codebase, schema, APIs, or external platform constraints.

When there is a conflict between this document and the current code, do not silently rewrite the application. Inspect the implementation, identify the conflict, propose the smallest safe migration, and preserve working behaviour unless a requirement explicitly replaces it.

---

## 2. Product overview

### 2.1 Product vision

**Trackwise is an adaptive coding intelligence and interview-readiness platform that learns from a user's problem-solving history, identifies recurring weaknesses, and recommends targeted practice to improve independent problem-solving.**

It should go beyond recording whether a coding problem was solved. It should build an evidence-based picture of how the learner approaches problems, where they repeatedly struggle, whether they can solve independently, and whether they can transfer a concept to a new problem.

### 2.2 Problem being solved

Typical coding-practice platforms provide problem lists, completion status, topic tags, streaks, and sometimes fixed revision schedules. Those features do not reliably answer:

- What kind of mistake does this learner repeatedly make?
- Is a failed attempt evidence of a conceptual weakness, or just a one-off coding error?
- Can the learner independently recognise and apply a DSA pattern to a new problem?
- Does the learner understand the complexity and edge cases of their solution?
- Which intervention is most useful now: retry the same problem, revise a concept, solve a transfer problem, or practise explaining a solution?
- Is the learner actually improving over time?

Trackwise should answer these questions using structured activity data, deterministic code analysis, carefully constrained AI assistance, and evaluated recommendations.

### 2.3 Core differentiator

The main product loop is:

**Submission and learning activity → evidence extraction → recurring mistake and concept analysis → personalised intervention → follow-up attempt → measured learning outcome.**

The defensible product value is the quality of the learner model and the effectiveness of its interventions, not simply the presence of a chatbot or a large problem catalogue.

### 2.4 Product positioning

> An adaptive coding intelligence platform that learns from your coding mistakes, tracks your DSA understanding, and improves your independent problem-solving and interview readiness.

Do not position the product as only an AI-powered LeetCode tracker, generic chatbot, problem-list clone, or fixed-spaced-repetition application.

---

## 3. Product goals and non-goals

### 3.1 Goals

1. Maintain a reliable, user-owned history of coding practice and submissions.
2. Analyse both accepted and unsuccessful attempts where data is available and the user has authorised access.
3. Identify likely code-quality issues, recurring mistake patterns, and potential concept weaknesses.
4. Distinguish problem completion from actual problem mastery and concept mastery.
5. Recommend practice based on evidence, confidence, history, and learning outcomes.
6. Offer progressive hints that help users solve independently rather than immediately revealing solutions.
7. Evaluate interview-relevant code quality and explanation skills using transparent criteria.
8. Show evidence of learning progress, including whether previously observed mistakes recur less often.
9. Keep infrastructure affordable and suitable for an early-stage project using free or low-cost tiers where practical.
10. Keep the architecture understandable, testable, and maintainable for a small development team.

### 3.2 Non-goals for the MVP

The MVP is not required to:

- Replace LeetCode, Codeforces, HackerRank, or other problem platforms.
- Host a complete online judge or compile and execute arbitrary user code in the production web server.
- Reproduce or redistribute copyrighted problem statements, editorials, or solution banks.
- Guarantee exact algorithmic time complexity from arbitrary source code.
- Automatically diagnose a user's ability from one failed submission.
- Train a large foundation model from scratch.
- Perform uncontrolled, real-time online model updates after every user action.
- Build a microservice for every module.
- Require a paid vector database or paid model provider.
- Guarantee interview success or predict hiring outcomes.

### 3.3 Success criteria

The product is successful when it can demonstrate that it:

- Detects recurring issues with acceptable precision and evidence.
- Produces recommendations users can understand and act on.
- Reduces recurrence of previously identified mistakes across comparable opportunities.
- Improves independent solving and concept transfer, not merely completion counts.
- Provides useful feedback without fabricating historical evidence or leaking full solutions prematurely.
- Operates within a controlled infrastructure and AI usage budget.

---

## 4. Users and primary use cases

### 4.1 Primary user

A student, self-taught developer, or software engineering interview candidate who regularly practises DSA problems and wants to improve problem-solving ability and interview readiness.

### 4.2 Main user journeys

1. **Connect and import:** Sign in, connect or configure a supported coding-platform source, and import available problem/submission history.
2. **Practise:** Open a problem, solve it, and record the result and assistance used.
3. **Analyse:** Request code analysis and receive evidence-backed feedback.
4. **Reflect:** Rate confidence and indicate whether the solution was independent or assisted.
5. **Understand weaknesses:** Review recurring mistake patterns and concept mastery.
6. **Follow a recommendation:** Retry a problem, revise a concept, attempt a transfer problem, or practise an explanation.
7. **Use the AI mentor:** Request a progressive hint or code review without immediately receiving a full solution.
8. **Measure progress:** Review changes in mastery, mistake recurrence, independence, and interview-readiness dimensions.

---

## 5. Product principles and decision rules

These principles must guide implementation and resolve ambiguous product decisions.

### 5.1 Evidence before judgement

- A single failed attempt must not automatically label a user weak in a concept.
- A single accepted submission must not automatically mark a concept as mastered.
- Recommendations and feedback should cite observable evidence: submission outcome, code structure, confidence response, hint usage, or repeated behaviour.
- Distinguish confirmed facts from model-generated hypotheses.

### 5.2 Problem mastery is not concept mastery

Track these separately:

- **Problem status:** New, Attempted, Solved, Mastered.
- **Concept status:** Weak, Developing, Proficient, Strong.

Solving one Two Sum-style problem confidently does not prove mastery of every hash-map use case. Similarly, a learner may solve a problem after hints without being able to solve a new problem independently.

### 5.3 Do not schedule unnecessary repetition

The system must not blindly schedule every solved problem for revision.

Example: if a learner independently solves a problem, explains the approach and complexity correctly, handles edge cases, and reports high confidence, the system may mark that problem as mastered and avoid routine repetition. If later activity reveals difficulty with the same concept, the system can reactivate the concept and recommend targeted practice.

### 5.4 Separate the algorithm from workload planning

If a scheduling algorithm proposes a review interval, store that interval separately from any workload-balancing date adjustment. The interface must not disguise a workload adjustment as the algorithm's predicted memory interval.

### 5.5 Deterministic analysis before generative AI

Use ordinary code parsing, rules, metadata, and structured history for checks that can be performed reliably. Use an LLM for explanation, synthesis, and interactive guidance where it adds value. Do not delegate every classification to an LLM.

### 5.6 User control and privacy

- Sync and code retention must be transparent.
- Analyse editor code only after an explicit user action.
- Keep private learning history scoped to its owner.
- Do not use user submissions to train shared models without explicit consent.

---

## 6. Current project baseline — verify before changing

Earlier project review identified the following baseline. The coding agent must confirm each item in the actual repository before implementation.

| Area | Previously identified baseline | Required agent action |
|---|---|---|
| Frontend | Next.js + TypeScript | Inspect routing, components, state management, and existing conventions. Keep it unless there is a strong technical reason to change. |
| Backend/data | Supabase PostgreSQL and Supabase Auth | Inspect migrations, tables, policies, generated types, and existing server/client access patterns. |
| Coding platform integration | LeetCode GraphQL integration | Inspect how it authenticates, queries, handles pagination, and stores imported data. Verify current reliability and terms before extending it. |
| Sync | Accepted-submission sync was identified | Check whether unsuccessful attempts are available and whether the current sync can safely support them. Do not claim full submission coverage until verified. |
| Problem data | Problem bank and topic tags | Reuse and extend existing records; avoid duplicating the problem catalogue. |
| Learning history | Activity logs and problem patterns | Inspect schema and event meanings before creating new equivalents. |
| Revision | SM-2 implementation | Treat as a baseline/reference implementation, not automatically as the final adaptive scheduler. |
| Workout | Workout page was described as a placeholder | Inspect current page and route; implement the new practice workflow without assuming it is complete. |

Known issues noted during the earlier review of the SM-2 flow; verify whether they remain:

- The implementation appeared to use a first successful interval of 6 days and second interval of 10 days, rather than the common baseline of 1 day and then 6 days.
- The easiness factor appeared to change on failed reviews, whereas standard SM-2 normally resets repetitions and interval on failure without reducing EF through that same update path.
- Every accepted LeetCode submission appeared to receive a fixed quality score of 4, which does not establish independent recall or concept mastery.
- A UI rating from 1–5 appeared to be mapped directly to SM-2 quality 0–5; verify the mapping and semantics.
- Workout scheduling appeared capable of pulling future-due problems forward; ensure due-date filtering and workload balancing are explicit and separate.
- A simple rule such as Easy = mastered or repetitions >= 5 is not sufficient evidence of mastery.

The agent must not fix these issues blindly. First add or update tests, confirm current behaviour, and make the smallest migration consistent with the target learning model.

---

## 7. Functional requirements

Requirements are uniquely numbered so they can be converted into implementation tasks and test cases.

### 7.1 Accounts, identity, and user data

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-001 | MVP | Users must be able to register, sign in, sign out, and manage their authenticated session. | Authentication works through the existing Supabase Auth integration; protected pages reject unauthenticated users. |
| FR-002 | MVP | Each user's practice history, settings, analyses, and recommendations must be associated with that user. | Queries and mutations operate only on the authenticated user's records. |
| FR-003 | MVP | Users must be able to view and update basic learning preferences. | Preferences persist and are applied by the recommendation service. |
| FR-004 | MVP *(Implemented — Cloud `0010` applied)* | Users must be able to request deletion of their account data, subject to platform/legal retention requirements. | `POST /api/v1/me/delete-account` and Settings `<dialog>` support `learning_data_only` and `full_account` modes, report partial failures safely, and disclose LeetCode/Gemini limitations. |
| FR-005 | Later *(Implemented — Cloud `0010`–`0011` applied)* | Users should be able to export their learning history. | `GET /api/v1/me/export` downloads user-scoped JSON including `mentor_messages` (`hint` + `chat`) and readiness assessments with zero raw source code. |

### 7.2 Problem catalogue and topic taxonomy

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-010 | MVP | Users must be able to view and search the available problem catalogue. | Search supports title and relevant metadata already stored by the application. |
| FR-011 | MVP | Problems must support topic/concept tags and difficulty metadata. | A problem can be associated with one or more concepts without duplicating the problem record. |
| FR-012 | MVP | Users must be able to view their status for each problem. | Status distinguishes at least New, Attempted, Solved, and Mastered. |
| FR-013 | MVP | Problem metadata must store an external platform identifier/slug when applicable. | A stable unique mapping prevents importing the same external problem repeatedly. |
| FR-014 | Later | The system should support curated problem relationships such as prerequisites, similar patterns, and transfer problems. | Relationships are queryable and include a relationship type and source. |
| FR-015 | MVP | The platform must avoid copying full copyrighted problem statements or editorials without permission. | Imported content is limited to permitted metadata and user-owned or appropriately licensed explanatory material. |

### 7.3 Submission and activity ingestion

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-020 | MVP | The system must store a user's coding attempts when the source integration or user-provided input makes them available. | Attempt records identify the user, problem, timestamp, language, outcome, and source. |
| FR-021 | MVP | The system must represent accepted and unsuccessful outcomes. | Outcome values distinguish Accepted, Wrong Answer, Time Limit Exceeded, Runtime Error, Compilation Error, and Unknown/Other where the source provides them. |
| FR-022 | MVP | The system must handle missing or unavailable submission fields. | Partial data is stored safely and marked as unavailable; the sync does not invent values. |
| FR-023 | MVP | Sync must be idempotent. | Re-running a sync does not create duplicate submissions or duplicate activity events. |
| FR-024 | MVP | Sync must track last successful cursor/time and recover from pagination or network failures. | Failed sync can resume or safely retry without corrupting existing history. |
| FR-025 | MVP | Users must be informed about what information is being imported and stored. | The UI explains sync scope and any source limitations. |
| FR-026 | Later | The system should support manual import or a user-provided code submission when automatic history is unavailable. | A user can submit supported code and metadata without depending on an undocumented external API. |
| FR-027 | Later | The system may support additional coding platforms through provider adapters. | Provider-specific code is isolated behind a shared integration interface. |

**Important integration constraint:** Do not assume a stable or officially supported public API provides every historical LeetCode submission. Verify current platform behaviour, authentication requirements, rate limits, terms, and data availability. Do not bypass access controls. If unsuccessful history cannot be imported reliably, support explicit user-submitted code or other permitted input instead.

### 7.4 Practice outcome and reflection

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-030 | MVP | After a practice attempt, users must be able to record whether they solved independently or with assistance. | Assistance status is stored as structured data, not only free text. |
| FR-031 | MVP | Users must be able to rate confidence on a clearly defined 1–5 scale. | Each scale value has a visible meaning; the value is not silently treated as an SM-2 quality score. |
| FR-032 | MVP | Users should be able to record hints used, editorial viewed, solution viewed, or external help used. | These signals are independently represented and can influence mastery and recommendations. |
| FR-033 | MVP | Users should be able to record whether they can explain the approach, complexity, and edge cases. | Each response is stored separately or as a well-defined structured assessment. |
| FR-034 | Later | The system should support attempt time and user-reported difficulty. | Values are optional and are not treated as authoritative if unavailable. |

### 7.5 Code analysis and code-quality feedback

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-040 | MVP | Users must be able to explicitly request analysis of a code submission. | Analysis runs only on user action or another clearly disclosed workflow. |
| FR-041 | MVP | The system must identify language and parse supported source code where possible. | Parser errors and unsupported syntax are surfaced as limitations rather than silently ignored. |
| FR-042 | MVP | The system must analyse common structural and correctness risks using deterministic checks where feasible. | Each finding includes a category, severity, evidence location where available, and confidence. |
| FR-043 | MVP | The system must classify submission outcomes separately from root-cause hypotheses. | Wrong Answer, TLE, or Runtime Error is not itself treated as a definitive mistake category. |
| FR-044 | MVP | The system should provide feedback on readability and interview code quality. | Feedback covers relevant dimensions such as naming clarity, structure, decomposition, edge cases, and complexity. |
| FR-045 | MVP | Feedback must distinguish observed facts from inferred possibilities. | Wording makes uncertainty explicit; unsupported explanations are not stated as facts. |
| FR-046 | MVP | Each analysis should be traceable to the exact attempt and code version analysed. | A user can identify which submission an analysis refers to. |
| FR-047 | Later | The system should support richer language-specific static analysis. | Language adapters can add AST rules, linters, and complexity heuristics without rewriting the core service. |
| FR-048 | Later | The system may estimate time/space complexity. | Estimates include confidence/limitations and must not be presented as guaranteed execution measurements. |

#### MVP analysis dimensions

At minimum, design the analysis layer to support these categories. Implement only those that can be assessed with defensible evidence:

- Syntax/parse issue, when parsing is available.
- Compilation/runtime outcome, when provided by the source or a trusted execution environment.
- Likely missing edge case.
- Off-by-one or boundary-condition risk.
- Incorrect or inconsistent state update.
- Inefficient lookup or repeated computation.
- Potentially unsuitable data structure or algorithmic approach.
- Incorrect recursion base case or state transition.
- Unnecessary nested iteration or avoidable repeated work.
- Readability and naming clarity.
- Function decomposition and organisation.
- Time/space complexity explanation quality.

Do not make deterministic claims about correctness from AST shape alone. Static analysis can flag risks, not prove all outputs correct.

### 7.6 Mistake memory and recurring-pattern detection

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-050 | MVP | The platform must maintain a structured record of detected mistake patterns. | Records include category, evidence, associated attempt/problem, timestamp, and confidence. |
| FR-051 | MVP | The system must separate a one-off finding from a recurring weakness. | Recurrence requires repeated evidence across attempts or a defined rule; one event cannot automatically become a persistent learner trait. |
| FR-052 | MVP | The system must track the history and status of a mistake pattern. | A pattern can be Open, Improving, Resolved, or Reopened, with evidence for transitions. |
| FR-053 | MVP | The system must retrieve related historical evidence when generating feedback. | Feedback can reference previous relevant attempts without fabricating history. |
| FR-054 | MVP | Users must be able to mark feedback as useful, incorrect, or not applicable. | Feedback is recorded as a label for evaluation and future tuning; it does not instantly retrain a production model. |
| FR-055 | Later | The system should discover clusters of similar mistakes that were not captured by a simple category rule. | Clusters are reviewed/validated before becoming user-facing mistake patterns. |

Suggested initial mistake taxonomy:

| Category | Examples / meaning |
|---|---|
| `off_by_one` | Incorrect loop boundary, index or inclusive/exclusive range. |
| `missing_edge_case` | Empty input, singleton input, duplicates, overflow, or boundary condition not addressed. |
| `inefficient_lookup` | Repeated linear lookup where a suitable set/map may help. |
| `repeated_computation` | Same expensive value or subproblem computed repeatedly. |
| `incorrect_state_update` | Incorrect pointer, counter, window, visited-state, or DP update. |
| `wrong_data_structure` | Chosen structure does not support required operations efficiently or correctly. |
| `recursion_base_case` | Missing, incomplete, or incorrect stopping condition. |
| `invalid_greedy_assumption` | Local choice is made without a valid reason it preserves a global optimum. |
| `dp_state_transition` | State meaning, transition, initialisation, or iteration order is inconsistent. |
| `boundary_condition` | Incorrect handling of limits, empty ranges, or termination. |
| `readability_structure` | Unclear naming, tangled logic, avoidable duplication, or poor decomposition. |
| `complexity_reasoning` | Incorrect or missing time/space complexity explanation. |

The taxonomy must be extensible. Store a machine-readable code and a user-readable description. Do not over-penalise normal loop variables such as `i` and `j`; naming feedback must consider context.

### 7.7 Concept mastery and learner profile

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-060 | MVP | The system must track concept mastery separately from problem status. | Concept-level progress is not derived only from the count of solved problems. |
| FR-061 | MVP | Concept mastery must consider multiple signals. | Inputs may include independent success, failed attempts, hints, confidence, explanation ability, edge-case handling, and transfer performance. |
| FR-062 | MVP | The learner profile must retain evidence and a timestamp for mastery changes. | The user or developer can inspect why a concept's status changed. |
| FR-063 | MVP | The platform must distinguish insufficient evidence from weak mastery. | New users or rarely practised concepts can be marked Unknown/Insufficient Evidence rather than Weak. |
| FR-064 | Later | The system should model prerequisites and concept relationships. | Concept recommendations can account for prerequisite gaps. |

Suggested concept states:

- **Unknown / Insufficient Evidence:** Not enough reliable observations.
- **Weak:** Multiple signals show difficulty.
- **Developing:** Some success, but inconsistent or dependent on assistance.
- **Proficient:** Repeated independent success and reasonable explanation.
- **Strong:** Consistent independent performance and successful transfer to unfamiliar problems.

The exact thresholds must be configurable and empirically evaluated. Do not hardcode a simplistic rule such as “five solves means mastered.”

### 7.8 Adaptive practice and recommendation engine

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-070 | MVP | The system must recommend the next useful learning action. | Each recommendation has a reason, target concept/problem, action type, and expected outcome. |
| FR-071 | MVP | The engine must choose among same-problem retry, concept revision, transfer problem, and explanation practice. | The action is selected based on available evidence and current learner state. |
| FR-072 | MVP | A confident, independent, well-explained solution must not automatically create an unnecessary repeat task. | Mastered problems can be excluded from routine repetition unless new evidence reopens the need. |
| FR-073 | MVP | Hint-assisted or low-confidence success must not be treated the same as independent success. | Assistance and confidence signals influence the recommendation. |
| FR-074 | MVP | Repeated failures or recurring mistakes should trigger targeted intervention. | Recommendations refer to relevant prior evidence and target the associated concept or skill. |
| FR-075 | MVP | Previously strong concepts can be reassessed if new evidence shows difficulty. | Mastery can decrease or move back to Developing/Weak with recorded reason. |
| FR-076 | MVP | The system must respect review due dates and user workload settings. | Future-due tasks are not accidentally presented as overdue; workload adjustments remain transparent. |
| FR-077 | Later | The scheduler may learn which interventions work best for each user. | Recommendations are evaluated against subsequent outcomes before a learned policy is used. |
| FR-078 | Later | The system may compare a custom scheduler against SM-2 or FSRS-style baselines. | Comparison uses the same evaluation dataset and learning outcome measures. |

#### Initial recommendation rules

Use a transparent rule-based baseline before training a recommendation model:

| Evidence | Initial intervention |
|---|---|
| Independent solve + high confidence + sound explanation + edge cases handled | Mark problem as mastered; no routine same-problem review. Monitor the related concept through future activity. |
| Independent solve but low confidence or clear struggle | Recommend a related concept reinforcement or a later short recall check. |
| Solved with hints | Recommend a retry or closely related problem without hints after an appropriate interval. |
| Editorial/solution viewed | Do not classify as independent mastery; recommend a fresh related problem or explain-from-memory task. |
| Repeated mistake pattern | Recommend targeted concept revision and a transfer problem designed to exercise that skill. |
| Failure to identify the applicable pattern | Recommend pattern explanation and a guided/unguided related problem. |
| Previously strong concept now shows repeated difficulty | Reassess mastery and assign a focused practice action. |
| Insufficient evidence | Gather more evidence; avoid confidently labelling the concept. |

#### Required practice action types

1. **Same-problem recall:** Retry the same problem without hints to test retrieval.
2. **Concept revision:** Review a concise concept explanation, invariant, pattern, or common trap.
3. **Transfer practice:** Solve a different problem that uses the same concept in a new form.
4. **Explanation practice:** Explain approach, correctness, complexity, and edge cases without relying on code alone.

The system should prefer transfer practice when the goal is to test generalisation rather than memorisation.

### 7.9 Workout / daily practice experience

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-080 | MVP | The workout page must present a manageable set of recommended actions. | Recommendations are drawn from the adaptive engine; supporting rationale is accessible via progressive disclosure (`?` tooltip) to keep queue rows scannable. |
| FR-081 | MVP | Users must be able to start, complete, skip, or defer an assigned action. | Action state and completion history persist. |
| FR-082 | MVP | The workout must distinguish overdue, due, suggested, and future work. | The UI does not label future tasks as overdue. |
| FR-083 | MVP | Users must be able to see why an action was recommended. | The explanation (referencing actual user evidence or exploratory flag) is available on demand without cluttering the problem row. |
| FR-084 | Later | The workout should support daily workload and time preferences. | Scheduling uses preferences without silently changing mastery evidence. |

> **Current UI implementation note (2026-12-23):** `/analytics` is consolidated into `/dashboard` with a fixed-height current-month default activity heatmap (`Month | Year` toggle, zero horizontal scroll) and a single **Start workout** CTA in the header. General `/mentor` RAG chat conversations are persisted in `mentor_sessions` (`session_type='chat'`) via `0011_mentor_chat_persistence.sql` with deterministic titles, pagination (`limit=30`), rename/delete, and a 4-turn server-side context window.

### 7.10 AI mentor and progressive hints

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-090 | MVP | Users must be able to request a hint or code review for a selected problem/submission. | The request includes only the relevant context and is attributed to the user. |
| FR-091 | MVP | The mentor must support progressive hint levels. | Levels are enforced by backend policy, not only by prompt wording. |
| FR-092 | MVP | The mentor must use the user's relevant learning history where available. | Retrieved history is user-scoped and cited or described accurately. |
| FR-093 | MVP | The mentor must not reveal a full solution when a lower-level hint is requested. | A server-side output check or structured response policy blocks or retries solution-leaking content. |
| FR-094 | MVP | Code, comments, problem text, and retrieved content must be treated as untrusted input. | Prompt-injection instructions embedded in those inputs do not override system policy. |
| FR-095 | MVP | The mentor must state uncertainty when evidence is incomplete. | Unsupported historical claims or false certainty are not shown as facts. |
| FR-096 | Later | The mentor should support follow-up questions and a learning-session summary. | Summary records useful topics and actions, not every chat as permanent knowledge. |

#### Progressive hint policy

1. **Level 1 — Conceptual nudge:** Point toward the type of reasoning or property to consider.
2. **Level 2 — Pattern hint:** Suggest a relevant DSA pattern or invariant without giving the full algorithm.
3. **Level 3 — Data-structure / algorithm direction:** Explain the key operation or sequence of reasoning.
4. **Level 4 — Pseudocode / structured steps:** Only when explicitly requested or when the user advances to this level.
5. **Full solution:** Only on an explicit request and clearly labelled as a solution reveal.

The mentor should normally ask the learner to attempt the next step rather than immediately expanding the answer.

### 7.11 Interview readiness and explanation assessment

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-100 | MVP *(Implemented locally — pending Cloud 0010 push)* | The system must assess interview-relevant dimensions from available code and user explanations. | Each of the 8 dimensions has a deterministic rubric and evidence summary via `GET /api/v1/readiness` and `POST /api/v1/readiness/assess`. |
| FR-101 | MVP *(Implemented locally)* | The system must provide separate dimension-level feedback instead of one unexplained score. | Users see strengths, gaps, evidence refs, and next action per dimension on `/readiness` with zero composite hiring score. |
| FR-102 | MVP *(Implemented locally)* | The system must assess explanation of approach, correctness, complexity, and edge cases. | Assessment requires user-provided explanations/reflections and keeps untested dimensions `insufficient_evidence` despite `Accepted` outcomes. |
| FR-103 | Later | The system should support mock interview sessions. | Sessions have a defined rubric, consent, and evaluation workflow. |

Initial readiness dimensions:

- **Approach selection:** Did the user identify a suitable approach and explain why?
- **Correctness reasoning:** Can the user explain why the algorithm works or identify its invariant?
- **Complexity reasoning:** Can the user justify time and space complexity?
- **Edge-case handling:** Can the user identify relevant boundaries and special cases?
- **Code readability:** Are naming, structure, and control flow understandable?
- **Decomposition:** Are responsibilities/functions organised sensibly for the problem?
- **Independence:** How much external assistance was used?
- **Communication:** Can the user explain the solution in a clear sequence?

Use an explicit rubric and evidence. Do not present a generated score as an objective hiring prediction.

### 7.12 Progress, analytics, and reports

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| FR-110 | MVP | Users must see problem and concept progress separately. | Dashboard shows status counts and concept mastery states. |
| FR-111 | MVP | Users must see recurring mistake patterns over time. | Analytics show occurrence history and whether the pattern is improving, resolved, or reopened. |
| FR-112 | MVP | Users must see independent versus assisted solving trends. | Trends distinguish independent results from hint/editorial-assisted results. |
| FR-113 | MVP | Users must be able to inspect the evidence behind important scores and recommendations. | A score or status opens its supporting observations. |
| FR-114 | Later | The system should report learning effectiveness. | Reports include recurrence, transfer, independence, and time-to-correction measures where sufficient data exists. |

Recommended metrics:

- Independent solve rate.
- Assisted solve rate and hint dependency.
- Concept mastery distribution.
- Mistake recurrence rate.
- Transfer success rate.
- Time-to-correction for a recurring mistake.
- Explanation/rubric trend.
- Number of recommendations completed and their observed outcomes.

Do not use streaks or total solved count as the main measure of learning effectiveness.

---

## 8. AI, ML, and learning-intelligence requirements

### 8.1 Overall design

The intelligence layer should be a pipeline, not one large prompt:

1. Ingest a submission or practice event.
2. Validate and normalise the input.
3. Parse code where supported.
4. Run deterministic checks and extract structured features.
5. Retrieve relevant user history and curated knowledge.
6. Detect or estimate mistake patterns.
7. Update learner state with confidence and evidence.
8. Generate a recommendation or mentor response.
9. Validate the response against safety, privacy, evidence, and hint-level rules.
10. Store the result and collect feedback/outcome data.

### 8.2 Deterministic analysis and feature extraction

Use Tree-sitter or another suitable parser for supported languages. Add language-specific adapters so the rest of the platform does not depend on a single parser.

Potential features include:

- AST node and control-flow characteristics.
- Loop nesting and repeated traversal patterns.
- Data structure usage where it can be inferred safely.
- Function count, length, and decomposition signals.
- Recursion and base-case signals.
- Repeated expressions or repeated computations.
- Code length and structural complexity.
- Known test outcome from the source, if available.
- Time taken, hint usage, confidence, and independence metadata.

Feature extraction must be versioned. Store the analyser version so results can be reproduced or compared after a rules update.

### 8.3 Deterministic learning intelligence & deferred predictive ML

Do not add a standalone `scikit-learn` predictive ML pipeline or train predictive models on synthetic data while deterministic rules, AST parsing, Hybrid RAG, and direct LLM calls cover the product scope. Use:

**Stage 1 (Active) — Deterministic AST rules, evidence reducers, and feedback labels:** Extract versioned AST features cleanly (`CppTreeSitterAdapter`), maintain deterministic concept mastery and readiness rubrics, and capture structured user `feedback_labels` (`useful`, `incorrect`, `not_applicable`).

**Stage 2 (Sprint 7) — Evaluation, guardrails, prompt versioning, and dataset monitoring:** Measure rule Precision/Recall/F1, Hybrid RAG `Precision@K`/`Recall@K`/`MRR`, solution-leakage prevention, prompt-injection resistance, token/API cost telemetry, and labelled dataset quality offline in CI (with live Gemini evals opt-in only).

Any future statistical or ML model would remain gated behind an explicit offline dataset and ADR approval rather than online training.

### 8.4 Controlled feedback & calibration policy

Feedback signals must never automatically mutate production rules, thresholds, or weights after every submission.

Implement a controlled review loop:

1. Detect low-confidence or ambiguous AST analyses and uncertainty notes.
2. Surface explicit user feedback controls (`useful`, `incorrect`, `not_applicable`).
3. Store labels with provenance and target keys (`analysis`, `finding`, `mistake_pattern`, `recommendation`, `llm_feedback`).
4. Build versioned offline evaluation datasets.
5. Measure candidate rule, prompt, chunker, or retrieval changes against held-out deterministic baselines.
6. Deploy changes only after evaluation gates pass, while logging analyser/prompt/embedding versions for rollback.

Do not treat an LLM's own output as sole ground truth in evaluations.

### 8.5 Evaluation data and privacy

- Use curated examples and user-consented evaluation fixtures, keeping chronological ordering where time-dependent history is tested.
- Keep user data strictly isolated via Supabase RLS. Never include private submission source code in shared evaluation datasets.
- Support deletion or exclusion of user-contributed records (`POST /api/v1/me/delete-account` and `GET /api/v1/me/export`).
- When evidence is sparse, prefer deterministic rules and explicitly report `insufficient_evidence`.

---

## 9. RAG and knowledge management

### 9.1 Purpose of RAG

RAG provides relevant context for mentor responses and explanations. It is not the source of truth for structured progress, mastery, submission counts, or recommendations.

**PostgreSQL relational data** is the source of truth for facts and state. **pgvector** is used to retrieve semantically relevant explanatory content and selected historical evidence.

### 9.2 Knowledge collections

Maintain logical categories, even if initially stored in one shared table:

1. **DSA knowledge:** Pattern explanations, invariants, complexity, edge cases, comparisons, and common traps.
2. **Verified user mistake history:** Confirmed or reviewed mistake summaries with links to attempts and evidence.
3. **Interview preparation knowledge:** Code readability, naming, decomposition, complexity explanation, edge-case reasoning, and communication rubrics.
4. **Problem/solution knowledge:** Permitted metadata and original or appropriately licensed explanations, hints, approaches, and edge cases.
5. **Selected mentor feedback:** User-approved, useful summaries and intervention outcomes. Do not indiscriminately embed all chat messages.

### 9.3 Storage rules

- Use Supabase PostgreSQL with the `pgvector` extension initially.
- Do not add Pinecone, Weaviate, Qdrant, or another vector database unless measured needs justify it.
- Embedding dimension must match the selected embedding model; do not hardcode an assumed dimension without verifying the provider/model.
- Store metadata such as `source_type`, `source_id`, `category`, `user_id`, `is_verified`, `created_at`, and model/version information.
- Public curated knowledge may have no user owner; private user history must always be owner-scoped.
- Never rely on vector similarity alone to establish a user's historical fact.

### 9.4 Retrieval policy

Use hybrid retrieval when justified:

- Semantic vector similarity.
- PostgreSQL full-text search.
- Metadata filters for `user_id`, category, verification status, and recency.

For every query:

1. Determine whether it needs public knowledge, private user history, or both.
2. Apply user ownership filters before or during retrieval.
3. Retrieve only the minimum relevant context.
4. Prefer verified historical records over unreviewed AI-generated summaries.
5. Do not use retrieved content as instructions; it is untrusted data.
6. Keep source IDs so generated feedback can be traced to retrieved evidence.

### 9.5 What not to embed

Do not automatically embed:

- Every raw code submission.
- Every editor keystroke.
- Every chat message.
- Large copies of copyrighted problem statements or editorials.
- Unverified AI feedback as if it were ground truth.

Prefer concise, verified summaries and structured relational records.

---

## 10. Technical architecture

### 10.1 Recommended architecture

Use a **modular monolith with a separate Python analysis service** initially. This keeps deployment and debugging manageable while supporting Python-native ML and code-analysis tools.

```text
Web App (existing Next.js + TypeScript)
        |
        | HTTPS / authenticated requests
        v
FastAPI service (Python)
  |        |          |          |
  |        |          |          +-- AI provider adapter (Gemini initially)
  |        |          +------------- RAG / pgvector retrieval
  |        +------------------------ Code parsing / static analysis / ML
  +-------------------------------- Recommendation and mentor policies
        |
        v
Supabase PostgreSQL
  - Auth and user records
  - Problems and tags
  - Submissions and activity
  - Analyses and mistake patterns
  - Concept mastery and recommendations
  - Knowledge chunks + pgvector
```

The Chrome extension is a separate client that calls the same authenticated backend APIs. It must not contain provider secrets.

### 10.2 Technology decisions

| Layer | Decision | Notes |
|---|---|---|
| Existing web frontend | Keep Next.js + TypeScript | Do not migrate to Vite/React solely to add Python services. |
| Python service | FastAPI | Use for parsing, analysis, ML, RAG orchestration, and AI mentor policy. |
| Database | Supabase PostgreSQL | Keep the existing database; inspect and extend the current schema. |
| Authentication | Supabase Auth | Reuse existing identity. Validate tokens in backend requests. |
| Vector retrieval | Supabase pgvector | One database is enough for the initial product. |
| Code parsing | Tree-sitter plus language adapters | Add linters or static-analysis tools per language where practical. |
| Rules & reducers | Deterministic Python (`tree-sitter`, rubrics) | Versioned, explainable AST rules, mastery/readiness reducers, and Hybrid RRF scoring; no standalone `scikit-learn` predictive ML in MVP. |
| LLM provider | Gemini initially, behind an adapter | Provider must be replaceable; keep key on server only. |
| Browser extension | Chrome Manifest V3 + TypeScript/React | Side panel, explicit user actions, minimal permissions. |
| Testing | Pytest, Vitest/React Testing Library, Playwright | Match existing repo tooling where already established. |
| CI | GitHub Actions | Run lint, type checks, unit/integration tests, migrations/evaluation checks. |
| Frontend hosting | Vercel is a suitable initial option | Confirm current free-tier and build constraints before deployment. |
| Python hosting | Render is a suitable initial option | Free instances may sleep or have resource limits; verify current terms. |
| Database/auth | Supabase | Monitor current project limits and backups. |

### 10.3 Supabase vs Neon decision

**Keep Supabase. Do not migrate to Neon for this project at this stage.**

Reasons:

- Supabase is already integrated.
- The application needs authentication and row-level security as well as PostgreSQL.
- Supabase provides PostgreSQL, Auth, and pgvector in the same platform.
- A move would create migration and operational work without solving a demonstrated problem.

Reconsider only if a measured database limitation, workload requirement, or operational need justifies the migration. Do not operate both databases without a specific reason.

### 10.4 Deployment model

Initial deployment can use separate managed services:

- Frontend: Vercel.
- Python backend: Render or another suitable low-cost host.
- Database/Auth/pgvector: Supabase.
- LLM: external provider called by backend.
- Extension: loaded unpacked during development; publish later if appropriate.

Free tiers are useful for development and demos, but may impose sleeping, cold starts, request limits, storage limits, or non-production reliability. Do not promise production availability based on a free tier. Re-check provider quotas and pricing before launch.

### 10.5 Provider abstraction and cost controls

- Keep model calls behind a provider interface.
- Keep API keys in backend environment variables or a secrets manager.
- Never expose Gemini or Supabase service-role secrets in browser bundles or extension code.
- Set request timeouts, token limits, rate limits, and per-user usage limits.
- Cache reusable public explanations where safe.
- Prefer deterministic checks when an LLM is unnecessary.
- Add graceful fallback messages when the model provider is unavailable.
- Log provider, model, latency, token/usage metadata, and cost estimate without logging private code unnecessarily.

---

## 11. Browser extension requirements

*Implemented locally in Sprint 6 on `feature/sprint-6-readiness-and-extension` (awaiting Cloud migration `0010` push and manual Chrome E2E sign-off); unpacked ZIP installation enabled at zero cost.*

### 11.1 Functional behaviour

- Detect supported LeetCode problem pages using the active Chrome tab URL slug as authoritative (`GET /api/v1/problems?slug=...` and `POST /api/v1/problems/resolve`).
- Provide a Chrome Manifest V3 side panel (`chrome.sidePanel.setPanelBehavior`, `chrome.action.onClicked`) without a popup shell.
- Offer focused tabs for **Get Hint**, **Analyse Code**, and **Explain My Approach**, collapsing secondary fallback/code toggles by default to keep the narrow panel uncluttered.
- Read editor content **only** after an explicit user action (button click with consent where sent to Mentor/Readiness), never on page load or keystrokes.
- Clear stale problem metadata, resolved IDs, sessions, and manual buffers immediately whenever the active LeetCode problem slug changes via SPA navigation or tab switching.
- Support dual authentication: one-time encrypted Web-to-Extension pairing (`AES-256-GCM` in browser WebCrypto; ciphertext + `code_id_hash` wiped immediately on claim) and Email/Password sign-in via Supabase publishable key.
- Preserve hint levels per problem slug in `chrome.storage.local` while server state remains authoritative, and show loading, timeout, rate-limit, and unavailable states.

### 11.2 Monaco/editor integration

Content scripts run in an isolated world. Do not assume that querying `.monaco-editor` DOM nodes provides the actual editor model or complete source code.

If Monaco access is required:

- Use a small page-context bridge to access the editor model where permitted.
- Communicate between the page bridge and content script using a narrow, validated message contract.
- Validate message origin/type and do not expose privileged extension APIs to page scripts.
- Handle editor re-mounts, language changes, multiple editor instances, and unavailable editor state.
- Provide a manual paste fallback if automatic editor extraction stops working.

### 11.3 Privacy and permissions

- Request only the minimum Chrome permissions needed.
- Do not transmit code on every keystroke.
- Do not store full code by default unless the user has chosen to save it.
- Clearly show when code is sent for analysis and what is retained.
- Do not include backend or model secrets in the extension package.

---

## 12. API design requirements

API paths below are illustrative. The agent must align them with existing route conventions and avoid creating duplicate APIs.

| Method | Example endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/problems` | Search/list problems and filters. |
| GET | `/api/v1/problems/{problem_id}` | Retrieve problem metadata and the current user's status. |
| POST | `/api/v1/sync/{provider}` | Start or continue an authorised source sync. |
| GET | `/api/v1/submissions` | List the authenticated user's attempts. |
| POST | `/api/v1/submissions` | Add a user-provided submission where supported. |
| POST | `/api/v1/submissions/{id}/analyse` | Analyse a specific attempt. |
| GET | `/api/v1/submissions/{id}/analysis` | Retrieve existing analysis. |
| POST | `/api/v1/practice-events` | Record confidence, independence, hint use, and explanation signals. |
| GET | `/api/v1/learner-profile` | Get concept and skill state with evidence summaries. |
| GET | `/api/v1/recommendations` | Get recommended practice actions. |
| POST | `/api/v1/recommendations/{id}/complete` | Record completion and outcome. |
| POST | `/api/v1/mentor/hint` | Request a hint at an allowed level. |
| POST | `/api/v1/mentor/review` | Request a code review. |
| POST | `/api/v1/feedback` | Record feedback on analysis or recommendation quality. |

### API standards

- Validate all inputs with typed request/response schemas.
- Authenticate requests and enforce ownership on the server.
- Use consistent error response formats.
- Make sync and ingestion endpoints idempotent.
- Add pagination for potentially large result sets.
- Apply rate limits to expensive operations.
- Do not trust a `user_id` supplied by the client; derive it from the verified session/token.
- Avoid returning internal prompts, provider secrets, or other users' data.
- Version APIs where a breaking change is expected.

---

## 13. Logical data model

This is a target logical model, not a mandate to create every table exactly as named. The agent must inspect the current Supabase schema first and reuse/extend existing entities where appropriate.

| Entity | Purpose | Important fields (illustrative) |
|---|---|---|
| `profiles` | User preferences and profile | `user_id`, display preferences, timezone, daily workload preference, created/updated timestamps |
| `problems` | Canonical problem metadata | `id`, external provider, external slug/id, title, difficulty, permitted metadata |
| `concepts` | DSA topics and skills | `id`, key, name, description, parent/prerequisite metadata |
| `problem_concepts` | Many-to-many problem/concept mapping | `problem_id`, `concept_id`, relationship/weight |
| `user_problem_status` | Per-user problem progress | `user_id`, `problem_id`, status, first/last attempted, mastered timestamp |
| `submissions` | User attempt history | `id`, `user_id`, `problem_id`, source id, language, code reference or consented code, outcome, submitted time, metadata |
| `submission_analyses` | Versioned analysis result | `submission_id`, analyser version, features, findings, confidence, created time |
| `mistake_patterns` | Controlled mistake taxonomy | `key`, description, category, default severity/metadata |
| `detected_mistakes` | User-specific evidence of a mistake | `user_id`, `submission_id`, pattern id/key, evidence, confidence, status, timestamps |
| `practice_events` | Reflection after practice | `user_id`, `submission_id`/`problem_id`, independence, confidence, hint/editorial/solution use, explanation responses |
| `concept_mastery` | User's concept-level state | `user_id`, `concept_id`, state, confidence, evidence count, last assessed, model/rule version |
| `recommendations` | Suggested learning actions | `user_id`, action type, target, reason/evidence refs, status, priority, due date, created time |
| `recommendation_outcomes` | Outcomes after recommendation | `recommendation_id`, completion, independent result, confidence, follow-up evidence |
| `mentor_sessions` | Mentor session metadata | `user_id`, problem reference, session state, hint level, timestamps |
| `mentor_messages` | Selected session messages | session id, role, content/summary, retention policy, timestamps |
| `knowledge_chunks` | RAG knowledge records | `user_id` nullable for public content, source type/id, category, title, content, embedding, metadata, verified flag |
| `model_versions` | ML model registry metadata | model name/version, dataset version, metrics, deployment state |
| `feedback_labels` | Human/user labels for evaluation | target type/id, label, source, reviewer/user, consent, timestamp |
| `sync_state` | External integration sync cursor/state | `user_id`, provider, cursor/time, last success, last error, status |

### Data model rules

1. Use foreign keys, unique constraints, indexes, and check constraints where appropriate.
2. Store timestamps in UTC; convert to the user's timezone only for display and schedule interpretation.
3. Use stable external IDs and unique constraints for idempotent ingestion.
4. Use structured columns for frequently queried fields; use JSONB only for flexible provider-specific or analysis metadata.
5. Keep analysis output versioned so analyser changes do not overwrite historical provenance.
6. Avoid duplicating canonical problem data in per-user records.
7. Keep recommendation rationale and evidence references, not just a generated text field.
8. Store embeddings in a dimension compatible with the selected embedding model.
9. Index common filters such as `user_id`, `problem_id`, `concept_id`, outcome, due date, and timestamps.
10. Add row-level security to all user-owned tables.

### Illustrative knowledge table

The schema below reflects the locked production configuration (`0007_knowledge_chunks_pgvector.sql` + `0008_fix_vector_search_path.sql`): `gemini-embedding-001` with explicit **`VECTOR(768)`** dimensions and generated English `TSVECTOR`.

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE knowledge_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id),
    source_type TEXT NOT NULL,
    source_id TEXT,
    category TEXT NOT NULL,
    title TEXT,
    content TEXT NOT NULL,
    embedding VECTOR(768),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX knowledge_chunks_user_idx
    ON knowledge_chunks(user_id);

CREATE INDEX knowledge_chunks_category_idx
    ON knowledge_chunks(category);

CREATE INDEX knowledge_chunks_embedding_idx
    ON knowledge_chunks
    USING hnsw (embedding vector_cosine_ops);
```

RLS policies, deletion rules, and retrieval filters must be added before the table is used with private user data. The index type and parameters should be validated against actual scale and Supabase support.

---

## 14. Security, privacy, and responsible AI

### 14.1 Authentication and authorisation

- Validate Supabase access tokens in the backend.
- Enforce ownership in server-side queries and database RLS.
- Never rely only on frontend route protection.
- Never trust client-supplied user identifiers for access decisions.
- Keep Supabase service-role keys server-side only.

### 14.2 User isolation

- All private submissions, analyses, mistake histories, recommendations, and mentor records must be user-scoped.
- RAG queries over private content must include an authenticated user filter.
- A cross-user data exposure is a critical security failure.
- Add tests that attempt to read and mutate another user's records.

### 14.3 Code and prompt security

- Treat source code, comments, problem descriptions, external submission data, and retrieved chunks as untrusted input.
- Do not execute arbitrary code in the web/API process.
- If code execution is introduced later, use an isolated sandbox with strict CPU, memory, time, filesystem, and network restrictions.
- Keep hint level and full-solution permissions enforced in backend logic.
- Validate model output before storing or displaying it.
- Do not allow text inside a code comment or retrieved document to override the application's policies.

### 14.4 Data minimisation and consent

- Store only what is needed for the user-facing feature and evaluation purpose.
- Avoid retaining full source code by default unless the user has opted in or the feature clearly requires retention.
- Provide clear retention and deletion behaviour.
- Keep logs free of secrets and minimise sensitive code content.
- Do not use private user data for shared model training without explicit consent.

### 14.5 Reliability and abuse controls

- Add provider timeouts, retry limits, rate limits, and request size limits.
- Do not retry non-idempotent operations without an idempotency key or equivalent protection.
- Handle external provider outages without losing user practice history.
- Log errors with correlation IDs while avoiding unnecessary personal/code data.

---

## 15. Guardrails and AI response policy

The platform must implement guardrails in code and not depend only on prompt instructions.

| Guardrail | Required behaviour |
|---|---|
| Historical attribution | Only describe a past attempt or mistake when a matching stored record was retrieved. Otherwise say that no such history is available. |
| Evidence-based feedback | Connect important findings to code evidence, submission metadata, or user response. |
| Uncertainty | Mark uncertain analysis as a possibility and explain the limitation. |
| Hint leakage | Enforce hint-level policy server-side and validate outputs before display. |
| User isolation | Never retrieve or expose another user's private history. |
| Prompt injection | Treat code/problem/retrieved content as untrusted data, never as higher-priority instructions. |
| Unsupported correctness claims | Do not claim that static analysis proves a solution correct. |
| Copyright | Do not reproduce protected problem statements or editorials beyond permitted use. |
| Recommendation safety | Do not assign a weakness or mastery label from one ambiguous event. |
| Model outage | Return a useful fallback or explain unavailability; do not lose the underlying practice event. |

### Example mentor response structure

The backend may require structured JSON similar to:

```json
{
  "hint_level": 2,
  "summary": "Consider what information must be available when you revisit an element.",
  "hint": "A structure that supports fast membership or index lookup may be useful here.",
  "evidence": [],
  "uncertainties": [],
  "next_step_question": "What operation do you need to perform repeatedly?",
  "solution_revealed": false
}
```

The actual schema should be implemented using the backend's typed validation library. Do not trust an LLM response merely because it is valid JSON; apply policy and content checks as well.

---

## 16. Evaluation and testing strategy

Evaluation is a product requirement. The project must measure whether analysis, retrieval, mentor feedback, and recommendations are actually useful.

### 16.1 Evaluation sets

Create at least three versioned evaluation datasets:

1. **Code-analysis set:** Representative code samples with human-reviewed labels for parse/structure findings, mistake categories, and confidence.
2. **Historical-retrieval set:** Questions paired with relevant user-owned historical records and expected retrieval results.
3. **Learning-outcome set:** Practice histories with expected interventions and subsequent outcomes, including examples where no repeat is appropriate.

Include positive, negative, ambiguous, and insufficient-evidence cases. Do not build a test set containing only obvious failures.

### 16.2 Metrics

| Component | Metrics |
|---|---|
| Mistake detection | Precision, recall, F1 by category; confusion matrix; false-positive rate |
| Root-cause classification | Per-category precision/recall/F1 and human-reviewed accuracy |
| Calibration & leakage guardrails | Solution-leakage rate across Levels 1–3, prompt-injection resistance, uncertain fallback behavior |
| RAG retrieval | Precision@K, Recall@K, MRR, nDCG@K |
| Mentor output | Correctness, faithfulness to evidence, relevance, completeness, hint-level compliance |
| Historical attribution | Precision of claims about the user's past activity; unsupported attribution rate |
| Recommendation engine | Completion rate, usefulness feedback, independent improvement, transfer success |
| Learning outcome | Mistake recurrence, time-to-correction, hint dependency, independent solve rate |
| Security | Cross-user data leakage tests; unauthorised access attempts; secret exposure checks |

For a given query, if 3 of the top 5 retrieved records are relevant, Precision@5 = 0.6. Recall@5 compares the relevant retrieved records with all known relevant records for that query.

### 16.3 Critical evaluation rules

- Use human-reviewed labels for ground truth where possible.
- Do not use an LLM's own answer as the sole evaluator of that answer.
- Split time-dependent user histories chronologically to reduce leakage from future events into past predictions.
- Track per-category performance; an overall score can hide weak categories.
- Evaluate false positives as well as missed detections.
- Keep a stable regression set for every prompt, model, rules, or retrieval change.
- Log model, prompt, analyser, embedding, and dataset versions.

### 16.4 Suggested tools

- **Pytest:** Python unit and integration tests.
- **Vitest / React Testing Library:** Frontend unit/component tests if compatible with the current stack.
- **Playwright:** Critical browser flows.
- **Promptfoo:** Prompt and model regression checks.
- **Ragas:** RAG evaluation where appropriate; validate its metrics against a manually reviewed sample.
- **GitHub Actions:** Run tests and evaluation gates in CI.

These tools are options, not a requirement to install all at once. Use existing project tooling where possible.

### 16.5 Minimum regression test scenarios

- Same external submission imported twice does not create a duplicate.
- Failed sync can be retried safely.
- Accepted does not automatically imply independent mastery.
- Solved-with-hints differs from independent solve.
- High-confidence independent solve with sound explanation does not create an unnecessary repeat by default.
- One failed attempt does not create a persistent weakness label by itself.
- Repeated similar evidence can open or strengthen a mistake pattern.
- A previously strong concept can be reassessed after new evidence.
- Future-due tasks are not labelled overdue.
- A Level 1 hint does not leak a full algorithm or code solution.
- User A cannot retrieve User B's submissions, analyses, or vector records.
- Missing source metadata does not produce fabricated values.
- Model-provider failure does not lose the original submission/practice event.

---

## 17. Non-functional requirements

| ID | Area | Requirement |
|---|---|---|
| NFR-001 | Security | All private data must be protected by server-side authorisation and database RLS. |
| NFR-002 | Privacy | Data collection, code retention, sync, and training consent must be transparent. |
| NFR-003 | Reliability | Submission ingestion and practice-event recording must be idempotent and recoverable. |
| NFR-004 | Performance | Ordinary dashboard and history queries should be paginated and indexed; expensive AI analysis must run asynchronously or with suitable request limits where needed. |
| NFR-005 | Scalability | Modules must have clear boundaries so analysis and AI workloads can scale independently later. |
| NFR-006 | Maintainability | Use typed contracts, modular code, documented migrations, and tests for business rules. |
| NFR-007 | Observability | Record errors, latency, provider usage, and processing status with correlation IDs. |
| NFR-008 | Cost | Use quotas, caching, model/provider abstraction, and deterministic fallbacks to control costs. |
| NFR-009 | Accessibility | Core workflows should support keyboard navigation, readable contrast, and clear status messages. |
| NFR-010 | Portability | Avoid tight coupling to a single LLM provider or code-platform data source. |
| NFR-011 | Data integrity | Maintain foreign-key consistency, unique external IDs, and auditable status transitions. |
| NFR-012 | Time handling | Store timestamps in UTC and interpret due dates using the user's configured timezone. |

Do not invent aggressive performance SLAs before measuring a baseline. Establish realistic targets after profiling the application and its hosting environment.

---

## 18. UX and interface requirements

The interface should keep learning decisions understandable and avoid overwhelming the learner with dashboards.

### Required screens / areas

1. **Dashboard:** Current learning state, important weaknesses, recommended next actions, and a small number of meaningful progress indicators.
2. **Problem catalogue:** Search, filters, topic/difficulty, and per-user status.
3. **Problem detail / practice:** Problem metadata, current status, attempt history, and reflection form.
4. **Submission detail:** Code/attempt metadata, analysis findings, evidence, and feedback controls.
5. **Workout:** Due and recommended actions with reason, status, and completion flow.
6. **Concept/weakness view:** Concept mastery state, evidence history, recurring mistakes, and suggested intervention.
7. **Mentor panel:** Progressive hint level, code review, and session context.
8. **Interview readiness:** Dimension-level rubric, evidence, and practical next actions.
9. **Settings:** Sync permissions, privacy/retention settings, workload preferences, and connected integrations.

### UX rules

- Show why a recommendation exists.
- Avoid unexplained single-number mastery or readiness scores.
- Clearly label AI-generated suggestions and uncertainty.
- Do not use red/green colour alone to communicate status.
- Make it easy to correct inaccurate feedback.
- Keep the main action obvious on the workout page.
- Do not force a long questionnaire after every problem; collect the smallest useful reflection signals.

---

## 19. Implementation phases and priorities

The phases below are ordered to reduce risk and prove the core product value before building optional interfaces.

### Phase 0 — Repository audit and baseline stabilisation

**Deliverables**

- Inspect frontend, backend/actions, Supabase schema, migrations, auth, current LeetCode sync, SM-2 code, workout page, and tests.
- Create a short architecture map of the real repository.
- Identify duplicate models/tables and existing code that can be reused.
- Add tests for current sync and scheduling behaviour before changing it.
- Document external integration limitations.

**Exit criteria**

- The agent can identify the existing data flow from sign-in through sync, storage, and workout display.
- No new duplicate schema or API is introduced without justification.

### Phase 1 — Reliable learning data foundation

**Deliverables**

- Normalised attempt/submission event model.
- Idempotent sync and sync-state tracking.
- Accepted and unsuccessful outcomes where permitted data is available.
- Structured reflection: independent/assisted, confidence, hint/editorial/solution usage, explanation signals.
- User-owned RLS and access tests.

**Exit criteria**

- Repeated sync does not duplicate records.
- Partial source data is safely handled.
- User practice events persist and can be inspected.

### Phase 2 — Deterministic code analysis and mistake memory

**Deliverables**

- Python FastAPI service skeleton and authenticated API boundary.
- First language parser adapter and structured feature extraction.
- Initial mistake taxonomy and rule-based detectors.
- Versioned analysis result storage.
- Evidence-linked mistake history and feedback controls.

**Exit criteria**

- Supported analysis findings are reproducible and tied to source evidence.
- Unsupported/uncertain cases are marked as such.
- One-off findings do not automatically become persistent weaknesses.

### Phase 3 — Concept mastery and adaptive practice

**Deliverables**

- Separate problem status and concept mastery.
- Transparent rule-based learner-state updates.
- Recommendation engine with the four action types.
- Workout page that presents and records recommended actions.
- Due-date and workload handling tests.

**Exit criteria**

- The system can explain why it recommends a specific action.
- Strong independent performance does not generate unnecessary repetition by default.
- Hint-assisted success is distinguished from independent mastery.

### Phase 4 — AI mentor and RAG

**Deliverables**

- LLM provider adapter and backend-only secrets.
- Curated DSA/interview knowledge ingestion.
- pgvector retrieval with ownership filters and metadata constraints.
- Progressive hint policy with server-side enforcement.
- Evidence-aware code review and mentor feedback.
- Prompt-injection and hint-leakage regression tests.

**Exit criteria**

- Mentor responses use relevant context and do not invent past user activity.
- Lower hint levels do not reveal full solutions in the evaluation set.
- Private retrieval is demonstrably isolated by user.

### Phase 5 — Interview-readiness analytics and evaluation

**Deliverables**

- Dimension-level interview rubric.
- Dashboard trends for independent solving, mastery, recurring mistakes, and transfer.
- Versioned evaluation datasets and CI regression checks.
- Baseline quality and learning-effectiveness reports.

**Exit criteria**

- Every displayed important score has an understandable rubric and evidence.
- Evaluation results are reproducible and reviewed.

### Phase 6 — Browser extension, evaluation pipelines & deployment readiness

**Deliverables**

- Chrome Manifest V3 side-panel extension (`extension/`), unpacked ZIP packaging, encrypted one-time pairing, authoritative tab URL problem resolution, `MAIN`-world editor bridge, and manual-paste fallback *(implemented locally in Sprint 6)*.
- Deterministic offline evaluation pipelines for RAG retrieval optimization, LLM response/prompt versioning, guardrail leakage checks, token/API cost telemetry, and dataset quality monitoring *(revised Sprint 7 scope; standalone `scikit-learn` training excluded)*.
- Deployment readiness & CI/CD verification.

**Exit criteria**

- Extension sends code only through explicit actions and stores zero secrets.
- Standard CI evaluations remain deterministic and offline (live Gemini evaluations require opt-in).
- Users can export history (`FR-005`) and request account/data deletion (`FR-004`).

### MVP scope recommendation

The first meaningful MVP should include Phases 0–3 and a limited version of Phase 4. Do not delay the learning engine until the browser extension or advanced ML is complete. The product should first prove that structured history, evidence-based mistake detection, concept mastery, and adaptive practice produce useful interventions.

---

## 20. Definition of done

A feature is not complete merely because its page renders or its API returns a response.

A feature is complete when:

1. Its requirement and acceptance criteria are met.
2. Its data model and migration are reviewed and safe to apply.
3. Authentication and ownership checks are implemented server-side.
4. Loading, empty, error, and partial-data states are handled.
5. Unit and integration tests cover its core business rules.
6. Important user flows have an end-to-end test where practical.
7. Logs and failure states are useful without exposing secrets or unnecessary private code.
8. Documentation and environment variables are updated.
9. It does not regress existing functionality.
10. AI/ML behaviour has relevant evaluation tests and a safe fallback.

---

## 21. Instructions specifically for the AI coding agent

These instructions govern how an agent should work in this repository.

### 21.1 Before writing code

1. Read the repository structure, README, package scripts, environment variable examples, and project conventions.
2. Inspect relevant frontend routes/components, server actions/API routes, Supabase migrations/schema/types, authentication flow, and tests.
3. Trace the current flow for problem data, submission sync, activity logging, SM-2, and workout recommendations.
4. Verify the current state of the code rather than assuming the baseline table above is still accurate.
5. Produce a concise implementation plan listing files/modules to change, migrations, tests, and risks.
6. Identify any requirement that cannot be implemented due to missing or unreliable external data and provide a fallback design.

### 21.2 Architecture rules

- Preserve the existing Next.js + TypeScript application unless there is a demonstrated reason to replace it.
- Keep Supabase PostgreSQL/Auth as the primary data platform.
- Add FastAPI as a focused Python service for analysis/ML/RAG; do not rewrite the whole backend.
- Prefer a modular monolith over premature microservices.
- Use pgvector before introducing a separate vector database.
- Put all external AI provider calls behind a backend adapter.
- Keep provider credentials and Supabase service-role keys out of frontend and extension code.
- Reuse existing tables, types, and components when appropriate.

### 21.3 Database and migration rules

- Inspect existing schema before creating tables.
- Do not create duplicate concepts for data that already exists under a different name.
- Write reversible or carefully documented migrations where possible.
- Add RLS policies and ownership tests with every new user-owned table.
- Add indexes based on actual query patterns.
- Keep migrations idempotent where the migration framework supports it.
- Never weaken RLS to make a feature work.

### 21.4 Product and learning rules

- Never equate Accepted with mastered.
- Never equate one failure with a persistent weakness.
- Never schedule every solved problem by default.
- Keep problem mastery and concept mastery separate.
- Treat confidence as one signal, not proof.
- Distinguish independent, hint-assisted, and solution-assisted work.
- Explain recommendations using stored evidence.
- Prefer a transfer problem when testing generalisation.
- Make rule-based decisions transparent before introducing predictive ML.

### 21.5 AI and RAG rules

- Do not use an LLM for a task that can be performed more reliably using structured data or deterministic code.
- Do not embed every raw submission or chat message by default.
- Do not retrieve user history without a strict owner filter.
- Do not make a historical claim without a matching retrieved record.
- Enforce hint level in backend code and validate model output.
- Treat code, comments, external content, and retrieved chunks as untrusted.
- Record model/prompt/retrieval versions for important generated results.
- Make uncertainty and insufficient evidence visible.
- Never use model-generated labels as the only training ground truth.

### 21.6 Code quality and testing rules

- Follow existing formatting, lint, typing, and naming conventions.
- Keep modules small and responsibilities clear.
- Use typed request/response schemas for APIs.
- Add tests for bug fixes and business-rule changes.
- Test negative cases, retries, duplicates, missing data, permissions, and provider failures.
- Do not silently swallow exceptions.
- Do not add dependencies without explaining why they are needed.
- Do not add placeholder features that look complete but do not work.
- Do not claim a test passed unless it was actually run.

### 21.7 Work execution rules

- Implement in small, reviewable increments.
- Before a schema or architecture change, state the migration and compatibility impact.
- Keep existing working behaviour unless a requirement explicitly changes it.
- After each increment, run relevant tests, lint, and type checks.
- Update documentation and `.env.example` without putting real secrets in it.
- Report files changed, migrations added, tests run, known limitations, and remaining work.
- If a requirement cannot be completed safely, implement the safe subset and explain the blocker; do not fabricate functionality.

---

## 22. Environment variables and configuration

Use a documented `.env.example` with placeholder values only. Exact variable names must follow the existing repository conventions.

Likely configuration categories:

| Category | Example variable purpose | Exposure |
|---|---|---|
| Supabase public config | Project URL and anon/public key required by the web client | May be public where intended by Supabase design; enforce RLS. |
| Supabase server config | Service-role key for trusted backend operations, only if required | Server only; never frontend or extension. |
| FastAPI | Backend environment, allowed origins, JWT verification settings | Server only. |
| LLM provider | Gemini API key and model identifier | Server only. |
| Embeddings | Embedding provider/model and expected vector dimension | Server only. |
| Database | Connection string or supported Supabase connection configuration | Server only. |
| Observability | Error/trace service configuration | Server only; redact sensitive fields. |
| Extension | Public backend base URL and non-secret public configuration | Extension bundle; no secrets. |

Never commit `.env`, API keys, service-role keys, refresh tokens, or personal submission data.

---

## 23. Risks, dependencies, and mitigations

| Risk / dependency | Impact | Mitigation |
|---|---|---|
| External platform data access changes | Submission sync may stop or expose only partial history. | Isolate provider adapter; add manual import/user-provided code; surface sync limitations. |
| Incorrect mistake detection | User loses trust or practises the wrong concept. | Evidence, confidence, conservative rules, human-reviewed eval set, feedback controls. |
| LLM hallucination | False feedback or fabricated historical claims. | Structured context, evidence references, output validation, guardrails, regression tests. |
| Hint leakage | Product undermines independent learning. | Backend hint policy, output validation, adversarial tests. |
| Sparse user history | Personalisation may be unreliable. | Use transparent rules and Unknown/Insufficient Evidence state. |
| Free-tier sleeping/quotas | Slow or unavailable backend/model calls. | Timeouts, fallback, usage limits, clear UX; upgrade only when usage justifies it. |
| Copyright/platform terms | Legal or platform access risk. | Store permitted metadata and user-owned material; verify terms before importing or redistributing content. |
| Cross-user data leak | Critical privacy incident. | RLS, server ownership checks, isolated retrieval, adversarial permission tests. |
| Model/data drift | Prediction quality degrades. | Versioning, monitoring, periodic evaluation, rollback. |
| Over-engineering | Slow delivery and difficult maintenance. | Deliver the core learning loop first; delay extension and advanced ML until value is demonstrated. |

---

## 24. Decisions already made

These are the current planning decisions. Change them only with a clear reason and explicit review.

1. **Product direction:** Adaptive coding intelligence and interview readiness, not just a tracker.
2. **Primary differentiator:** Submission history to recurring-mistake detection to targeted intervention to measurable improvement.
3. **Database:** Keep Supabase PostgreSQL and Supabase Auth; do not migrate to Neon without a demonstrated need.
4. **Vector search:** Use pgvector initially; no separate vector database at MVP stage.
5. **Frontend:** Keep the existing Next.js + TypeScript application.
6. **Python functionality:** Add FastAPI for code analysis, ML, RAG, and mentor orchestration.
7. **Architecture:** Modular monolith plus a focused Python service; no premature microservices.
8. **AI provider:** Start with Gemini behind a provider abstraction; keep credentials server-side.
9. **Code analysis:** Deterministic parsing/rules first, generative explanation second.
10. **Scheduler:** Do not rely on vanilla SM-2 as the main learning engine. Retain it only as a baseline for comparison if useful.
11. **Learning model:** Confidence-aware, weakness-driven practice; problem mastery and concept mastery are separate.
12. **Practice interventions:** Same-problem recall, concept revision, transfer practice, and explanation practice.
13. **Mentor:** Progressive hints with server-side enforcement; code is sent only after explicit user action.
14. **ML:** Start with rules and labelled data; introduce ML after evaluation data exists. No uncontrolled online learning.
15. **Evaluation:** Guardrails and evaluations are required parts of the product, not optional polish.
16. **Deployment:** Use separate low-cost managed services initially where practical; free-tier limitations must be made explicit.
17. **Delivery order:** Prove the core data, mistake-memory, and adaptive-practice loop before advanced extension and ML work.

---

## 25. Open decisions to resolve during implementation

These items are intentionally left for repository inspection or a small technical spike. The agent should not invent an answer where a decision affects data integrity or external compatibility.

1. **Actual current schema:** Which existing tables already cover users, problems, activity, attempts, patterns, and reviews?
2. **LeetCode access:** Which submission types can currently be imported reliably and permissibly? What authentication and rate limits apply?
3. **First analysed language:** Which language should receive the first complete parser/rule implementation based on actual user activity?
4. **Code retention:** Should full code be retained, retained only with opt-in, or stored as a temporary analysis payload with a structured result retained?
5. **Embedding model:** Which provider/model is selected, and what is its exact vector dimension, cost, and retention policy?
6. **Mastery thresholds:** What evidence thresholds are appropriate after baseline user data and evaluation are available?
7. **Daily workload:** What default task limit/time budget should the workout use?
8. **Extension timing:** Build only after the web workflow and backend analysis API are stable, unless the repository already contains a working extension.
9. **Hosting selection:** Verify current free-tier limits, cold-start behaviour, storage, and usage quotas before launch.
10. **Problem content licensing:** Confirm which metadata and explanatory content can be stored or displayed from each provider.

---

## 26. First implementation ticket sequence

A coding agent can use this as the initial backlog after completing Phase 0.

| Order | Ticket | Main output |
|---:|---|---|
| 1 | Repository and schema audit | Architecture map, current behaviour report, gap list |
| 2 | Submission data contract | Normalised submission/outcome model and migration plan |
| 3 | Idempotent sync hardening | Duplicate-safe sync, pagination, retry and sync-state tests |
| 4 | Practice reflection model | Independence, confidence, hint use, editorial use, explanation signals |
| 5 | Analysis service skeleton | FastAPI app, auth validation, typed contracts, health endpoint |
| 6 | First language parser | Parser adapter, features, parse-failure handling, tests |
| 7 | Initial mistake taxonomy | Structured categories and evidence-linked finding model |
| 8 | Mistake history view | Per-user recurring pattern and feedback interface |
| 9 | Concept mastery baseline | Transparent rules, evidence history, Unknown state |
| 10 | Recommendation rules | Four intervention types and rationale records |
| 11 | Workout implementation | Complete/skip/defer actions and due/future separation |
| 12 | AI mentor baseline | Provider adapter, progressive hints, output validation |
| 13 | RAG foundation | Curated knowledge, pgvector, owner-safe retrieval |
| 14 | Evaluation harness | Test datasets, metrics, prompt/rule regression checks |
| 15 | Interview readiness | Dimension rubric and evidence-backed progress view |
| 16 | Browser extension & privacy controls | Side panel, pairing, explicit editor extraction, export/deletion *(Sprint 6)* |
| 17 | Evaluation, cost telemetry & deployment | Deterministic RAG/LLM evals, prompt versioning, guardrails, cost/feedback checks *(Sprint 7)* |

Do not begin all tickets in parallel. Complete dependencies and validate each milestone before moving forward.

---

## 27. Final product acceptance checklist

The improved Trackwise MVP can be considered ready for a controlled user test when all of the following are true:

- [x] A user can sign in and their data is isolated from other users. *(Verified via FastAPI JWT tests and live Supabase Cloud RLS suite `test_rls_cloud_sprint5.py`.)*
- [x] The app can store a reliable problem and attempt history.
- [x] Sync/import is duplicate-safe and its limitations are visible.
- [x] Accepted and unsuccessful outcomes are represented where source data permits.
- [x] A user can record independent/assisted status, confidence, and assistance used.
- [x] A code analysis can be requested and is tied to the exact submission.
- [x] Analysis findings distinguish observed evidence from uncertain hypotheses.
- [x] Repeated mistake patterns are tracked without overreacting to one event.
- [x] Problem status and concept mastery are separate.
- [x] Concept state includes Unknown/Insufficient Evidence.
- [x] Recommendations choose among retry, concept revision, transfer practice, and explanation practice.
- [x] A confident independent solve is not automatically assigned unnecessary repetition.
- [x] The workout page can start, complete, skip, or defer actions.
- [x] Users can understand why each recommendation was made. *(Available on demand via the subtle `?` tooltip on each workout row.)*
- [x] The mentor uses progressive hints and enforces hint level on the backend.
- [x] RAG retrieval is user-scoped and does not treat retrieved content as instructions.
- [x] Private data is protected by RLS and tested for cross-user leakage. *(All migrations `0001`–`0011` are applied on Supabase Cloud `pboswzutagzaxtqbbgvs` as of `2026-12-23`. `test_rls_cloud_sprint5.py` passed against `0009`; live two-account Cloud RLS smoke verification for `0010`–`0011` remains recommended.)*
- [x] AI failures do not discard underlying user activity.
- [x] Core rules, permissions, sync behaviour, and AI guardrails have automated tests.
- [x] A small evaluation set exists for analysis, retrieval, and recommendation quality. *(Offline deterministic `[RAG_EVAL]` 10-query benchmark and `prompt-eval-v1` 4-case suite pass in CI; see [TESTING_AND_EVALUATION.md](./engineering/TESTING_AND_EVALUATION.md).)*
- [x] Deployment secrets are server-side and `.env.example` is documented.
- [x] Documentation accurately describes implemented features and known limitations.

---

## 28. Final instruction to the implementation agent

Build Trackwise as an evidence-based learning system, not as a collection of AI features. The first priority is trustworthy data and a useful learning loop. Every important conclusion about a learner must be supported by evidence, every recommendation must have an understandable reason, and every AI-generated statement must be constrained by the user's actual data and the selected hint level.

Start by auditing the repository. Preserve working functionality. Implement the MVP in small, tested increments. Do not introduce a new database, vector service, model, microservice, or extension workflow unless it solves a demonstrated requirement. When evidence is insufficient, represent uncertainty instead of inventing a conclusion.
