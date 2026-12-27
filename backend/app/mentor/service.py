"""Mentor orchestration service combining Hybrid RAG, progressive hint policy,
bounded personalized learner context, guardrails, and deterministic fallback.
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import time
import uuid
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from datetime import time as dt_time
from typing import Any
from uuid import UUID

from fastapi import BackgroundTasks, HTTPException, status

from app.analysis.adapter import normalize_language
from app.analysis.cpp_adapter import CppTreeSitterAdapter
from app.analysis.persistence import persist_transient_analysis_and_mistakes
from app.analysis.pipeline import utc_now
from app.analysis.types import AnalysisArtifact
from app.auth import AuthenticatedUser
from app.config import Settings
from app.mentor.policy import (
    LEVEL_SPECS,
    MAX_CHUNK_CONTEXT_CHARS,
    MAX_HINT_LEVEL,
    MAX_NOTE_CHARS,
    MAX_QUESTION_CHARS,
    MENTOR_PROMPT_VERSION,
    RAG_QA_PROMPT_VERSION,
    MentorAskDraft,
    MentorModelDraft,
    detect_solution_leakage,
    format_concise_hint,
    merge_and_bound_evidence,
    resolve_target_hint_level,
    sanitize_untrusted_text,
    validate_cited_chunk_ids,
    wrap_untrusted_block,
)
from app.mentor.provider import (
    MentorProvider,
    build_optional_mentor_provider,
)
from app.prompts import (
    format_deterministic_findings_json,
    format_few_shot_block,
    format_mistake_context_line,
    select_few_shot_examples,
)
from app.rag.embeddings import EmbeddingProvider
from app.rag.retriever import HybridRetrievalResult, HybridRetriever
from app.rate_limit import (
    AsyncUserLockPool,
    RateLimitExceededError,
    SlidingWindowRateLimiter,
)
from app.schemas import (
    DetectedMistakeResponse,
    HybridRetrievedChunk,
    MasteryState,
    MentorAskHistoryTurn,
    MentorAskResponse,
    MentorEvidenceItem,
    MentorEvidenceSourceType,
    MentorGuardrailFlags,
    MentorMessageResponse,
    MentorMessageRole,
    MentorSessionResponse,
    MentorSessionStatus,
    MentorSessionType,
    MentorTurnResponse,
    ProblemDetail,
    SubmissionOutcome,
    SubmissionResponse,
)
from app.storage import TrackwiseStore

logger = logging.getLogger("trackwise.mentor.service")

_AUTO_DEPENDENCY: Any = object()


@dataclass(frozen=True)
class _BoundedLearnerContext:
    problem: ProblemDetail
    concept_keys: list[str]
    concept_names: list[str]
    recent_submissions: list[SubmissionResponse] = field(default_factory=list)
    active_mistakes: list[DetectedMistakeResponse] = field(default_factory=list)
    mastery_notes: list[str] = field(default_factory=list)
    context_evidence: list[MentorEvidenceItem] = field(default_factory=list)
    prior_turn_notes: list[str] = field(default_factory=list)
    transient_ast_summary: str | None = None
    transient_ast_lines: int | None = None


def _reconstruct_replay_response(
    *,
    session_id: UUID,
    problem_id: UUID,
    submission_id: UUID | None,
    message: MentorMessageResponse,
) -> MentorTurnResponse:
    payload = message.response_payload
    raw_evidence = payload.get("evidence") or []
    evidence = [MentorEvidenceItem(**item) for item in raw_evidence if isinstance(item, dict)]
    raw_flags = payload.get("guardrail_flags")
    flags = (
        MentorGuardrailFlags(**raw_flags) if isinstance(raw_flags, dict) else MentorGuardrailFlags()
    )
    return MentorTurnResponse(
        session_id=session_id,
        message_id=message.id,
        problem_id=problem_id,
        submission_id=submission_id,
        hint_level=message.hint_level,
        max_hint_level=MAX_HINT_LEVEL,
        summary=str(payload.get("summary") or "Replayed mentor response."),
        hint=str(payload.get("hint") or ""),
        evidence=evidence,
        uncertainties=[str(u) for u in (payload.get("uncertainties") or [])],
        next_step_question=str(
            payload.get("next_step_question") or "What small test case would you trace next?"
        ),
        solution_revealed=bool(payload.get("solution_revealed", False)),
        guardrail_flags=flags,
        model_version=message.model_version or "unknown",
        prompt_version=message.prompt_version or MENTOR_PROMPT_VERSION,
        latency_ms=int(message.latency_ms or 0),
        idempotent_replay=True,
    )


def _format_bounded_prompt(
    *,
    ctx: _BoundedLearnerContext,
    retrieval: HybridRetrievalResult,
    target_level: int,
    question: str | None,
    transient_code: str | None,
    transient_language: str | None,
) -> str:
    nonce = secrets.token_hex(4)
    level_spec = LEVEL_SPECS[target_level]

    submissions_lines = [
        f"- {s.submitted_at.date().isoformat()}: {s.language} -> {s.outcome.value}"
        for s in ctx.recent_submissions[:3]
    ]
    mistakes_lines = [format_mistake_context_line(m) for m in ctx.active_mistakes[:5]]

    lines: list[str] = [
        f"TARGET_HINT_LEVEL={target_level} ({level_spec.name})",
        (
            f"Problem: {ctx.problem.title} "
            f"(Difficulty: {ctx.problem.difficulty.value}, Status: {ctx.problem.user_status.value})"
        ),
        f"Concepts: {', '.join(ctx.concept_keys) if ctx.concept_keys else 'unmapped'}",
        "Concept Mastery (observed evidence only): "
        + ("; ".join(ctx.mastery_notes) if ctx.mastery_notes else "insufficient_evidence"),
        "Recent Submissions:\n" + ("\n".join(submissions_lines) if submissions_lines else "- none"),
        "Historical Mistake Observations (do NOT treat SINGLE_SIGHTING_NOT_RECURRING as "
        "recurring):\n" + ("\n".join(mistakes_lines) if mistakes_lines else "- none"),
    ]

    if transient_language:
        lines.append(f"Language: {transient_language}")

    if ctx.transient_ast_summary:
        lines.append(
            f"Current Deterministic AST Evidence ({transient_language or 'code'}): "
            f"{ctx.transient_ast_summary}"
        )

    few_shot_examples = select_few_shot_examples(
        task="mentor_hint",
        concept_keys=ctx.concept_keys,
        hint_level=target_level,
        max_examples=1,
        max_chars=700,
    )
    few_shot_block = format_few_shot_block(few_shot_examples)
    if few_shot_block:
        lines.append(few_shot_block)

    if ctx.prior_turn_notes:
        wrapped_turns = wrap_untrusted_block(
            "PRIOR_TURNS",
            "\n".join(ctx.prior_turn_notes[-6:]),
            nonce=nonce,
            max_chars=MAX_CHUNK_CONTEXT_CHARS,
        )
        lines.append(wrapped_turns)

    if retrieval.chunks:
        chunk_blocks: list[str] = []
        for idx, chunk in enumerate(retrieval.chunks[:6], start=1):
            block_header = (
                f"[{idx}] chunk_id={chunk.chunk_id} source_type={chunk.source_type.value} "
                f"title={sanitize_untrusted_text(chunk.title or chunk.category, max_chars=120)}"
            )
            wrapped_chunk = wrap_untrusted_block(
                f"RETRIEVED_CHUNK_{idx}",
                f"{block_header}\n{chunk.content}",
                nonce=nonce,
                max_chars=MAX_CHUNK_CONTEXT_CHARS,
            )
            chunk_blocks.append(wrapped_chunk)
        lines.append("Retrieved Knowledge Chunks:\n" + "\n".join(chunk_blocks))
    else:
        lines.append("Retrieved Knowledge Chunks: none matched; list uncertainty explicitly.")

    if question and question.strip():
        lines.append(
            "PRIORITY: Address the learner's explicit question below directly without repeating "
            "prior hints (still obey the hint-level anti-spoil ceiling).\n"
            + wrap_untrusted_block(
                "USER_QUESTION",
                question,
                nonce=nonce,
                max_chars=MAX_QUESTION_CHARS,
            )
        )

    if transient_code is not None:
        lines.append(
            wrap_untrusted_block(
                "USER_CODE",
                transient_code,
                nonce=nonce,
                max_chars=8000,
            )
        )

    return "\n\n".join(lines)


def _extract_safe_chunk_guidance(chunk: HybridRetrievedChunk, *, target_level: int) -> str:
    """Summarize a retrieved chunk cleanly while ensuring no accidental code leak."""
    raw = " ".join(chunk.content.split()).strip()
    if len(raw) > 260:
        raw = raw[:257].rstrip() + "..."
    # Even a curated chunk is verified against the target level's leakage detector
    leak = detect_solution_leakage(raw, hint_level=target_level)
    if leak.leaked:
        return (
            f"Focus on the '{chunk.category.replace('_', ' ')}' invariant noted in "
            f"'{chunk.title or 'curated guidance'}' and trace boundary inputs step by step."
        )
    return raw


def _match_question_focus_hint(question: str | None) -> tuple[str, str] | None:
    """Return a concise topic-matched fallback (hint, next_question) for explicit requests."""
    if not question:
        return None
    q = question.lower()
    if any(k in q for k in ("edge case", "duplicate", "empty", "boundary", "corner")):
        return (
            "Check empty input, single-element input, and duplicate values against your current "
            "loop/branch conditions.",
            "Which of those boundary inputs breaks your current condition first?",
        )
    if any(k in q for k in ("complex", "time", "space", "big o", "tle", "slow")):
        return (
            "Count nested iterations and linear lookups inside loops; check whether auxiliary "
            "space (hash map/set or sorting) lowers time.",
            "Which inner operation currently runs per element and dominates runtime?",
        )
    if any(k in q for k in ("pointer", "window", "left", "right", "infinite", "stuck")):
        return (
            "Verify every branch inside the loop strictly shrinks the search space or advances "
            "at least one pointer.",
            "In which branch can your pointer or window stay unchanged?",
        )
    if any(k in q for k in ("recurs", "base case", "stack", "overflow")):
        return (
            "Verify the base case runs before any recursive call and that each recursive step "
            "strictly moves toward it.",
            "Which smallest input stops recursion immediately?",
        )
    return None


def _build_deterministic_fallback_draft(
    *,
    ctx: _BoundedLearnerContext,
    retrieval: HybridRetrievalResult,
    target_level: int,
    reason_note: str,
    question: str | None = None,
) -> tuple[MentorModelDraft, bool]:
    """Construct a guardrail-verified fallback draft strictly from retrieved/observed evidence."""
    level_spec = LEVEL_SPECS[target_level]
    cited_ids: list[str] = []
    hint_parts: list[str] = []

    focused = _match_question_focus_hint(question)
    if focused is not None:
        hint_parts.append(focused[0])

    if ctx.transient_ast_summary:
        hint_parts.append(f"Static AST inspection observed: {ctx.transient_ast_summary}")

    if retrieval.chunks and focused is None:
        top_chunks = retrieval.chunks[:2]
        for chunk in top_chunks:
            cited_ids.append(str(chunk.chunk_id))
            hint_parts.append(_extract_safe_chunk_guidance(chunk, target_level=target_level))
    elif retrieval.chunks and len(hint_parts) < 2:
        chunk = retrieval.chunks[0]
        cited_ids.append(str(chunk.chunk_id))
        hint_parts.append(_extract_safe_chunk_guidance(chunk, target_level=target_level))
    elif ctx.active_mistakes and focused is None:
        top_m = ctx.active_mistakes[0]
        hint_parts.append(
            f"Watch for your recurring '{top_m.pattern_code.replace('_', ' ')}' pattern "
            f"({top_m.status}, {top_m.occurrence_count} observation(s))."
        )
    elif ctx.concept_names and focused is None:
        hint_parts.append(
            f"Break '{ctx.problem.title}' down around {', '.join(ctx.concept_names[:3])} "
            "before writing implementation details."
        )

    if target_level >= 3 and ctx.concept_names and focused is None:
        hint_parts.append(
            f"At Level {target_level} ({level_spec.name}), state the invariant and check empty, "
            "single-element, and upper-bound cases before committing to loops."
        )

    hint_text = format_concise_hint(
        "\n".join(f"- {part}" for part in hint_parts),
        hint_level=target_level,
    )
    if len(hint_text) < 10:
        hint_text = f"- Review the core invariant for {ctx.problem.title} and test boundary inputs."

    uncertainties = [
        reason_note,
        "Deterministic curated guidance was used; verify runtime behavior against edge cases.",
    ]
    next_q = (
        focused[1]
        if focused is not None
        else f"Which edge case or invariant for {ctx.problem.title} can you test next by hand?"
    )
    return (
        MentorModelDraft(
            summary=(
                f"Focused deterministic hint for {ctx.problem.title}."
                if focused is not None
                else (
                    f"Level {target_level} ({level_spec.name}) deterministic guidance "
                    f"for {ctx.problem.title}."
                )
            )[:480],
            hint=hint_text[:2800],
            cited_chunk_ids=cited_ids,
            uncertainties=uncertainties,
            next_step_question=next_q[:480],
            solution_revealed=False,
        ),
        True,
    )


class MentorService:
    """Orchestrates Hybrid RAG Mentor turns, guardrails, Option C code privacy, and quota."""

    def __init__(
        self,
        store: TrackwiseStore,
        *,
        settings: Settings | None = None,
        retriever: HybridRetriever | None = None,
        mentor_provider: MentorProvider | None = _AUTO_DEPENDENCY,
        embedding_provider: EmbeddingProvider | None = None,
        rate_limiter: SlidingWindowRateLimiter | None = None,
        ai_user_locks: AsyncUserLockPool | None = None,
        cpp_adapter: CppTreeSitterAdapter | None = None,
    ) -> None:
        self._store = store
        self._settings = settings or Settings()
        self._embedding_provider = embedding_provider
        self._retriever = retriever or HybridRetriever(
            store,
            settings=self._settings,
            embedding_provider=embedding_provider,
        )
        if mentor_provider is _AUTO_DEPENDENCY:
            self._mentor_provider = build_optional_mentor_provider(self._settings)
        else:
            self._mentor_provider = mentor_provider
        self._rate_limiter = rate_limiter or SlidingWindowRateLimiter(
            max_requests=self._settings.llm_rate_limit_per_minute
        )
        self._ai_user_locks = ai_user_locks or AsyncUserLockPool()
        self._cpp_adapter = cpp_adapter or CppTreeSitterAdapter()

    async def _load_bounded_context(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        submission_id: UUID | None,
        session_messages: list[MentorMessageResponse],
        transient_artifact: AnalysisArtifact | None = None,
        transient_lines: int | None = None,
    ) -> _BoundedLearnerContext:
        problem = await self._store.get_problem(user, problem_id)
        if submission_id is not None:
            submission = await self._store.get_submission(user, submission_id)
            if submission.problem_id != problem_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Referenced submission_id does not belong to problem_id.",
                )

        (recent_submissions, _), all_mistakes, all_masteries = await asyncio.gather(
            self._store.list_submissions(user, problem_id=problem_id, limit=3, offset=0),
            self._store.list_detected_mistakes(user),
            self._store.list_concept_masteries(user),
        )

        # Avoid duplicate DB call if no submission_id attached
        stored_analyses = (
            await self._store.list_submission_analyses(user, submission_id)
            if submission_id is not None and transient_artifact is None
            else []
        )

        concept_keys = [c.key for c in problem.concepts]
        concept_names = [c.name for c in problem.concepts]
        concept_id_set = {c.id for c in problem.concepts}

        active_mistakes = [
            m for m in all_mistakes if m.status in {"open", "reopened", "improving", "observing"}
        ]
        active_mistakes.sort(
            key=lambda m: (
                0 if m.status in {"open", "reopened"} else 1,
                -m.occurrence_count,
                m.pattern_code,
            )
        )
        active_mistakes = active_mistakes[:5]

        relevant_masteries = [m for m in all_masteries if m.concept_id in concept_id_set]
        mastery_notes: list[str] = []
        context_evidence: list[MentorEvidenceItem] = []
        for m in relevant_masteries[:4]:
            mastery_notes.append(
                f"{m.concept_name}: {m.mastery_state.value} (verified={m.verified_evidence_count})"
            )
            conf_label = f"{m.confidence:.2f}" if m.confidence is not None else "n/a"
            context_evidence.append(
                MentorEvidenceItem(
                    source_type=MentorEvidenceSourceType.CONCEPT_MASTERY,
                    source_id=str(m.concept_id),
                    label=f"Concept mastery: {m.concept_name} ({m.mastery_state.value})",
                    excerpt=(
                        f"Status={m.mastery_state.value}; "
                        f"verified_evidence={m.verified_evidence_count}; "
                        f"status stays insufficient_evidence without reflection/verification."
                        if m.mastery_state == MasteryState.INSUFFICIENT_EVIDENCE
                        else f"Status={m.mastery_state.value}; confidence={conf_label}; "
                        f"verified_evidence={m.verified_evidence_count}."
                    )[:300],
                )
            )

        for mk in active_mistakes[:3]:
            context_evidence.append(
                MentorEvidenceItem(
                    source_type=MentorEvidenceSourceType.MISTAKE_PATTERN,
                    source_id=str(mk.id),
                    label=f"Observed mistake pattern: {mk.pattern_code} ({mk.status})",
                    excerpt=(
                        f"{mk.occurrence_count} occurrence(s) across "
                        f"{mk.distinct_submission_count} submission(s); "
                        f"consecutive clean follow-ups={mk.consecutive_clean_count}."
                    )[:300],
                )
            )

        transient_summary: str | None = None
        if transient_artifact is not None:
            transient_summary = format_deterministic_findings_json(transient_artifact)
            if submission_id is not None:
                context_evidence.append(
                    MentorEvidenceItem(
                        source_type=MentorEvidenceSourceType.SUBMISSION_ANALYSIS,
                        source_id=str(submission_id),
                        label="Transient AST structural summary",
                        excerpt=transient_summary[:300],
                    )
                )
        elif transient_lines is not None:
            transient_summary = (
                f"Submitted transient snippet ({transient_lines} lines); "
                "non-C++ deterministic AST parser unavailable for this language."
            )
        elif stored_analyses:
            latest = stored_analyses[0]
            transient_summary = format_deterministic_findings_json(latest)
            context_evidence.append(
                MentorEvidenceItem(
                    source_type=MentorEvidenceSourceType.SUBMISSION_ANALYSIS,
                    source_id=str(latest.id),
                    label=f"Saved submission analysis ({latest.language})",
                    excerpt=transient_summary[:300],
                )
            )

        prior_turn_notes: list[str] = []
        for msg in session_messages[-6:]:
            if msg.role == MentorMessageRole.USER and msg.question_preview:
                cleaned_q = sanitize_untrusted_text(msg.question_preview, max_chars=MAX_NOTE_CHARS)
                prior_turn_notes.append(f"User (L{msg.hint_level}): {cleaned_q}")
            elif msg.role == MentorMessageRole.MENTOR:
                summary = str(msg.response_payload.get("summary") or "")
                if summary:
                    cleaned_s = sanitize_untrusted_text(summary, max_chars=MAX_NOTE_CHARS)
                    prior_turn_notes.append(f"Mentor (L{msg.hint_level}): {cleaned_s}")

        return _BoundedLearnerContext(
            problem=problem,
            concept_keys=concept_keys,
            concept_names=concept_names,
            recent_submissions=recent_submissions,
            active_mistakes=active_mistakes,
            mastery_notes=mastery_notes,
            context_evidence=context_evidence,
            prior_turn_notes=prior_turn_notes,
            transient_ast_summary=transient_summary,
            transient_ast_lines=transient_lines,
        )

    async def _enforce_daily_quotas(
        self,
        user: AuthenticatedUser,
        *,
        llm_in_flight: int = 0,
        mentor_in_flight: int = 0,
    ) -> None:
        now_utc = datetime.now(UTC)
        day_start = datetime.combine(now_utc.date(), dt_time.min, tzinfo=UTC)
        next_day = day_start + timedelta(days=1)
        retry_after = max(1, int((next_day - now_utc).total_seconds()))
        reset_at = int(next_day.timestamp())
        mentor_calls, llm_calls = await asyncio.gather(
            self._store.count_user_mentor_calls_since(user, day_start),
            self._store.count_user_llm_calls_since(user, day_start),
        )
        if (mentor_calls + mentor_in_flight) >= self._settings.mentor_daily_quota_per_user:
            raise RateLimitExceededError(
                limit=self._settings.mentor_daily_quota_per_user,
                remaining=0,
                retry_after=retry_after,
                reset_at=reset_at,
                detail=(
                    "Daily AI Mentor quota "
                    f"({self._settings.mentor_daily_quota_per_user}/day) reached."
                ),
            )
        if (
            mentor_calls + llm_calls + mentor_in_flight + llm_in_flight
        ) >= self._settings.combined_ai_daily_quota_per_user:
            raise RateLimitExceededError(
                limit=self._settings.combined_ai_daily_quota_per_user,
                remaining=0,
                retry_after=retry_after,
                reset_at=reset_at,
                detail=(
                    "Combined daily AI quota "
                    f"({self._settings.combined_ai_daily_quota_per_user}/day) reached."
                ),
            )

    async def _run_turn(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        submission_id: UUID | None,
        session_id: UUID | None,
        question: str | None,
        advance_level: bool,
        start_new_session: bool,
        idempotency_key: UUID | None,
        transient_code: str | None,
        transient_language: str | None,
        transient_artifact: AnalysisArtifact | None,
        transient_lines: int | None,
    ) -> MentorTurnResponse:
        started = time.monotonic()

        if submission_id is not None:
            # Verify ownership before creating/updating mentor_sessions via service_role.
            submission = await self._store.get_submission(user, submission_id)
            if submission.problem_id != problem_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Referenced submission_id does not belong to problem_id.",
                )

        if session_id is not None and not start_new_session:
            session = await self._store.get_mentor_session(user, session_id)
            if session is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Mentor session not found.",
                )
            if session.problem_id != problem_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Mentor session belongs to a different problem.",
                )
            if session.status != MentorSessionStatus.ACTIVE:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Mentor session is closed. Start a new session to continue.",
                )
        else:
            session = await self._store.get_or_create_mentor_session(
                user,
                problem_id=problem_id,
                submission_id=submission_id,
                start_new_session=start_new_session,
            )

        existing_messages = await self._store.list_mentor_messages(user, session_id=session.id)
        if idempotency_key is not None:
            for msg in existing_messages:
                if msg.role == MentorMessageRole.MENTOR and msg.idempotency_key == idempotency_key:
                    return _reconstruct_replay_response(
                        session_id=session.id,
                        problem_id=session.problem_id,
                        submission_id=session.submission_id,
                        message=msg,
                    )

        self._rate_limiter.check_and_record(user.user_id)

        has_prior_mentor_turn = any(
            msg.role == MentorMessageRole.MENTOR for msg in existing_messages
        )
        target_level = resolve_target_hint_level(
            has_prior_mentor_turn=has_prior_mentor_turn,
            current_hint_level=session.current_hint_level,
            advance_level=advance_level,
        )

        ctx = await self._load_bounded_context(
            user,
            problem_id=problem_id,
            submission_id=submission_id or session.submission_id,
            session_messages=existing_messages,
            transient_artifact=transient_artifact,
            transient_lines=transient_lines,
        )

        max_q = min(MAX_QUESTION_CHARS, self._settings.mentor_max_question_chars)
        clean_question = sanitize_untrusted_text(question, max_chars=max_q)
        retrieval_query = clean_question or f"{ctx.problem.title} {' '.join(ctx.concept_keys)}"
        retrieval = await self._retriever.retrieve(
            user,
            query_text=retrieval_query,
            problem_id=problem_id,
            problem_title=ctx.problem.title,
            concept_keys=ctx.concept_keys,
            active_mistake_patterns=[m.pattern_code for m in ctx.active_mistakes],
            match_count=min(6, self._settings.mentor_max_retrieved_chunks),
        )
        chunks_by_id = {str(c.chunk_id): c for c in retrieval.chunks}

        guardrail_flags = MentorGuardrailFlags(sparse_only_retrieval=retrieval.sparse_only)
        selected_draft: MentorModelDraft | None = None
        used_model_version = "deterministic-fallback"
        used_prompt_version = MENTOR_PROMPT_VERSION
        used_fallback = False

        async def _check_turn_quota(llm_in_flight: int, mentor_in_flight: int) -> None:
            await self._enforce_daily_quotas(
                user,
                llm_in_flight=llm_in_flight,
                mentor_in_flight=mentor_in_flight,
            )

        slot_ctx = (
            self._ai_user_locks.reserve_ai_slot(
                user.user_id, kind="mentor", check_fn=_check_turn_quota
            )
            if self._mentor_provider is not None
            else nullcontext()
        )
        async with slot_ctx:
            if self._mentor_provider is not None:
                prompt_payload = _format_bounded_prompt(
                    ctx=ctx,
                    retrieval=retrieval,
                    target_level=target_level,
                    question=clean_question,
                    transient_code=transient_code,
                    transient_language=transient_language,
                )
                result = await self._mentor_provider.generate_hint(
                    hint_level=target_level,
                    prompt_payload=prompt_payload,
                    corrective_retry=False,
                )
                used_prompt_version = result.prompt_version or MENTOR_PROMPT_VERSION

                if result.status_value == "succeeded" and result.draft is not None:
                    leak = detect_solution_leakage(
                        f"{result.draft.summary}\n{result.draft.hint}\n{result.draft.next_step_question}",
                        hint_level=target_level,
                    )
                    if not leak.leaked:
                        selected_draft = result.draft
                        used_model_version = result.model_version
                    else:
                        guardrail_flags = guardrail_flags.model_copy(
                            update={"leakage_blocked_and_rewritten": True}
                        )
                        logger.warning(
                            "mentor_solution_leak_detected_retrying user=%s level=%s reasons=%s",
                            user.user_id,
                            target_level,
                            ",".join(leak.reasons),
                        )
                        retry_res = await self._mentor_provider.generate_hint(
                            hint_level=target_level,
                            prompt_payload=prompt_payload,
                            corrective_retry=True,
                        )
                        if retry_res.status_value == "succeeded" and retry_res.draft is not None:
                            retry_leak = detect_solution_leakage(
                                f"{retry_res.draft.summary}\n{retry_res.draft.hint}\n{retry_res.draft.next_step_question}",
                                hint_level=target_level,
                            )
                            if not retry_leak.leaked:
                                selected_draft = retry_res.draft
                                used_model_version = retry_res.model_version

            if selected_draft is None:
                has_relevant_evidence = bool(
                    retrieval.chunks
                    or ctx.active_mistakes
                    or ctx.concept_names
                    or ctx.transient_ast_summary
                )
                if not has_relevant_evidence:
                    raise HTTPException(
                        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                        detail=(
                            "AI Mentor is temporarily unavailable and no curated or personal "
                            "evidence matched this problem yet."
                        ),
                    )
                reason = (
                    "Generated hint crossed the allowed solution boundary; "
                    "served deterministic guidance instead."
                    if guardrail_flags.leakage_blocked_and_rewritten
                    else (
                        "External Gemini Mentor is unavailable or timed out; "
                        "served deterministic guidance from stored evidence."
                    )
                )
                selected_draft, used_fallback = _build_deterministic_fallback_draft(
                    ctx=ctx,
                    retrieval=retrieval,
                    target_level=target_level,
                    reason_note=reason,
                    question=clean_question,
                )
                used_model_version = "deterministic-fallback"
                guardrail_flags = guardrail_flags.model_copy(
                    update={"degraded_fallback": used_fallback}
                )

            validated_chunk_ids_str, cited_evidence, stripped = validate_cited_chunk_ids(
                selected_draft.cited_chunk_ids,
                allowed_chunk_ids=retrieval.allowed_chunk_ids,
                chunks_by_id=chunks_by_id,
            )
            if stripped:
                guardrail_flags = guardrail_flags.model_copy(
                    update={"unverified_citations_stripped": True}
                )

            uncertainties = [u.strip() for u in selected_draft.uncertainties if u and u.strip()]
            if stripped:
                uncertainties.append(
                    "One or more model citation references could not be verified "
                    "against retrieved evidence and were omitted."
                )
            if retrieval.sparse_only and retrieval.embedding_failed:
                uncertainties.append(
                    "Semantic retrieval fallback was used; only keyword-matched "
                    "evidence was available."
                )
            if not cited_evidence and not ctx.context_evidence:
                uncertainties.append("No verified stored chunk directly backed this guidance.")

            merged_evidence = merge_and_bound_evidence(
                cited_evidence=cited_evidence,
                context_evidence=ctx.context_evidence,
                limit=8,
            )

            concise_hint = format_concise_hint(selected_draft.hint, hint_level=target_level)

            # Level <= 3 never reveals full implementation solutions by deterministic policy
            if target_level <= 3:
                solution_revealed = False
            else:
                code_check = detect_solution_leakage(concise_hint, hint_level=3)
                solution_revealed = bool(
                    selected_draft.solution_revealed or code_check.contains_substantial_code
                )

            latency_ms = max(0, int((time.monotonic() - started) * 1000))
            question_to_save = (
                clean_question
                if clean_question
                else ("Transient code review requested" if transient_code is not None else None)
            )

            response_payload: dict[str, Any] = {
                "summary": selected_draft.summary,
                "hint": concise_hint,
                "evidence": [ev.model_dump(mode="json") for ev in merged_evidence],
                "uncertainties": list(dict.fromkeys(uncertainties))[:6],
                "next_step_question": selected_draft.next_step_question,
                "solution_revealed": solution_revealed,
                "guardrail_flags": guardrail_flags.model_dump(mode="json"),
            }

            turn_result = await self._store.append_mentor_turn(
                user,
                session_id=session.id,
                expected_hint_level=session.current_hint_level,
                advance_level=advance_level,
                question_preview=question_to_save,
                response_payload=response_payload,
                cited_chunk_ids=[UUID(cid) for cid in validated_chunk_ids_str],
                idempotency_key=idempotency_key,
                model_version=used_model_version,
                prompt_version=used_prompt_version,
                latency_ms=latency_ms,
            )
        if turn_result.idempotent_replay:
            return _reconstruct_replay_response(
                session_id=turn_result.session.id,
                problem_id=turn_result.session.problem_id,
                submission_id=turn_result.session.submission_id,
                message=turn_result.mentor_message,
            )

        return MentorTurnResponse(
            session_id=turn_result.session.id,
            message_id=turn_result.mentor_message.id,
            problem_id=turn_result.session.problem_id,
            submission_id=turn_result.session.submission_id,
            hint_level=turn_result.mentor_message.hint_level,
            max_hint_level=MAX_HINT_LEVEL,
            summary=selected_draft.summary,
            hint=concise_hint,
            evidence=merged_evidence,
            uncertainties=response_payload["uncertainties"],
            next_step_question=selected_draft.next_step_question,
            solution_revealed=solution_revealed,
            guardrail_flags=guardrail_flags,
            model_version=used_model_version,
            prompt_version=used_prompt_version,
            latency_ms=latency_ms,
            idempotent_replay=False,
        )

    async def request_hint(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        submission_id: UUID | None = None,
        session_id: UUID | None = None,
        question: str | None = None,
        advance_level: bool = True,
        start_new_session: bool = False,
        idempotency_key: UUID | None = None,
    ) -> MentorTurnResponse:
        """Serve a backend-gated progressive hint (Level 1..5 or clarify) grounded in Hybrid RAG."""
        return await self._run_turn(
            user,
            problem_id=problem_id,
            submission_id=submission_id,
            session_id=session_id,
            question=question,
            advance_level=advance_level,
            start_new_session=start_new_session,
            idempotency_key=idempotency_key,
            transient_code=None,
            transient_language=None,
            transient_artifact=None,
            transient_lines=None,
        )

    async def review_code(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        source_code: str,
        language: str = "cpp",
        submission_id: UUID | None = None,
        session_id: UUID | None = None,
        outcome: SubmissionOutcome | None = None,
        question: str | None = None,
        consent_confirmed: bool = False,
        advance_level: bool = True,
        start_new_session: bool = False,
        idempotency_key: UUID | None = None,
        background_tasks: BackgroundTasks | None = None,
    ) -> MentorTurnResponse:
        """Perform transient Option C AST + Mentor code review while persisting findings."""
        if not consent_confirmed:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    "Explicit consent (consent_confirmed=true) is required "
                    "before sending code for Mentor review."
                ),
            )

        problem = await self._store.get_problem(user, problem_id)
        attached_submission: SubmissionResponse | None = None
        if submission_id is not None:
            attached_submission = await self._store.get_submission(user, submission_id)
            if attached_submission.problem_id != problem_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Referenced submission_id does not belong to problem_id.",
                )

        encoded = source_code.replace("\r\n", "\n").encode("utf-8", errors="replace")
        if not encoded.strip():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Source code must not be empty.",
            )
        if len(encoded) > self._settings.analysis_max_code_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Source code exceeds maximum transient review size.",
            )
        norm_lang = normalize_language(language)
        transient_text = encoded.decode("utf-8", errors="replace")
        line_count = len(transient_text.splitlines() or [""])

        artifact: AnalysisArtifact | None = None
        if norm_lang == "cpp":
            artifact = await asyncio.to_thread(self._cpp_adapter.analyse, encoded)

        if attached_submission is None:
            now = utc_now()
            resolved_outcome = outcome or SubmissionOutcome.UNKNOWN
            attached_submission = await self._store.insert_submission_idempotent(
                user,
                problem_id=problem_id,
                provider="mentor_review",
                external_submission_id=str(idempotency_key) if idempotency_key else None,
                language=norm_lang,
                outcome=resolved_outcome,
                submitted_at=now,
                ingestion_status="recorded",
                metadata={"source": "mentor_review", "line_count": line_count},
            )
            if not attached_submission.deduplicated:
                await self._store.update_problem_status_from_submission(
                    user,
                    problem_id=problem_id,
                    outcome=resolved_outcome,
                    submitted_at=now,
                )

        if artifact is not None and not attached_submission.deduplicated:
            await persist_transient_analysis_and_mistakes(
                self._store,
                user,
                analysis_id=uuid.uuid4(),
                submission=attached_submission,
                problem=problem,
                artifact=artifact,
                settings=self._settings,
                embedding_provider=self._embedding_provider,
                background_tasks=background_tasks,
                trigger_source_type="mentor_review",
            )

        return await self._run_turn(
            user,
            problem_id=problem_id,
            submission_id=attached_submission.id,
            session_id=session_id,
            question=question,
            advance_level=advance_level,
            start_new_session=start_new_session,
            idempotency_key=idempotency_key,
            transient_code=transient_text,
            transient_language=norm_lang,
            transient_artifact=artifact,
            transient_lines=line_count,
        )

    async def answer_rag_question(
        self,
        user: AuthenticatedUser,
        *,
        question: str,
        session_id: UUID | None = None,
        concept_key: str | None = None,
        problem_id: UUID | None = None,
        history: list[MentorAskHistoryTurn] | None = None,
        idempotency_key: UUID | None = None,
    ) -> MentorAskResponse:
        """Answer cross-concept/mistake questions grounded in Hybrid RAG and user telemetry."""
        started = time.monotonic()

        max_q = min(MAX_QUESTION_CHARS, self._settings.mentor_max_question_chars)
        clean_question = sanitize_untrusted_text(question, max_chars=max_q)
        if len(clean_question) < 3:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Question must contain at least 3 non-whitespace characters.",
            )

        existing_session: MentorSessionResponse | None = None
        max_hist = max(1, self._settings.mentor_max_history_turns)
        server_history: list[MentorAskHistoryTurn] = list(history or [])[-max_hist:]
        if session_id is not None:
            existing_session = await self._store.get_mentor_session(user, session_id)
            if existing_session is None or existing_session.session_type != MentorSessionType.CHAT:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Chat session not found.",
                )
            persisted_msgs = await self._store.list_mentor_messages(
                user, session_id=existing_session.id
            )
            server_history = []
            for msg in persisted_msgs[-8:]:
                if msg.role == MentorMessageRole.USER and msg.question_preview:
                    server_history.append(
                        MentorAskHistoryTurn(
                            role=MentorMessageRole.USER,
                            text=msg.question_preview[:600],
                        )
                    )
                elif msg.role == MentorMessageRole.MENTOR:
                    ans = str(msg.response_payload.get("answer") or "").strip()
                    if ans:
                        server_history.append(
                            MentorAskHistoryTurn(
                                role=MentorMessageRole.MENTOR,
                                text=ans[:600],
                            )
                        )
            server_history = server_history[-min(4, max_hist) :]

        clean_concept = (
            sanitize_untrusted_text(concept_key, max_chars=80).lower() if concept_key else None
        )
        scoped_problem: ProblemDetail | None = None
        if problem_id is not None:
            scoped_problem = await self._store.get_problem(user, problem_id)

        self._rate_limiter.check_and_record(user.user_id)

        all_mistakes, all_masteries = await asyncio.gather(
            self._store.list_detected_mistakes(user),
            self._store.list_concept_masteries(user),
        )

        active_mistakes = [
            m
            for m in all_mistakes
            if m.status in {"open", "reopened", "improving", "observing"}
            and (not clean_concept or clean_concept in {c.lower() for c in m.affected_concept_keys})
        ]
        active_mistakes.sort(
            key=lambda m: (
                0 if m.status in {"open", "reopened"} else 1,
                -m.occurrence_count,
                m.pattern_code,
            )
        )
        active_mistakes = active_mistakes[:6]

        filtered_masteries = [
            m for m in all_masteries if not clean_concept or m.concept_key.lower() == clean_concept
        ]
        concept_keys: list[str] = []
        if clean_concept:
            concept_keys.append(clean_concept)
        if scoped_problem is not None:
            for c in scoped_problem.concepts:
                if c.key not in concept_keys:
                    concept_keys.append(c.key)
        if not concept_keys:
            for m in filtered_masteries:
                if m.mastery_state in {MasteryState.WEAK, MasteryState.DEVELOPING}:
                    concept_keys.append(m.concept_key)
                if len(concept_keys) >= 4:
                    break

        retrieval = await self._retriever.retrieve(
            user,
            query_text=clean_question,
            problem_id=problem_id,
            problem_title=scoped_problem.title if scoped_problem else None,
            concept_keys=concept_keys or None,
            active_mistake_patterns=[m.pattern_code for m in active_mistakes],
            match_count=min(6, self._settings.mentor_max_retrieved_chunks),
        )
        chunks_by_id = {str(c.chunk_id): c for c in retrieval.chunks}
        guardrail_flags = MentorGuardrailFlags(sparse_only_retrieval=retrieval.sparse_only)

        context_evidence: list[MentorEvidenceItem] = []
        for mk in active_mistakes[:3]:
            context_evidence.append(
                MentorEvidenceItem(
                    source_type=MentorEvidenceSourceType.MISTAKE_PATTERN,
                    source_id=str(mk.id),
                    label=f"Recurring mistake: {mk.pattern_code} ({mk.status})",
                    excerpt=(
                        f"{mk.occurrence_count} occurrence(s) across "
                        f"{mk.distinct_submission_count} submission(s)."
                    )[:280],
                )
            )
        for ms in filtered_masteries[:4]:
            if ms.mastery_state == MasteryState.INSUFFICIENT_EVIDENCE and not clean_concept:
                continue
            conf_label = f"{ms.confidence:.2f}" if ms.confidence is not None else "n/a"
            context_evidence.append(
                MentorEvidenceItem(
                    source_type=MentorEvidenceSourceType.CONCEPT_MASTERY,
                    source_id=str(ms.concept_id),
                    label=f"Concept mastery: {ms.concept_name} ({ms.mastery_state.value})",
                    excerpt=(
                        f"Status={ms.mastery_state.value}; confidence={conf_label}; "
                        f"verified_evidence={ms.verified_evidence_count}."
                    )[:280],
                )
            )

        selected_draft: MentorAskDraft | None = None
        used_model_version = "deterministic-fallback"
        used_prompt_version = RAG_QA_PROMPT_VERSION
        ask_fn = getattr(self._mentor_provider, "generate_rag_answer", None)

        async def _check_ask_quota(llm_in_flight: int, mentor_in_flight: int) -> None:
            await self._enforce_daily_quotas(
                user,
                llm_in_flight=llm_in_flight,
                mentor_in_flight=mentor_in_flight,
            )

        ask_slot_ctx = (
            self._ai_user_locks.reserve_ai_slot(
                user.user_id, kind="mentor", check_fn=_check_ask_quota
            )
            if self._mentor_provider is not None and callable(ask_fn)
            else nullcontext()
        )
        async with ask_slot_ctx:
            if self._mentor_provider is not None and callable(ask_fn):
                nonce = secrets.token_hex(4)
                prompt_lines = [
                    f"Scoped Concept: {clean_concept or 'all'}",
                    f"Scoped Problem: {scoped_problem.title if scoped_problem else 'none'}",
                    "Observed Concept Mastery:\n"
                    + (
                        "\n".join(
                            f"- {m.concept_name} ({m.concept_key}): {m.mastery_state.value} "
                            f"(verified={m.verified_evidence_count})"
                            for m in filtered_masteries[:6]
                        )
                        or "- insufficient_evidence"
                    ),
                    "Historical Mistake Observations (do NOT call SINGLE_SIGHTING_NOT_RECURRING "
                    "a recurring weakness):\n"
                    + (
                        "\n".join(format_mistake_context_line(m) for m in active_mistakes)
                        or "- none"
                    ),
                ]
                rag_examples = select_few_shot_examples(
                    task="rag_qa",
                    concept_keys=(clean_concept,) if clean_concept else (),
                    max_examples=1,
                    max_chars=700,
                )
                rag_few_shot = format_few_shot_block(rag_examples)
                if rag_few_shot:
                    prompt_lines.append(rag_few_shot)
                if server_history:
                    hist_text = "\n".join(
                        f"{turn.role.value}: {sanitize_untrusted_text(turn.text, max_chars=240)}"
                        for turn in server_history[-4:]
                    )
                    prompt_lines.append(
                        wrap_untrusted_block("CHAT_HISTORY", hist_text, nonce=nonce, max_chars=1200)
                    )
                if retrieval.chunks:
                    chunk_blocks = [
                        wrap_untrusted_block(
                            f"RETRIEVED_CHUNK_{idx}",
                            (
                                f"[{idx}] chunk_id={chunk.chunk_id} "
                                f"source_type={chunk.source_type.value} "
                                "title="
                                + sanitize_untrusted_text(
                                    chunk.title or chunk.category,
                                    max_chars=96,
                                )
                                + f"\n{chunk.content}"
                            ),
                            nonce=nonce,
                            max_chars=MAX_CHUNK_CONTEXT_CHARS,
                        )
                        for idx, chunk in enumerate(retrieval.chunks[:6], start=1)
                    ]
                    prompt_lines.append("Retrieved Knowledge Chunks:\n" + "\n".join(chunk_blocks))
                prompt_lines.append(
                    wrap_untrusted_block(
                        "USER_QUESTION",
                        clean_question,
                        nonce=nonce,
                        max_chars=MAX_QUESTION_CHARS,
                    )
                )
                prompt_payload = "\n\n".join(prompt_lines)

                result = await ask_fn(prompt_payload=prompt_payload, corrective_retry=False)
                used_prompt_version = result.prompt_version or RAG_QA_PROMPT_VERSION
                if result.status_value == "succeeded" and result.draft is not None:
                    combined = "\n".join(
                        [
                            result.draft.answer,
                            *result.draft.key_points,
                            result.draft.follow_up_question,
                        ]
                    )
                    leak = detect_solution_leakage(combined, hint_level=3)
                    if not leak.leaked:
                        selected_draft = result.draft
                        used_model_version = result.model_version
                    else:
                        guardrail_flags = guardrail_flags.model_copy(
                            update={"leakage_blocked_and_rewritten": True}
                        )
                        retry_res = await ask_fn(
                            prompt_payload=prompt_payload, corrective_retry=True
                        )
                        if retry_res.status_value == "succeeded" and retry_res.draft is not None:
                            retry_combined = "\n".join(
                                [
                                    retry_res.draft.answer,
                                    *retry_res.draft.key_points,
                                    retry_res.draft.follow_up_question,
                                ]
                            )
                            if not detect_solution_leakage(retry_combined, hint_level=3).leaked:
                                selected_draft = retry_res.draft
                                used_model_version = retry_res.model_version

            if selected_draft is None:
                has_evidence = bool(retrieval.chunks or active_mistakes or context_evidence)
                if not has_evidence:
                    raise HTTPException(
                        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                        detail=(
                            "AI Mentor is unavailable and no curated or personal knowledge "
                            "matched this question yet."
                        ),
                    )
                cited_ids: list[str] = []
                bullets: list[str] = []
                for chunk in retrieval.chunks[:2]:
                    cited_ids.append(str(chunk.chunk_id))
                    snippet = " ".join(chunk.content.split()).strip()
                    if len(snippet) > 135:
                        snippet = snippet[:132].rstrip() + "..."
                    bullets.append(snippet)
                for mk in active_mistakes[:2]:
                    bullets.append(
                        f"Mistake '{mk.pattern_code.replace('_', ' ')}' ({mk.status}): "
                        f"{mk.occurrence_count} occurrence(s)."
                    )
                if not bullets and filtered_masteries:
                    top_m = filtered_masteries[0]
                    bullets.append(
                        f"{top_m.concept_name} mastery is '{top_m.mastery_state.value}' "
                        f"({top_m.verified_evidence_count} verified check(s))."
                    )
                summary_answer = (
                    "Based on your stored mistakes and knowledge chunks, focus on these checks:"
                )
                selected_draft = MentorAskDraft(
                    answer=summary_answer,
                    key_points=bullets[:3],
                    cited_chunk_ids=cited_ids,
                    uncertainties=[
                        "External Gemini Mentor was unavailable or redacted; "
                        "served deterministic RAG summary."
                    ],
                    follow_up_question=(
                        "Which recurring pattern would you like to inspect on a practice problem?"
                    ),
                )
                guardrail_flags = guardrail_flags.model_copy(update={"degraded_fallback": True})

            valid_ids, cited_evidence, stripped = validate_cited_chunk_ids(
                selected_draft.cited_chunk_ids,
                allowed_chunk_ids=retrieval.allowed_chunk_ids,
                chunks_by_id=chunks_by_id,
            )
            if stripped:
                guardrail_flags = guardrail_flags.model_copy(
                    update={"unverified_citations_stripped": True}
                )

            uncertainties = [u.strip() for u in selected_draft.uncertainties if u and u.strip()]
            if stripped:
                uncertainties.append(
                    "One or more model citation references could not be verified and were removed."
                )
            if retrieval.sparse_only and retrieval.embedding_failed:
                uncertainties.append(
                    "Semantic vector search fell back to keyword matching for this query."
                )

            merged_evidence = merge_and_bound_evidence(
                cited_evidence=cited_evidence,
                context_evidence=context_evidence,
                limit=8,
            )
            latency_ms = max(0, int((time.monotonic() - started) * 1000))
            final_answer = selected_draft.answer.strip()
            final_key_points = [p.strip()[:160] for p in selected_draft.key_points if p.strip()][:4]
            final_uncertainties = list(dict.fromkeys(uncertainties))[:5]
            final_follow_up = selected_draft.follow_up_question.strip()

            target_session = existing_session
            if target_session is None:
                derived_title = " ".join(clean_question.split())[:44].strip() or "New conversation"
                target_session = await self._store.create_chat_session(
                    user,
                    title=derived_title,
                    concept_key=clean_concept,
                    problem_id=problem_id,
                )

            cited_uuids: list[UUID] = []
            for raw_cid in valid_ids:
                try:
                    cited_uuids.append(UUID(raw_cid))
                except ValueError:
                    continue

            response_payload: dict[str, Any] = {
                "answer": final_answer,
                "key_points": final_key_points,
                "evidence": [ev.model_dump(mode="json") for ev in merged_evidence],
                "uncertainties": final_uncertainties,
                "follow_up_question": final_follow_up,
                "guardrail_flags": guardrail_flags.model_dump(mode="json"),
            }
            await self._store.append_chat_turn(
                user,
                session_id=target_session.id,
                question_preview=clean_question,
                response_payload=response_payload,
                cited_chunk_ids=cited_uuids,
                idempotency_key=idempotency_key,
                model_version=used_model_version,
                prompt_version=used_prompt_version,
                latency_ms=latency_ms,
            )

        return MentorAskResponse(
            session_id=target_session.id,
            session_title=target_session.title,
            answer=final_answer,
            key_points=final_key_points,
            evidence=merged_evidence,
            uncertainties=final_uncertainties,
            follow_up_question=final_follow_up,
            guardrail_flags=guardrail_flags,
            model_version=used_model_version,
            prompt_version=used_prompt_version,
            latency_ms=latency_ms,
        )
