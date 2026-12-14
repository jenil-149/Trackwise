import { describe, expect, it } from "vitest";
import {
  buildCatalogueHref,
  buildProblemsApiQuery,
  CATALOGUE_PAGE_SIZE,
  parseCatalogueSearchParams,
} from "@/lib/catalogue";

describe("catalogue query and pagination helpers", () => {
  it("parses concept, difficulty, search query, and computes bounded offset", () => {
    const state = parseCatalogueSearchParams({
      q: " two ",
      difficulty: "Easy",
      concept: "arrays_hashing",
      page: "3",
    });

    expect(state).toEqual({
      q: "two",
      difficulty: "Easy",
      concept: "arrays_hashing",
      page: 3,
      limit: CATALOGUE_PAGE_SIZE,
      offset: 2 * CATALOGUE_PAGE_SIZE,
    });

    expect(buildProblemsApiQuery(state)).toBe(
      `q=two&difficulty=Easy&concept=arrays_hashing&limit=${CATALOGUE_PAGE_SIZE}&offset=${2 * CATALOGUE_PAGE_SIZE}`,
    );
  });

  it("defaults invalid page params to page 1 and preserves filters in pagination links", () => {
    const state = parseCatalogueSearchParams({ concept: "graphs", page: "-4" });
    expect(state.page).toBe(1);
    expect(state.offset).toBe(0);

    expect(buildCatalogueHref(state, 1)).toBe("/problems?concept=graphs");
    expect(buildCatalogueHref(state, 2)).toBe("/problems?concept=graphs&page=2");
  });
});
