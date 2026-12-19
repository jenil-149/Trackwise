export const CATALOGUE_PAGE_SIZE = 25;
export const ALLOWED_PAGE_SIZES = [10, 25, 50] as const;

export interface CatalogueQueryState {
  q: string;
  difficulty: string;
  concept: string;
  status: string;
  page: number;
  limit: number;
  offset: number;
}

export function parseCatalogueSearchParams(params: {
  q?: string;
  difficulty?: string;
  concept?: string;
  status?: string;
  page?: string;
  limit?: string;
}): CatalogueQueryState {
  const q = params.q?.trim() ?? "";
  const difficulty = params.difficulty?.trim() ?? "";
  const concept = params.concept?.trim() ?? "";
  const status = params.status?.trim() ?? "";
  const rawLimit = Number.parseInt(params.limit ?? String(CATALOGUE_PAGE_SIZE), 10);
  const limit = ALLOWED_PAGE_SIZES.includes(rawLimit as (typeof ALLOWED_PAGE_SIZES)[number])
    ? rawLimit
    : CATALOGUE_PAGE_SIZE;
  const rawPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  return {
    q,
    difficulty,
    concept,
    status,
    page,
    limit,
    offset: (page - 1) * limit,
  };
}

export function buildProblemsApiQuery(state: CatalogueQueryState): string {
  const query = new URLSearchParams();
  if (state.q) query.set("q", state.q);
  if (state.difficulty) query.set("difficulty", state.difficulty);
  if (state.concept) query.set("concept", state.concept);
  if (state.status) query.set("status", state.status);
  query.set("limit", String(state.limit));
  query.set("offset", String(state.offset));
  return query.toString();
}

export function buildCatalogueHref(
  state: Pick<CatalogueQueryState, "q" | "difficulty" | "concept"> & {
    status?: string;
    limit?: number;
  },
  page: number,
): string {
  const query = new URLSearchParams();
  if (state.q) query.set("q", state.q);
  if (state.difficulty) query.set("difficulty", state.difficulty);
  if (state.concept) query.set("concept", state.concept);
  if (state.status) query.set("status", state.status);
  if (state.limit && state.limit !== CATALOGUE_PAGE_SIZE) query.set("limit", String(state.limit));
  if (page > 1) query.set("page", String(page));
  const serialized = query.toString();
  return serialized ? `/problems?${serialized}` : "/problems";
}
