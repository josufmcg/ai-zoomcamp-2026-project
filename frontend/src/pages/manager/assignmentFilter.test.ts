/** Assignment filter tests (backlog task 30). */

import { describe, expect, it } from "vitest";

import type { Assignment } from "../../types/assignment";
import {
  applyAssignmentFilters,
  emptyAssignmentFilters,
  isAssignmentFilterActive,
} from "./assignmentFilter";

/** Build a minimal assignment with the fields the filter reads. */
function makeAssignment(
  id: number,
  buildingId: number,
  overrides: Partial<Assignment> = {},
): Assignment {
  return {
    id,
    user_id: overrides.user_id ?? 1,
    unit_id: overrides.unit_id ?? id,
    ownership_type: overrides.ownership_type ?? "owner",
    user: overrides.user ?? {
      id: 1,
      email: "resident@efinges.test",
      full_name: null,
      role: "resident",
      is_active: true,
    },
    unit: overrides.unit ?? {
      id,
      building_id: buildingId,
      identifier: `A-${id}`,
      unit_type: "apartment",
      tags: [],
    },
  };
}

// Buildings 5 and 7 belong to communities 1 and 2 respectively.
const COMMUNITY_OF_BUILDING = new Map<number, number>([
  [5, 1],
  [7, 2],
]);

const ASSIGNMENTS: Assignment[] = [
  makeAssignment(1, 5),
  makeAssignment(2, 7),
  makeAssignment(3, 5),
];

describe("applyAssignmentFilters", () => {
  it("returns every assignment when no community is selected", () => {
    expect(
      applyAssignmentFilters(
        ASSIGNMENTS,
        emptyAssignmentFilters(),
        COMMUNITY_OF_BUILDING,
      ),
    ).toEqual(ASSIGNMENTS);
  });

  it("returns a new array so callers can sort it", () => {
    expect(
      applyAssignmentFilters(
        ASSIGNMENTS,
        emptyAssignmentFilters(),
        COMMUNITY_OF_BUILDING,
      ),
    ).not.toBe(ASSIGNMENTS);
  });

  it("keeps only the assignments in the selected community", () => {
    expect(
      applyAssignmentFilters(
        ASSIGNMENTS,
        { ...emptyAssignmentFilters(), communityId: 1 },
        COMMUNITY_OF_BUILDING,
      ).map((row) => row.id),
    ).toEqual([1, 3]);
  });

  it("drops an assignment whose building is unknown", () => {
    const orphan = [makeAssignment(9, 999)];

    expect(
      applyAssignmentFilters(
        orphan,
        { ...emptyAssignmentFilters(), communityId: 1 },
        COMMUNITY_OF_BUILDING,
      ),
    ).toEqual([]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(
      applyAssignmentFilters(
        ASSIGNMENTS,
        { ...emptyAssignmentFilters(), communityId: 42 },
        COMMUNITY_OF_BUILDING,
      ),
    ).toEqual([]);
  });
});

describe("isAssignmentFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isAssignmentFilterActive(emptyAssignmentFilters())).toBe(false);
  });

  it("is false for a whitespace-only search", () => {
    expect(
      isAssignmentFilterActive({ ...emptyAssignmentFilters(), query: "   " }),
    ).toBe(false);
  });

  it("is true as soon as one filter is set", () => {
    expect(
      isAssignmentFilterActive({ ...emptyAssignmentFilters(), ownership: "tenant" }),
    ).toBe(true);
    expect(
      isAssignmentFilterActive({ ...emptyAssignmentFilters(), communityId: 1 }),
    ).toBe(true);
  });
});
