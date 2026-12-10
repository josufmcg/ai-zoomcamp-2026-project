/**
 * Property filter for the resident "My properties" screen (backlog task 25).
 *
 * The list comes from `GET /auth/me/units`, which is already bounded by the
 * resident's own assignments, so every filter is applied in memory: no request
 * is repeated per keystroke and the match count stays consistent with the rows
 * on screen.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { MyUnit, OwnershipType, Tag, UnitType } from "../../types/property";

/** The filters the resident property list offers. */
export interface UnitFilters {
  /** Case-insensitive substring of the unit identifier. */
  query: string;
  /** Restrict to one unit type, or `""` for every type. */
  unitType: UnitType | "";
  /** Restrict to owned or rented units, or `""` for both. */
  ownership: OwnershipType | "";
  /** Restrict to units carrying one tag, or `null` for every tag. */
  tagId: number | null;
}

/** The filters with nothing selected, which match every unit. */
export function emptyUnitFilters(): UnitFilters {
  return { query: "", unitType: "", ownership: "", tagId: null };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isUnitFilterActive(filters: UnitFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.unitType !== "" ||
    filters.ownership !== "" ||
    filters.tagId !== null
  );
}

/**
 * Return the units matching every set filter.
 *
 * The filters combine with AND, and an unset filter is ignored, so an empty
 * filter set returns the list untouched (as a new array, so callers can sort it
 * without mutating the source).
 */
export function filterUnits(
  units: MyUnit[],
  filters: UnitFilters,
): MyUnit[] {
  const query = filters.query.trim().toLowerCase();
  return units.filter(
    (unit) =>
      (query === "" || unit.identifier.toLowerCase().includes(query)) &&
      (filters.unitType === "" || unit.unit_type === filters.unitType) &&
      (filters.ownership === "" ||
        unit.ownership_type === filters.ownership) &&
      (filters.tagId === null ||
        unit.tags.some((tag) => tag.id === filters.tagId)),
  );
}

/**
 * Return the distinct tags carried by `units`, sorted by name.
 *
 * The tag selector only offers labels that actually appear on the resident's
 * units, so picking one can never produce an empty list.
 */
export function tagsOfUnits(units: MyUnit[]): Tag[] {
  const byId = new Map<number, Tag>();
  for (const unit of units) {
    for (const tag of unit.tags) {
      byId.set(tag.id, tag);
    }
  }
  return [...byId.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}
