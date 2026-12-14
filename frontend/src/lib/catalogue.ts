export const CATALOGUE_PAGE_SIZE = 25;

export interface CatalogueQueryState {
  q: string;
  difficulty: string;
  concept: string;
  page: number;
  limit: number;
  offset: number;
}

export function parseCatalogueSearchParams(params: {
  q?: string;
  difficulty?: string;
  concept?: string;
  page?: string;
}): CatalogueQueryState {
  const q = params.q?.trim() ?? "";
  const difficulty = params.difficulty?.trim() ?? "";
  const concept = params.concept?.trim() ?? "";
  const rawPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  return {
    q,
    difficulty,
    concept,
    page,
    limit: CATALOGUE_PAGE_SIZE,
    offset: (page - 1) * CATALOGUE_PAGE_SIZE,
  };
}

export function buildProblemsApiQuery(state: CatalogueQueryState): string {
  const query = new URLSearchParams();
  if (state.q) query.set("q", state.q);
  if (state.difficulty) query.set("difficulty", state.difficulty);
  if (state.concept) query.set("concept", state.concept);
  query.set("limit", String(state.limit));
  query.set("offset", String(state.offset));
  return query.toString();
}

export function buildCatalogueHref(
  state: Pick<CatalogueQueryState, "q" | "difficulty" | "concept">,
  page: number,
): string {
  const query = new URLSearchParams();
  if (state.q) query.set("q", state.q);
  if (state.difficulty) query.set("difficulty", state.difficulty);
  if (state.concept) query.set("concept", state.concept);
  if (page > 1) query.set("page", String(page));
  const serialized = query.toString();
  return serialized ? `/problems?${serialized}` : "/problems";
}
