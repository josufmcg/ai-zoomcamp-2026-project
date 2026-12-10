/**
 * Property filters for the administrator global overview (backlog task 35).
 *
 * The administrator reads the whole firm through `GET /communities`,
 * `GET /buildings`, and `GET /units`, so every filter is applied in memory while
 * the tree is assembled: no request is repeated per keystroke and the match
 * count stays consistent with the rows on screen.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { Building, Community, Unit, UnitType } from "../../types/property";

/** The filters the global overview offers. */
export interface OverviewFilters {
  /** Case-insensitive substring of the community name. */
  communityQuery: string;
  /** Case-insensitive substring of the building name. */
  buildingQuery: string;
  /** Case-insensitive substring of the unit identifier. */
  unitQuery: string;
  /** Restrict to one unit type, or `""` for every type. */
  unitType: UnitType | "";
  /** Restrict to units carrying one tag, or `null` for every tag. */
  tagId: number | null;
}

/** The filters with nothing selected, which match every property. */
export function emptyOverviewFilters(): OverviewFilters {
  return {
    communityQuery: "",
    buildingQuery: "",
    unitQuery: "",
    unitType: "",
    tagId: null,
  };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isOverviewFilterActive(filters: OverviewFilters): boolean {
  return (
    filters.communityQuery.trim() !== "" ||
    filters.buildingQuery.trim() !== "" ||
    filters.unitQuery.trim() !== "" ||
    filters.unitType !== "" ||
    filters.tagId !== null
  );
}

/** One building with the units that survived the filters. */
export interface FilteredBuilding {
  building: Building;
  units: Unit[];
}

/** One community with the buildings that survived the filters. */
export interface FilteredCommunity {
  community: Community;
  buildings: FilteredBuilding[];
}

/**
 * Assemble the filtered tree from the three flat lists.
 *
 * The filters combine with AND. A community is kept when its name matches and it
 * still has a matching building; a building is kept when its name matches and it
 * still has a matching unit. A unit-level filter (identifier, type, or tag)
 * therefore hides a building or community left with no matching unit, which is
 * what makes the tree readable rather than a list of empty branches.
 */
export function filterOverview(
  communities: Community[],
  buildings: Building[],
  units: Unit[],
  filters: OverviewFilters,
): FilteredCommunity[] {
  const communityQuery = filters.communityQuery.trim().toLowerCase();
  const buildingQuery = filters.buildingQuery.trim().toLowerCase();
  const unitQuery = filters.unitQuery.trim().toLowerCase();
  const filteringUnits =
    unitQuery !== "" || filters.unitType !== "" || filters.tagId !== null;
  const filteringBuildings = buildingQuery !== "";

  const buildingsByCommunity = new Map<number, Building[]>();
  for (const building of buildings) {
    const list = buildingsByCommunity.get(building.community_id) ?? [];
    list.push(building);
    buildingsByCommunity.set(building.community_id, list);
  }

  const unitsByBuilding = new Map<number, Unit[]>();
  for (const unit of units) {
    const list = unitsByBuilding.get(unit.building_id) ?? [];
    list.push(unit);
    unitsByBuilding.set(unit.building_id, list);
  }

  return communities.flatMap((community) => {
    if (!community.name.toLowerCase().includes(communityQuery)) {
      return [];
    }

    const matchingBuildings = (
      buildingsByCommunity.get(community.id) ?? []
    ).flatMap((building) => {
      if (!building.name.toLowerCase().includes(buildingQuery)) {
        return [];
      }
      const matchingUnits = (unitsByBuilding.get(building.id) ?? []).filter(
        (unit) =>
          unit.identifier.toLowerCase().includes(unitQuery) &&
          (filters.unitType === "" || unit.unit_type === filters.unitType) &&
          (filters.tagId === null ||
            unit.tags.some((tag) => tag.id === filters.tagId)),
      );
      if (filteringUnits && matchingUnits.length === 0) {
        return [];
      }
      return [{ building, units: matchingUnits }];
    });

    if ((filteringUnits || filteringBuildings) && matchingBuildings.length === 0) {
      return [];
    }
    return [{ community, buildings: matchingBuildings }];
  });
}

/** Count the units in a filtered tree, for the match count. */
export function countOverviewUnits(tree: FilteredCommunity[]): number {
  return tree.reduce(
    (total, entry) =>
      total +
      entry.buildings.reduce((sum, item) => sum + item.units.length, 0),
    0,
  );
}
