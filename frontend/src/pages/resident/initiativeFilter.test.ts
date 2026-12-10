/** Initiative filter tests (backlog task 28). */

import { describe, expect, it } from "vitest";

import type { Initiative } from "../../types/governance";
import {
  applyInitiativeFilters,
  CLOSING_WINDOWS,
  closingWindowLabel,
  emptyInitiativeFilters,
  INITIATIVE_SORTS,
  initiativeSortLabel,
  isInitiativeFilterActive,
} from "./initiativeFilter";

/** Build a minimal initiative with the fields the filter reads. */
function makeInitiative(
  id: number,
  overrides: Partial<Initiative> = {},
): Initiative {
  return {
    id,
    title: overrides.title ?? `Initiative ${id}`,
    description: overrides.description ?? "A community vote.",
    opens_at: overrides.opens_at ?? "2026-01-01",
    closes_at: overrides.closes_at ?? "2026-12-31",
    is_open: overrides.is_open ?? true,
    scope: overrides.scope ?? {
      community_ids: [],
      building_ids: [],
      unit_types: [],
      tag_ids: [],
    },
    created_by_id: overrides.created_by_id ?? 2,
    options: overrides.options ?? [],
  };
}

// A fixed "today" so the closing window is deterministic.
const TODAY = new Date("2026-06-01T12:00:00Z");

const INITIATIVES: Initiative[] = [
  makeInitiative(1, { closes_at: "2026-06-03" }),
  makeInitiative(2, { closes_at: "2026-06-20" }),
  makeInitiative(3, { closes_at: "2026-08-01" }),
];

describe("applyInitiativeFilters", () => {
  it("sorts by soonest close date by default", () => {
    expect(
      applyInitiativeFilters(INITIATIVES, emptyInitiativeFilters(), TODAY).map(
        (row) => row.id,
      ),
    ).toEqual([1, 2, 3]);
  });

  it("sorts by latest close date when asked", () => {
    expect(
      applyInitiativeFilters(
        INITIATIVES,
        { ...emptyInitiativeFilters(), sort: "closing_latest" },
        TODAY,
      ).map((row) => row.id),
    ).toEqual([3, 2, 1]);
  });

  it("breaks a close-date tie by id so the order is stable", () => {
    const tied = [
      makeInitiative(3, { closes_at: "2026-06-10" }),
      makeInitiative(1, { closes_at: "2026-06-10" }),
      makeInitiative(2, { closes_at: "2026-06-10" }),
    ];

    expect(
      applyInitiativeFilters(tied, emptyInitiativeFilters(), TODAY).map(
        (row) => row.id,
      ),
    ).toEqual([1, 2, 3]);
    expect(
      applyInitiativeFilters(
        tied,
        { ...emptyInitiativeFilters(), sort: "closing_latest" },
        TODAY,
      ).map((row) => row.id),
    ).toEqual([3, 2, 1]);
  });

  it("keeps only the initiatives closing within a week", () => {
    expect(
      applyInitiativeFilters(
        INITIATIVES,
        { ...emptyInitiativeFilters(), closing: "week" },
        TODAY,
      ).map((row) => row.id),
    ).toEqual([1]);
  });

  it("keeps only the initiatives closing within a month", () => {
    expect(
      applyInitiativeFilters(
        INITIATIVES,
        { ...emptyInitiativeFilters(), closing: "month" },
        TODAY,
      ).map((row) => row.id),
    ).toEqual([1, 2]);
  });

  it("includes an initiative that closes today", () => {
    const today = [makeInitiative(1, { closes_at: "2026-06-01" })];

    expect(
      applyInitiativeFilters(
        today,
        { ...emptyInitiativeFilters(), closing: "week" },
        TODAY,
      ).map((row) => row.id),
    ).toEqual([1]);
  });

  it("excludes an initiative that has already closed", () => {
    const past = [makeInitiative(1, { closes_at: "2026-05-31" })];

    expect(
      applyInitiativeFilters(
        past,
        { ...emptyInitiativeFilters(), closing: "month" },
        TODAY,
      ),
    ).toEqual([]);
  });

  it("does not mutate the source list", () => {
    const original = INITIATIVES.map((row) => row.id);

    applyInitiativeFilters(INITIATIVES, emptyInitiativeFilters(), TODAY);

    expect(INITIATIVES.map((row) => row.id)).toEqual(original);
  });
});

describe("isInitiativeFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isInitiativeFilterActive(emptyInitiativeFilters())).toBe(false);
  });

  it("is false for a whitespace-only search", () => {
    expect(
      isInitiativeFilterActive({ ...emptyInitiativeFilters(), query: "  " }),
    ).toBe(false);
  });

  it("is true as soon as one filter or a non-default sort is set", () => {
    expect(
      isInitiativeFilterActive({ ...emptyInitiativeFilters(), closing: "week" }),
    ).toBe(true);
    expect(
      isInitiativeFilterActive({
        ...emptyInitiativeFilters(),
        sort: "closing_latest",
      }),
    ).toBe(true);
  });
});

describe("initiative filter metadata", () => {
  it("offers every closing window", () => {
    expect(CLOSING_WINDOWS).toEqual(["any", "week", "month"]);
  });

  it("labels each closing window", () => {
    expect(closingWindowLabel("any")).toBe("Any closing date");
    expect(closingWindowLabel("week")).toBe("Closing within a week");
    expect(closingWindowLabel("month")).toBe("Closing within a month");
  });

  it("offers both sort orders", () => {
    expect(INITIATIVE_SORTS).toEqual(["closing_soonest", "closing_latest"]);
  });

  it("labels each sort order", () => {
    expect(initiativeSortLabel("closing_soonest")).toBe("Closing soonest");
    expect(initiativeSortLabel("closing_latest")).toBe("Closing latest");
  });
});
