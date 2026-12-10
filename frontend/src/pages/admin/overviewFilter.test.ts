/** Global overview filter tests (backlog task 35). */

import { describe, expect, it } from "vitest";

import type { Building, Community, Unit } from "../../types/property";
import {
  countOverviewUnits,
  emptyOverviewFilters,
  filterOverview,
  isOverviewFilterActive,
} from "./overviewFilter";

const COMMUNITIES: Community[] = [
  { id: 1, name: "Riverside" },
  { id: 2, name: "Lakeside" },
];

const BUILDINGS: Building[] = [
  { id: 5, community_id: 1, name: "Block A", tags: [] },
  { id: 7, community_id: 2, name: "Block B", tags: [] },
];

const UNITS: Unit[] = [
  {
    id: 10,
    building_id: 5,
    identifier: "A-101",
    unit_type: "apartment",
    tags: [{ id: 9, name: "Downtown" }],
  },
  { id: 11, building_id: 5, identifier: "G-01", unit_type: "garage", tags: [] },
  {
    id: 12,
    building_id: 7,
    identifier: "S-01",
    unit_type: "storage",
    tags: [{ id: 9, name: "Downtown" }],
  },
];

/** The community ids present in a filtered tree. */
function communityIds(tree: ReturnType<typeof filterOverview>): number[] {
  return tree.map((entry) => entry.community.id);
}

/** The unit ids present in a filtered tree. */
function unitIds(tree: ReturnType<typeof filterOverview>): number[] {
  return tree.flatMap((entry) =>
    entry.buildings.flatMap((item) => item.units.map((unit) => unit.id)),
  );
}

describe("filterOverview", () => {
  it("returns the whole tree when no filter is set", () => {
    const tree = filterOverview(
      COMMUNITIES,
      BUILDINGS,
      UNITS,
      emptyOverviewFilters(),
    );

    expect(communityIds(tree)).toEqual([1, 2]);
    expect(unitIds(tree)).toEqual([10, 11, 12]);
  });

  it("filters communities by a case-insensitive name", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      communityQuery: "lake",
    });

    expect(communityIds(tree)).toEqual([2]);
  });

  it("filters buildings by a case-insensitive name", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      buildingQuery: "block b",
    });

    expect(communityIds(tree)).toEqual([2]);
    expect(unitIds(tree)).toEqual([12]);
  });

  it("filters units by a case-insensitive identifier", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      unitQuery: "g-0",
    });

    expect(unitIds(tree)).toEqual([11]);
    // Riverside keeps only the garage, so Lakeside has no match and is hidden.
    expect(communityIds(tree)).toEqual([1]);
  });

  it("filters units by type", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      unitType: "storage",
    });

    expect(unitIds(tree)).toEqual([12]);
    expect(communityIds(tree)).toEqual([2]);
  });

  it("filters units by tag", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      tagId: 9,
    });

    expect(unitIds(tree)).toEqual([10, 12]);
    expect(communityIds(tree)).toEqual([1, 2]);
  });

  it("combines every filter with AND", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      communityQuery: "river",
      buildingQuery: "block a",
      unitQuery: "a-1",
      unitType: "apartment",
      tagId: 9,
    });

    expect(unitIds(tree)).toEqual([10]);
  });

  it("hides a community left with no matching building", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      buildingQuery: "block a",
    });

    expect(communityIds(tree)).toEqual([1]);
  });

  it("returns an empty tree when nothing matches", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      unitQuery: "zzz",
    });

    expect(tree).toEqual([]);
  });
});

describe("countOverviewUnits", () => {
  it("counts every unit in the tree", () => {
    const tree = filterOverview(
      COMMUNITIES,
      BUILDINGS,
      UNITS,
      emptyOverviewFilters(),
    );

    expect(countOverviewUnits(tree)).toBe(3);
  });

  it("counts only the units that survived the filters", () => {
    const tree = filterOverview(COMMUNITIES, BUILDINGS, UNITS, {
      ...emptyOverviewFilters(),
      tagId: 9,
    });

    expect(countOverviewUnits(tree)).toBe(2);
  });

  it("reports zero for an empty tree", () => {
    expect(countOverviewUnits([])).toBe(0);
  });
});

describe("isOverviewFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isOverviewFilterActive(emptyOverviewFilters())).toBe(false);
  });

  it("is false for whitespace-only searches", () => {
    expect(
      isOverviewFilterActive({
        ...emptyOverviewFilters(),
        communityQuery: "  ",
        unitQuery: " ",
      }),
    ).toBe(false);
  });

  it("is true as soon as one filter is set", () => {
    expect(
      isOverviewFilterActive({ ...emptyOverviewFilters(), unitType: "garage" }),
    ).toBe(true);
    expect(
      isOverviewFilterActive({ ...emptyOverviewFilters(), tagId: 9 }),
    ).toBe(true);
  });
});
