"""Storage layer: Supabase PostgREST adapter (RLS-enforced) and InMemoryStore for tests."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID, uuid4

import httpx
from fastapi import HTTPException, status

from app.auth import AuthenticatedUser
from app.config import Settings, is_configured
from app.schemas import (
    ConceptSummary,
    Difficulty,
    PracticeEventCreate,
    PracticeEventResponse,
    PreferredLanguage,
    ProblemDetail,
    ProblemStatus,
    ProblemSummary,
    ProfileResponse,
    ProfileUpdate,
    SubmissionOutcome,
    SubmissionResponse,
)


class TrackwiseStore(Protocol):
    async def get_or_create_profile(self, user: AuthenticatedUser) -> ProfileResponse: ...
    async def update_profile(
        self, user: AuthenticatedUser, patch: ProfileUpdate
    ) -> ProfileResponse: ...
    async def list_problems(
        self,
        user: AuthenticatedUser,
        query: str | None,
        difficulty: Difficulty | None,
        concept_key: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[ProblemSummary], int]: ...
    async def get_problem(self, user: AuthenticatedUser, problem_id: UUID) -> ProblemDetail: ...
    async def resolve_or_create_problem(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        problem_slug: str | None,
        title: str | None,
        difficulty: Difficulty,
        provider: str,
    ) -> ProblemSummary: ...
    async def insert_submission_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        provider: str,
        external_submission_id: str | None,
        language: str,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
        ingestion_status: str,
        metadata: dict[str, Any],
    ) -> SubmissionResponse: ...
    async def list_submissions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[SubmissionResponse], int]: ...
    async def update_problem_status_from_submission(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
    ) -> None: ...
    async def create_practice_event(
        self, user: AuthenticatedUser, payload: PracticeEventCreate
    ) -> PracticeEventResponse: ...
    async def list_practice_events(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[PracticeEventResponse], int]: ...
    async def get_sync_state(
        self, user: AuthenticatedUser, provider: str
    ) -> dict[str, Any] | None: ...
    async def upsert_sync_state(
        self,
        user: AuthenticatedUser,
        *,
        provider: str,
        cursor: str | None,
        status_value: str,
        last_error: str | None,
        last_synced_at: datetime | None,
    ) -> dict[str, Any]: ...


class SupabaseStore:
    """Calls Supabase PostgREST using the user's JWT so Postgres RLS applies on every query."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not is_configured(settings.supabase_url) or not is_configured(
            settings.supabase_publishable_key
        ):
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Supabase URL and publishable key must be configured.",
            )
        self._rest_url = f"{settings.supabase_url.rstrip('/')}/rest/v1"
        self._publishable_key = settings.supabase_publishable_key
        self._service_role_key = settings.supabase_service_role_key
        self._transport = transport

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=10.0, transport=self._transport)

    def _user_headers(
        self, user: AuthenticatedUser, extra: dict[str, str] | None = None
    ) -> dict[str, str]:
        headers = {
            "apikey": self._publishable_key,
            "Authorization": f"Bearer {user.access_token}",
            "Content-Type": "application/json",
        }
        if extra:
            headers.update(extra)
        return headers

    def _service_headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        if not is_configured(self._service_role_key):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Server catalog upsert requires SUPABASE_SERVICE_ROLE_KEY.",
            )
        headers = {
            "apikey": self._service_role_key,
            "Authorization": f"Bearer {self._service_role_key}",
            "Content-Type": "application/json",
        }
        if extra:
            headers.update(extra)
        return headers

    @staticmethod
    def _raise_for_supabase(resp: httpx.Response) -> None:
        if resp.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Database request failed ({resp.status_code}).",
            )

    async def get_or_create_profile(self, user: AuthenticatedUser) -> ProfileResponse:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/profiles",
                headers=self._user_headers(user),
                params={"user_id": f"eq.{user.user_id}", "select": "*"},
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if rows:
                return ProfileResponse(**rows[0])

            create_resp = await client.post(
                f"{self._rest_url}/profiles",
                headers=self._user_headers(
                    user,
                    {"Prefer": "return=representation,resolution=merge-duplicates"},
                ),
                json={"user_id": str(user.user_id)},
            )
            self._raise_for_supabase(create_resp)
            return ProfileResponse(**create_resp.json()[0])

    async def update_profile(
        self, user: AuthenticatedUser, patch: ProfileUpdate
    ) -> ProfileResponse:
        await self.get_or_create_profile(user)
        update_data = patch.model_dump(exclude_none=True, mode="json")
        if not update_data:
            return await self.get_or_create_profile(user)
        async with self._client() as client:
            resp = await client.patch(
                f"{self._rest_url}/profiles",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                params={"user_id": f"eq.{user.user_id}"},
                json=update_data,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found."
                )
            return ProfileResponse(**rows[0])

    async def list_problems(
        self,
        user: AuthenticatedUser,
        query: str | None,
        difficulty: Difficulty | None,
        concept_key: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[ProblemSummary], int]:
        problem_select = (
            "id,provider,external_id,slug,title,difficulty,external_url,"
            "problem_concepts(concepts(id,key,name,description))"
        )
        if concept_key:
            problem_select = (
                f"{problem_select},filter_pc:problem_concepts!inner(concepts!inner(key))"
            )
        params: dict[str, str] = {
            "select": problem_select,
            "order": "title.asc",
            "limit": str(limit),
            "offset": str(offset),
        }
        if difficulty:
            params["difficulty"] = f"eq.{difficulty.value}"
        if concept_key:
            params["filter_pc.concepts.key"] = f"eq.{concept_key}"
        if query:
            safe_q = query.replace(",", " ").strip()
            if safe_q:
                params["or"] = f"(title.ilike.*{safe_q}*,slug.ilike.*{safe_q}*)"

        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/problems",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()

            status_resp = await client.get(
                f"{self._rest_url}/user_problem_status",
                headers=self._user_headers(user),
                params={"user_id": f"eq.{user.user_id}", "select": "problem_id,status"},
            )
            self._raise_for_supabase(status_resp)
            status_map = {
                row["problem_id"]: ProblemStatus(row["status"]) for row in status_resp.json()
            }

        items: list[ProblemSummary] = []
        for row in rows:
            concepts = [
                ConceptSummary(**pc["concepts"])
                for pc in row.get("problem_concepts", [])
                if pc.get("concepts")
            ]
            items.append(
                ProblemSummary(
                    id=UUID(row["id"]),
                    provider=row["provider"],
                    external_id=row["external_id"],
                    slug=row["slug"],
                    title=row["title"],
                    difficulty=Difficulty(row["difficulty"]),
                    external_url=row.get("external_url"),
                    concepts=concepts,
                    user_status=status_map.get(row["id"], ProblemStatus.NEW),
                )
            )
        total = len(items)
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            try:
                total = int(content_range.split("/")[-1])
            except ValueError:
                total = len(items)
        return items, total

    async def get_problem(self, user: AuthenticatedUser, problem_id: UUID) -> ProblemDetail:
        detail_select = (
            "id,provider,external_id,slug,title,difficulty,external_url,metadata,"
            "problem_concepts(concepts(id,key,name,description))"
        )
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/problems",
                headers=self._user_headers(user),
                params={"id": f"eq.{problem_id}", "select": detail_select},
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if not rows:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found."
                )
            row = rows[0]

            st_resp = await client.get(
                f"{self._rest_url}/user_problem_status",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "problem_id": f"eq.{problem_id}",
                    "select": "status,first_attempted_at,last_attempted_at,mastered_at",
                },
            )
            self._raise_for_supabase(st_resp)
            st_rows = st_resp.json()

        st_row = st_rows[0] if st_rows else {}
        concepts = [
            ConceptSummary(**pc["concepts"])
            for pc in row.get("problem_concepts", [])
            if pc.get("concepts")
        ]
        return ProblemDetail(
            id=UUID(row["id"]),
            provider=row["provider"],
            external_id=row["external_id"],
            slug=row["slug"],
            title=row["title"],
            difficulty=Difficulty(row["difficulty"]),
            external_url=row.get("external_url"),
            metadata=row.get("metadata") or {},
            concepts=concepts,
            user_status=ProblemStatus(st_row["status"]) if st_row else ProblemStatus.NEW,
            first_attempted_at=st_row.get("first_attempted_at"),
            last_attempted_at=st_row.get("last_attempted_at"),
            mastered_at=st_row.get("mastered_at"),
        )

    async def resolve_or_create_problem(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        problem_slug: str | None,
        title: str | None,
        difficulty: Difficulty,
        provider: str,
    ) -> ProblemSummary:
        if problem_id:
            detail = await self.get_problem(user, problem_id)
            return ProblemSummary(**detail.model_dump())

        if not problem_slug:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Either problem_id or problem_slug is required.",
            )

        summary_select = "id,provider,external_id,slug,title,difficulty,external_url"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/problems",
                headers=self._user_headers(user),
                params={"slug": f"eq.{problem_slug}", "select": summary_select},
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            if rows:
                row = rows[0]
                return ProblemSummary(**row, concepts=[], user_status=ProblemStatus.NEW)

            # Upsert canonical problem record via server service role if unknown slug imported
            clean_title = title or problem_slug.replace("-", " ").title()
            upsert_resp = await client.post(
                f"{self._rest_url}/problems",
                headers=self._service_headers(
                    {"Prefer": "return=representation,resolution=merge-duplicates"}
                ),
                params={"on_conflict": "provider,external_id"},
                json={
                    "provider": provider,
                    "external_id": problem_slug,
                    "slug": problem_slug,
                    "title": clean_title,
                    "difficulty": difficulty.value,
                    "metadata": {"source": "import_resolved"},
                },
            )
            self._raise_for_supabase(upsert_resp)
            row = upsert_resp.json()[0]
            return ProblemSummary(**row, concepts=[], user_status=ProblemStatus.NEW)

    async def insert_submission_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        provider: str,
        external_submission_id: str | None,
        language: str,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
        ingestion_status: str,
        metadata: dict[str, Any],
    ) -> SubmissionResponse:
        async with self._client() as client:
            if external_submission_id:
                existing = await client.get(
                    f"{self._rest_url}/submissions",
                    headers=self._user_headers(user),
                    params={
                        "user_id": f"eq.{user.user_id}",
                        "provider": f"eq.{provider}",
                        "external_submission_id": f"eq.{external_submission_id}",
                        "select": "*",
                    },
                )
                self._raise_for_supabase(existing)
                existing_rows = existing.json()
                if existing_rows:
                    return SubmissionResponse(**existing_rows[0], deduplicated=True)

            resp = await client.post(
                f"{self._rest_url}/submissions",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json={
                    "user_id": str(user.user_id),
                    "problem_id": str(problem_id),
                    "provider": provider,
                    "external_submission_id": external_submission_id,
                    "language": language,
                    "outcome": outcome.value,
                    "submitted_at": submitted_at.astimezone(UTC).isoformat(),
                    "ingestion_status": ingestion_status,
                    "metadata": metadata,
                },
            )
            self._raise_for_supabase(resp)
            return SubmissionResponse(**resp.json()[0], deduplicated=False)

    async def list_submissions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[SubmissionResponse], int]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "order": "submitted_at.desc",
            "limit": str(limit),
            "offset": str(offset),
            "select": "*",
        }
        if problem_id:
            params["problem_id"] = f"eq.{problem_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/submissions",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
        items = [SubmissionResponse(**row) for row in rows]
        total = len(items)
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            try:
                total = int(content_range.split("/")[-1])
            except ValueError:
                total = len(items)
        return items, total

    async def update_problem_status_from_submission(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
    ) -> None:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/user_problem_status",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "problem_id": f"eq.{problem_id}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            current = rows[0] if rows else None

            # Invariant: Accepted advances Attempted/New -> Solved, NEVER Mastered.
            # Existing Mastered status is preserved until reflection/mastery engine evaluates it.
            next_status = _derive_problem_status(
                current_status=ProblemStatus(current["status"]) if current else ProblemStatus.NEW,
                outcome=outcome,
            )
            first_at = (
                current["first_attempted_at"]
                if current and current.get("first_attempted_at")
                else submitted_at.astimezone(UTC).isoformat()
            )

            upsert_resp = await client.post(
                f"{self._rest_url}/user_problem_status",
                headers=self._user_headers(user, {"Prefer": "resolution=merge-duplicates"}),
                params={"on_conflict": "user_id,problem_id"},
                json={
                    "user_id": str(user.user_id),
                    "problem_id": str(problem_id),
                    "status": next_status.value,
                    "first_attempted_at": first_at,
                    "last_attempted_at": submitted_at.astimezone(UTC).isoformat(),
                },
            )
            self._raise_for_supabase(upsert_resp)

    async def create_practice_event(
        self, user: AuthenticatedUser, payload: PracticeEventCreate
    ) -> PracticeEventResponse:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/practice_events",
                headers=self._user_headers(user, {"Prefer": "return=representation"}),
                json={
                    "user_id": str(user.user_id),
                    **payload.model_dump(mode="json"),
                },
            )
            self._raise_for_supabase(resp)
            return PracticeEventResponse(**resp.json()[0])

    async def list_practice_events(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[PracticeEventResponse], int]:
        params: dict[str, str] = {
            "user_id": f"eq.{user.user_id}",
            "order": "created_at.desc",
            "limit": str(limit),
            "offset": str(offset),
            "select": "*",
        }
        if problem_id:
            params["problem_id"] = f"eq.{problem_id}"
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/practice_events",
                headers=self._user_headers(user, {"Prefer": "count=exact"}),
                params=params,
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
        items = [PracticeEventResponse(**row) for row in rows]
        total = len(items)
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            try:
                total = int(content_range.split("/")[-1])
            except ValueError:
                total = len(items)
        return items, total

    async def get_sync_state(self, user: AuthenticatedUser, provider: str) -> dict[str, Any] | None:
        async with self._client() as client:
            resp = await client.get(
                f"{self._rest_url}/sync_state",
                headers=self._user_headers(user),
                params={
                    "user_id": f"eq.{user.user_id}",
                    "provider": f"eq.{provider}",
                    "select": "*",
                },
            )
            self._raise_for_supabase(resp)
            rows = resp.json()
            return rows[0] if rows else None

    async def upsert_sync_state(
        self,
        user: AuthenticatedUser,
        *,
        provider: str,
        cursor: str | None,
        status_value: str,
        last_error: str | None,
        last_synced_at: datetime | None,
    ) -> dict[str, Any]:
        async with self._client() as client:
            resp = await client.post(
                f"{self._rest_url}/sync_state",
                headers=self._user_headers(
                    user,
                    {"Prefer": "return=representation,resolution=merge-duplicates"},
                ),
                params={"on_conflict": "user_id,provider"},
                json={
                    "user_id": str(user.user_id),
                    "provider": provider,
                    "cursor": cursor,
                    "status": status_value,
                    "last_error": last_error,
                    "last_synced_at": (
                        last_synced_at.astimezone(UTC).isoformat() if last_synced_at else None
                    ),
                },
            )
            self._raise_for_supabase(resp)
            return resp.json()[0]


