/** Property filter tests (backlog task 25). */

import { describe, expect, it } from "vitest";

import type { MyUnit } from "../../types/property";
import {
  emptyUnitFilters,
  filterUnits,
  isUnitFilterActive,
  tagsOfUnits,
} from "./unitFilter";

/** Build a minimal unit with the fields the filter reads. */
function makeUnit(
  id: number,
  overrides: Partial<MyUnit> = {},
): MyUnit {
  return {
    id,
    building_id: overrides.building_id ?? 5,
    identifier: overrides.identifier ?? `A-${id}`,
    unit_type: overrides.unit_type ?? "apartment",
    tags: overrides.tags ?? [],
    ownership_type: overrides.ownership_type ?? "owner",
  };
}

const UNITS: MyUnit[] = [
  makeUnit(1, { identifier: "A-101", unit_type: "apartment", ownership_type: "owner" }),
  makeUnit(2, {
    identifier: "G-01",
    unit_type: "garage",
    ownership_type: "tenant",
    tags: [{ id: 9, name: "Downtown" }],
  }),
  makeUnit(3, {
    identifier: "S-01",
    unit_type: "storage",
    ownership_type: "owner",
    tags: [
      { id: 9, name: "Downtown" },
      { id: 4, name: "Block A" },
    ],
  }),
];

describe("filterUnits", () => {
  it("returns every unit when no filter is set", () => {
    expect(filterUnits(UNITS, emptyUnitFilters())).toEqual(UNITS);
  });

  it("returns a new array so callers can sort it", () => {
    expect(filterUnits(UNITS, emptyUnitFilters())).not.toBe(UNITS);
  });

  it("matches the identifier case-insensitively", () => {
    expect(
      filterUnits(UNITS, { ...emptyUnitFilters(), query: "g-0" }).map(
        (unit) => unit.id,
      ),
    ).toEqual([2]);
  });

  it("ignores surrounding whitespace in the search", () => {
    expect(
      filterUnits(UNITS, { ...emptyUnitFilters(), query: "  a-1  " }).map(
        (unit) => unit.id,
      ),
    ).toEqual([1]);
  });

  it("keeps only the selected unit type", () => {
    expect(
      filterUnits(UNITS, { ...emptyUnitFilters(), unitType: "garage" }).map(
        (unit) => unit.id,
      ),
    ).toEqual([2]);
  });

  it("keeps only the selected ownership", () => {
    expect(
      filterUnits(UNITS, { ...emptyUnitFilters(), ownership: "tenant" }).map(
        (unit) => unit.id,
      ),
    ).toEqual([2]);
  });

  it("keeps only the units carrying the selected tag", () => {
    expect(
      filterUnits(UNITS, { ...emptyUnitFilters(), tagId: 9 }).map(
        (unit) => unit.id,
      ),
    ).toEqual([2, 3]);
  });

  it("combines every filter with AND", () => {
    expect(
      filterUnits(UNITS, {
        query: "s-",
        unitType: "storage",
        ownership: "owner",
        tagId: 4,
      }).map((unit) => unit.id),
    ).toEqual([3]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filterUnits(UNITS, { ...emptyUnitFilters(), query: "zzz" })).toEqual(
      [],
    );
  });
});

describe("isUnitFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isUnitFilterActive(emptyUnitFilters())).toBe(false);
  });

  it("is false for a whitespace-only search", () => {
    expect(isUnitFilterActive({ ...emptyUnitFilters(), query: "   " })).toBe(
      false,
    );
  });

  it("is true as soon as one filter is set", () => {
    expect(isUnitFilterActive({ ...emptyUnitFilters(), tagId: 9 })).toBe(true);
    expect(
      isUnitFilterActive({ ...emptyUnitFilters(), ownership: "tenant" }),
    ).toBe(true);
  });
});

describe("tagsOfUnits", () => {
  it("returns the distinct tags sorted by name", () => {
    expect(tagsOfUnits(UNITS)).toEqual([
      { id: 4, name: "Block A" },
      { id: 9, name: "Downtown" },
    ]);
  });

  it("returns nothing when no unit carries a tag", () => {
    expect(tagsOfUnits([makeUnit(1)])).toEqual([]);
  });
});
