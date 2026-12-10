/** Incidence filter tests (backlog tasks 27 and 32). */

import { describe, expect, it } from "vitest";

import type { Incidence } from "../types/maintenance";
import {
  applyIncidenceFilters,
  emptyIncidenceFilters,
  INCIDENCE_SORTS,
  incidenceSortLabel,
  isIncidenceFilterActive,
  unitsOfIncidences,
} from "./incidenceFilter";

/** Build a minimal incidence with the fields the filter reads. */
function makeIncidence(
  id: number,
  overrides: Partial<Incidence> = {},
): Incidence {
  return {
    id,
    unit_id: overrides.unit_id ?? 10,
    unit_identifier: overrides.unit_identifier ?? "A-101",
    created_by_id: overrides.created_by_id ?? 1,
    created_by_email: overrides.created_by_email ?? "resident@efinges.test",
    title: overrides.title ?? `Incidence ${id}`,
    description: overrides.description ?? "Something is broken.",
    status: overrides.status ?? "submitted",
    created_at: overrides.created_at ?? "2026-01-01T10:00:00Z",
    comments: overrides.comments ?? [],
  };
}

const INCIDENCES: Incidence[] = [
  makeIncidence(1, {
    unit_id: 10,
    unit_identifier: "A-101",
    created_at: "2026-01-01T10:00:00Z",
  }),
  makeIncidence(2, {
    unit_id: 11,
    unit_identifier: "G-01",
    created_at: "2026-03-01T10:00:00Z",
  }),
  makeIncidence(3, {
    unit_id: 10,
    unit_identifier: "A-101",
    created_at: "2026-02-01T10:00:00Z",
  }),
];

describe("applyIncidenceFilters", () => {
  it("sorts newest first by default", () => {
    expect(
      applyIncidenceFilters(INCIDENCES, emptyIncidenceFilters()).map(
        (row) => row.id,
      ),
    ).toEqual([2, 3, 1]);
  });

  it("sorts oldest first when asked", () => {
    expect(
      applyIncidenceFilters(INCIDENCES, {
        ...emptyIncidenceFilters(),
        sort: "oldest",
      }).map((row) => row.id),
    ).toEqual([1, 3, 2]);
  });

  it("breaks a timestamp tie by id so the order is stable", () => {
    const tied = [
      makeIncidence(3, { created_at: "2026-01-01T10:00:00Z" }),
      makeIncidence(1, { created_at: "2026-01-01T10:00:00Z" }),
      makeIncidence(2, { created_at: "2026-01-01T10:00:00Z" }),
    ];

    expect(
      applyIncidenceFilters(tied, emptyIncidenceFilters()).map((row) => row.id),
    ).toEqual([3, 2, 1]);
    expect(
      applyIncidenceFilters(tied, {
        ...emptyIncidenceFilters(),
        sort: "oldest",
      }).map((row) => row.id),
    ).toEqual([1, 2, 3]);
  });

  it("keeps only the selected unit", () => {
    expect(
      applyIncidenceFilters(INCIDENCES, {
        ...emptyIncidenceFilters(),
        unitId: 10,
      }).map((row) => row.id),
    ).toEqual([3, 1]);
  });

  it("does not mutate the source list", () => {
    const original = INCIDENCES.map((row) => row.id);

    applyIncidenceFilters(INCIDENCES, emptyIncidenceFilters());

    expect(INCIDENCES.map((row) => row.id)).toEqual(original);
  });
});

describe("isIncidenceFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isIncidenceFilterActive(emptyIncidenceFilters())).toBe(false);
  });

  it("is false for a whitespace-only search", () => {
    expect(
      isIncidenceFilterActive({ ...emptyIncidenceFilters(), query: "  " }),
    ).toBe(false);
  });

  it("is true as soon as one filter or a non-default sort is set", () => {
    expect(
      isIncidenceFilterActive({ ...emptyIncidenceFilters(), status: "closed" }),
    ).toBe(true);
    expect(
      isIncidenceFilterActive({ ...emptyIncidenceFilters(), unitId: 10 }),
    ).toBe(true);
    expect(
      isIncidenceFilterActive({ ...emptyIncidenceFilters(), createdFrom: "2026-01-01" }),
    ).toBe(true);
    expect(
      isIncidenceFilterActive({ ...emptyIncidenceFilters(), sort: "oldest" }),
    ).toBe(true);
  });
});

describe("unitsOfIncidences", () => {
  it("returns the distinct units sorted by identifier", () => {
    expect(unitsOfIncidences(INCIDENCES)).toEqual([
      { id: 10, identifier: "A-101" },
      { id: 11, identifier: "G-01" },
    ]);
  });

  it("returns nothing for an empty list", () => {
    expect(unitsOfIncidences([])).toEqual([]);
  });
});

describe("incidence sort metadata", () => {
  it("offers both orders", () => {
    expect(INCIDENCE_SORTS).toEqual(["newest", "oldest"]);
  });

  it("labels each order", () => {
    expect(incidenceSortLabel("newest")).toBe("Newest first");
    expect(incidenceSortLabel("oldest")).toBe("Oldest first");
  });
});
