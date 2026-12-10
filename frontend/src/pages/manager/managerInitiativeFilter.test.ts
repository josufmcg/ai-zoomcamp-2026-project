/** Manager initiative filter tests (backlog task 33). */

import { describe, expect, it } from "vitest";

import type { Initiative } from "../../types/governance";
import {
  applyManagerInitiativeFilters,
  emptyManagerInitiativeFilters,
  INITIATIVE_STATES,
  initiativeStateLabel,
  isManagerInitiativeFilterActive,
} from "./managerInitiativeFilter";

/** Build a minimal initiative with the scope the filter reads. */
function makeInitiative(
  id: number,
  scope: Partial<Initiative["scope"]> = {},
): Initiative {
  return {
    id,
    title: `Initiative ${id}`,
    description: "A community vote.",
    opens_at: "2026-01-01",
    closes_at: "2026-12-31",
    is_open: true,
    scope: {
      community_ids: scope.community_ids ?? [],
      building_ids: scope.building_ids ?? [],
      unit_types: scope.unit_types ?? [],
      tag_ids: scope.tag_ids ?? [],
    },
    created_by_id: 2,
    options: [],
  };
}

const INITIATIVES: Initiative[] = [
  makeInitiative(1, { community_ids: [1] }),
  makeInitiative(2, { community_ids: [2] }),
  makeInitiative(3, { unit_types: ["garage"] }),
  makeInitiative(4),
];

describe("applyManagerInitiativeFilters", () => {
  it("returns every initiative when no scope is selected", () => {
    expect(
      applyManagerInitiativeFilters(
        INITIATIVES,
        emptyManagerInitiativeFilters(),
      ),
    ).toEqual(INITIATIVES);
  });

  it("returns a new array so callers can sort it", () => {
    expect(
      applyManagerInitiativeFilters(
        INITIATIVES,
        emptyManagerInitiativeFilters(),
      ),
    ).not.toBe(INITIATIVES);
  });

  it("keeps the initiatives whose scope names the community", () => {
    expect(
      applyManagerInitiativeFilters(INITIATIVES, {
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "community", value: 1 },
      }).map((row) => row.id),
    ).toEqual([1, 4]);
  });

  it("keeps the initiatives whose scope names the unit type", () => {
    expect(
      applyManagerInitiativeFilters(INITIATIVES, {
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "unit_type", value: "garage" },
      }).map((row) => row.id),
    ).toEqual([3, 4]);
  });

  it("treats an entirely empty scope as matching every value", () => {
    // Initiative 4 has no scope at all, so it is eligible for every unit and
    // must survive any scope filter.
    expect(
      applyManagerInitiativeFilters(INITIATIVES, {
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "tag", value: 9 },
      }).map((row) => row.id),
    ).toEqual([4]);
  });

  it("does not match a key that is empty while another key is set", () => {
    // Initiative 1 is restricted to community 1 and says nothing about tags;
    // that silence must not be read as "matches every tag".
    expect(
      applyManagerInitiativeFilters(INITIATIVES, {
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "tag", value: 9 },
      }).map((row) => row.id),
    ).not.toContain(1);
  });

  it("returns only the every-unit initiative when nothing else matches", () => {
    // Building 99 is in no scope, so only the empty-scope initiative (which is
    // eligible for every unit) survives.
    expect(
      applyManagerInitiativeFilters(INITIATIVES, {
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "building", value: 99 },
      }).map((row) => row.id),
    ).toEqual([4]);
  });

  it("returns an empty list when no initiative is eligible at all", () => {
    const restricted = INITIATIVES.filter((row) => row.id !== 4);

    expect(
      applyManagerInitiativeFilters(restricted, {
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "building", value: 99 },
      }),
    ).toEqual([]);
  });
});

describe("isManagerInitiativeFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isManagerInitiativeFilterActive(emptyManagerInitiativeFilters())).toBe(
      false,
    );
  });

  it("is false for a whitespace-only search", () => {
    expect(
      isManagerInitiativeFilterActive({
        ...emptyManagerInitiativeFilters(),
        query: "  ",
      }),
    ).toBe(false);
  });

  it("is true as soon as one filter is set", () => {
    expect(
      isManagerInitiativeFilterActive({
        ...emptyManagerInitiativeFilters(),
        state: "open",
      }),
    ).toBe(true);
    expect(
      isManagerInitiativeFilterActive({
        ...emptyManagerInitiativeFilters(),
        scope: { kind: "community", value: 1 },
      }),
    ).toBe(true);
  });
});

describe("initiative state metadata", () => {
  it("offers every state", () => {
    expect(INITIATIVE_STATES).toEqual(["all", "open", "closed"]);
  });

  it("labels each state", () => {
    expect(initiativeStateLabel("all")).toBe("All states");
    expect(initiativeStateLabel("open")).toBe("Open");
    expect(initiativeStateLabel("closed")).toBe("Closed");
  });
});
