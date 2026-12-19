import { describe, expect, it } from "vitest";
import {
  buildCatalogueHref,
  buildProblemsApiQuery,
  CATALOGUE_PAGE_SIZE,
  parseCatalogueSearchParams,
} from "@/lib/catalogue";

describe("catalogue query and pagination helpers", () => {
  it("parses concept, difficulty, status, search query, and computes bounded offset", () => {
    const state = parseCatalogueSearchParams({
      q: " two ",
      difficulty: "Easy",
      concept: "arrays_hashing",
      status: "Attempted",
      page: "3",
      limit: "50",
    });

    expect(state).toEqual({
      q: "two",
      difficulty: "Easy",
      concept: "arrays_hashing",
      status: "Attempted",
      page: 3,
      limit: 50,
      offset: 100,
    });

    expect(buildProblemsApiQuery(state)).toBe(
      "q=two&difficulty=Easy&concept=arrays_hashing&status=Attempted&limit=50&offset=100",
    );
  });

  it("defaults invalid page and limit params cleanly and preserves filters in links", () => {
    const state = parseCatalogueSearchParams({ concept: "graphs", page: "-4", limit: "99" });
    expect(state.page).toBe(1);
    expect(state.limit).toBe(CATALOGUE_PAGE_SIZE);
    expect(state.offset).toBe(0);

    expect(buildCatalogueHref(state, 1)).toBe("/problems?concept=graphs");
    expect(buildCatalogueHref(state, 2)).toBe("/problems?concept=graphs&page=2");
  });
});
