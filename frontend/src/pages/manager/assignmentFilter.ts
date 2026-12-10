/**
 * Assignment filters for the manager screen (backlog task 30).
 *
 * The text search and the ownership filter travel to `GET /assignments` as
 * query parameters, so the server narrows the list before it is sent. The
 * community selector is applied in memory: an assignment embeds its unit, which
 * carries a `building_id` but no community, so the caller passes the
 * building-to-community map it already has from `GET /buildings`.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { Assignment } from "../../types/assignment";
import type { OwnershipType } from "../../types/property";

/** The filters the manager assignment list offers. */
export interface AssignmentFilters {
  /** Case-insensitive substring of the resident email or the unit identifier. */
  query: string;
  /** Restrict to owned or rented units, or `""` for both. */
  ownership: OwnershipType | "";
  /** Restrict to one community, or `null` for every community. */
  communityId: number | null;
}

/** The filters with nothing selected, which match every assignment. */
export function emptyAssignmentFilters(): AssignmentFilters {
  return { query: "", ownership: "", communityId: null };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isAssignmentFilterActive(filters: AssignmentFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.ownership !== "" ||
    filters.communityId !== null
  );
}

/**
 * Return the assignments matching the in-memory filters.
 *
 * Only the community selector is applied here; the text and ownership filters
 * were already applied by the server. `communityOfBuilding` maps a building id
 * to its community id, so an assignment is kept when its unit's building
 * belongs to the selected community. The result is a new array, so the caller
 * can render it without mutating the fetched list.
 */
export function applyAssignmentFilters(
  assignments: Assignment[],
  filters: AssignmentFilters,
  communityOfBuilding: ReadonlyMap<number, number>,
): Assignment[] {
  if (filters.communityId === null) {
    return [...assignments];
  }
  return assignments.filter(
    (assignment) =>
      communityOfBuilding.get(assignment.unit.building_id) ===
      filters.communityId,
  );
}