def _derive_problem_status(
    *, current_status: ProblemStatus, outcome: SubmissionOutcome
) -> ProblemStatus:
    """Separate Accepted from Mastered: Accepted sets Solved, never Mastered."""
    if current_status == ProblemStatus.MASTERED:
        return ProblemStatus.MASTERED
    if outcome == SubmissionOutcome.ACCEPTED:
        return ProblemStatus.SOLVED
    if current_status == ProblemStatus.SOLVED:
        return ProblemStatus.SOLVED
    return ProblemStatus.ATTEMPTED


@dataclass
class InMemoryStore:
    """Deterministic in-memory store for isolated unit and API contract tests."""

    profiles: dict[UUID, ProfileResponse] = field(default_factory=dict)
    concepts: dict[str, ConceptSummary] = field(default_factory=dict)
    problems: dict[UUID, ProblemDetail] = field(default_factory=dict)
    user_problem_status: dict[tuple[UUID, UUID], dict[str, Any]] = field(default_factory=dict)
    submissions: list[SubmissionResponse] = field(default_factory=list)
    practice_events: list[PracticeEventResponse] = field(default_factory=list)
    sync_states: dict[tuple[UUID, str], dict[str, Any]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.problems:
            c1 = ConceptSummary(id=uuid4(), key="arrays_hashing", name="Arrays & Hashing")
            c2 = ConceptSummary(id=uuid4(), key="sliding_window", name="Sliding Window")
            self.concepts[c1.key] = c1
            self.concepts[c2.key] = c2
            p1_id = UUID("00000000-0000-0000-0000-000000000101")
            p2_id = UUID("00000000-0000-0000-0000-000000000102")
            self.problems[p1_id] = ProblemDetail(
                id=p1_id,
                provider="leetcode",
                external_id="1",
                slug="two-sum",
                title="Two Sum",
                difficulty=Difficulty.EASY,
                external_url="https://leetcode.com/problems/two-sum/",
                concepts=[c1],
            )
            self.problems[p2_id] = ProblemDetail(
                id=p2_id,
                provider="leetcode",
                external_id="3",
                slug="longest-substring-without-repeating-characters",
                title="Longest Substring Without Repeating Characters",
                difficulty=Difficulty.MEDIUM,
                external_url="https://leetcode.com/problems/longest-substring-without-repeating-characters/",
                concepts=[c2],
            )

    async def get_or_create_profile(self, user: AuthenticatedUser) -> ProfileResponse:
        if user.user_id not in self.profiles:
            now = datetime.now(UTC)
            self.profiles[user.user_id] = ProfileResponse(
                user_id=user.user_id,
                display_name=None,
                timezone="UTC",
                daily_workload_limit=3,
                preferred_language=PreferredLanguage.CPP,
                created_at=now,
                updated_at=now,
            )
        return self.profiles[user.user_id]

    async def update_profile(
        self, user: AuthenticatedUser, patch: ProfileUpdate
    ) -> ProfileResponse:
        current = await self.get_or_create_profile(user)
        updated = current.model_copy(
            update={**patch.model_dump(exclude_none=True), "updated_at": datetime.now(UTC)}
        )
        self.profiles[user.user_id] = updated
        return updated

    async def list_problems(
        self,
        user: AuthenticatedUser,
        query: str | None,
        difficulty: Difficulty | None,
        concept_key: str | None,
        limit: int,
        offset: int,
    ) -> tuple[list[ProblemSummary], int]:
        filtered: list[ProblemSummary] = []
        q_lower = query.lower().strip() if query else None
        for prob in self.problems.values():
            if difficulty and prob.difficulty != difficulty:
                continue
            if concept_key and all(c.key != concept_key for c in prob.concepts):
                continue
            if q_lower and q_lower not in prob.title.lower() and q_lower not in prob.slug.lower():
                continue
            st = self.user_problem_status.get((user.user_id, prob.id), {})
            filtered.append(
                ProblemSummary(
                    id=prob.id,
                    provider=prob.provider,
                    external_id=prob.external_id,
                    slug=prob.slug,
                    title=prob.title,
                    difficulty=prob.difficulty,
                    external_url=prob.external_url,
                    concepts=prob.concepts,
                    user_status=ProblemStatus(st["status"]) if st else ProblemStatus.NEW,
                )
            )
        filtered.sort(key=lambda item: item.title)
        return filtered[offset : offset + limit], len(filtered)

    async def get_problem(self, user: AuthenticatedUser, problem_id: UUID) -> ProblemDetail:
        prob = self.problems.get(problem_id)
        if not prob:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")
        st = self.user_problem_status.get((user.user_id, problem_id), {})
        return prob.model_copy(
            update={
                "user_status": ProblemStatus(st["status"]) if st else ProblemStatus.NEW,
                "first_attempted_at": st.get("first_attempted_at"),
                "last_attempted_at": st.get("last_attempted_at"),
                "mastered_at": st.get("mastered_at"),
            }
        )

    async def resolve_or_create_problem(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        problem_slug: str | None,
        title: str | None,
        difficulty: Difficulty,
        provider: str,
    ) -> ProblemSummary:
        if problem_id:
            detail = await self.get_problem(user, problem_id)
            return ProblemSummary(**detail.model_dump())
        if not problem_slug:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Either problem_id or problem_slug is required.",
            )
        for prob in self.problems.values():
            if prob.slug == problem_slug:
                return ProblemSummary(**prob.model_dump())
        new_id = uuid4()
        new_prob = ProblemDetail(
            id=new_id,
            provider=provider,
            external_id=problem_slug,
            slug=problem_slug,
            title=title or problem_slug.replace("-", " ").title(),
            difficulty=difficulty,
        )
        self.problems[new_id] = new_prob
        return ProblemSummary(**new_prob.model_dump())

    async def insert_submission_idempotent(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        provider: str,
        external_submission_id: str | None,
        language: str,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
        ingestion_status: str,
        metadata: dict[str, Any],
    ) -> SubmissionResponse:
        if external_submission_id:
            for existing in self.submissions:
                if (
                    existing.user_id == user.user_id
                    and existing.provider == provider
                    and existing.external_submission_id == external_submission_id
                ):
                    return existing.model_copy(update={"deduplicated": True})

        created = SubmissionResponse(
            id=uuid4(),
            user_id=user.user_id,
            problem_id=problem_id,
            provider=provider,
            external_submission_id=external_submission_id,
            language=language,
            outcome=outcome,
            submitted_at=submitted_at.astimezone(UTC),
            ingestion_status=ingestion_status,
            metadata=metadata,
            created_at=datetime.now(UTC),
            deduplicated=False,
        )
        self.submissions.append(created)
        return created

    async def list_submissions(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[SubmissionResponse], int]:
        rows = [
            s
            for s in self.submissions
            if s.user_id == user.user_id and (problem_id is None or s.problem_id == problem_id)
        ]
        rows.sort(key=lambda s: s.submitted_at, reverse=True)
        return rows[offset : offset + limit], len(rows)

    async def update_problem_status_from_submission(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID,
        outcome: SubmissionOutcome,
        submitted_at: datetime,
    ) -> None:
        key = (user.user_id, problem_id)
        existing = self.user_problem_status.get(key)
        current_status = ProblemStatus(existing["status"]) if existing else ProblemStatus.NEW
        next_status = _derive_problem_status(current_status=current_status, outcome=outcome)
        self.user_problem_status[key] = {
            "status": next_status.value,
            "first_attempted_at": existing["first_attempted_at"] if existing else submitted_at,
            "last_attempted_at": submitted_at,
            "mastered_at": existing.get("mastered_at") if existing else None,
        }

    async def create_practice_event(
        self, user: AuthenticatedUser, payload: PracticeEventCreate
    ) -> PracticeEventResponse:
        if payload.problem_id not in self.problems:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found.")
        if payload.submission_id is not None and not any(
            s.id == payload.submission_id and s.user_id == user.user_id for s in self.submissions
        ):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found."
            )
        event = PracticeEventResponse(
            id=uuid4(),
            user_id=user.user_id,
            **payload.model_dump(),
            created_at=datetime.now(UTC),
        )
        self.practice_events.append(event)
        return event

    async def list_practice_events(
        self,
        user: AuthenticatedUser,
        *,
        problem_id: UUID | None,
        limit: int,
        offset: int,
    ) -> tuple[list[PracticeEventResponse], int]:
        rows = [
            e
            for e in self.practice_events
            if e.user_id == user.user_id and (problem_id is None or e.problem_id == problem_id)
        ]
        rows.sort(key=lambda e: e.created_at, reverse=True)
        return rows[offset : offset + limit], len(rows)

    async def get_sync_state(self, user: AuthenticatedUser, provider: str) -> dict[str, Any] | None:
        return self.sync_states.get((user.user_id, provider))

    async def upsert_sync_state(
        self,
        user: AuthenticatedUser,
        *,
        provider: str,
        cursor: str | None,
        status_value: str,
        last_error: str | None,
        last_synced_at: datetime | None,
    ) -> dict[str, Any]:
        state = {
            "user_id": str(user.user_id),
            "provider": provider,
            "cursor": cursor,
            "status": status_value,
            "last_error": last_error,
            "last_synced_at": last_synced_at,
        }
        self.sync_states[(user.user_id, provider)] = state
        return state
