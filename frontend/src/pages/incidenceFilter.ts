/**
 * Incidence filters for the resident and manager screens (backlog tasks 27 and 32).
 *
 * The status, text, and creation-date filters travel to `GET /incidences` as
 * query parameters, so the server narrows the list before it is sent. The unit
 * selector and the sort order are applied in memory: the unit list is small and
 * the order is a presentation choice, so neither needs a round trip.
 *
 * Both roles share this module because the filter set is identical; only the
 * scope of the list differs, and that is decided by the backend.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { Incidence, IncidenceStatus } from "../types/maintenance";

/** The orders the incidence list can be sorted in. */
export type IncidenceSort = "newest" | "oldest";

/** Every sort order, in the order the selector offers them. */
export const INCIDENCE_SORTS: readonly IncidenceSort[] = ["newest", "oldest"];

/** Human-readable label for a sort order. */
export function incidenceSortLabel(sort: IncidenceSort): string {
  switch (sort) {
    case "newest":
      return "Newest first";
    case "oldest":
      return "Oldest first";
  }
}

/** The filters the incidence list sends to the API, plus the in-memory ones. */
export interface IncidenceFilters {
  /** Case-insensitive substring of the title or the description. */
  query: string;
  /** Restrict to one lifecycle stage, or `""` for every stage. */
  status: IncidenceStatus | "";
  /** Restrict to one unit, or `null` for every unit. */
  unitId: number | null;
  /** Inclusive lower bound on the creation day (`YYYY-MM-DD`), or `""`. */
  createdFrom: string;
  /** Inclusive upper bound on the creation day (`YYYY-MM-DD`), or `""`. */
  createdTo: string;
  /** The order the visible rows are shown in. */
  sort: IncidenceSort;
}

/** The filters with nothing selected, which match every incidence. */
export function emptyIncidenceFilters(): IncidenceFilters {
  return {
    query: "",
    status: "",
    unitId: null,
    createdFrom: "",
    createdTo: "",
    sort: "newest",
  };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isIncidenceFilterActive(filters: IncidenceFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.status !== "" ||
    filters.unitId !== null ||
    filters.createdFrom !== "" ||
    filters.createdTo !== "" ||
    filters.sort !== "newest"
  );
}

/**
 * Return the incidences matching the in-memory filters, in the requested order.
 *
 * Only the unit selector and the sort are applied here; the status, text, and
 * date filters were already applied by the server. The result is a new array,
 * so the caller can render it without mutating the fetched list.
 */
export function applyIncidenceFilters(
  incidences: Incidence[],
  filters: IncidenceFilters,
): Incidence[] {
  const selected =
    filters.unitId === null
      ? [...incidences]
      : incidences.filter((incidence) => incidence.unit_id === filters.unitId);

  selected.sort((left, right) => {
    const difference =
      new Date(right.created_at).getTime() - new Date(left.created_at).getTime();
    if (difference !== 0) {
      return filters.sort === "newest" ? difference : -difference;
    }
    // Break a timestamp tie by id so the order never flickers between renders.
    return filters.sort === "newest" ? right.id - left.id : left.id - right.id;
  });
  return selected;
}

/**
 * Return the distinct units that appear in `incidences`, sorted by identifier.
 *
 * The unit selector only offers units that actually have incidences, so picking
 * one can never produce an empty list.
 */
export function unitsOfIncidences(
  incidences: Incidence[],
): { id: number; identifier: string }[] {
  const byId = new Map<number, string>();
  for (const incidence of incidences) {
    byId.set(incidence.unit_id, incidence.unit_identifier);
  }
  return [...byId.entries()]
    .map(([id, identifier]) => ({ id, identifier }))
    .sort((left, right) => left.identifier.localeCompare(right.identifier));
}
