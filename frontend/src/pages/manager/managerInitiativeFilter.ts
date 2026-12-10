/**
 * Initiative filters for the manager screen (backlog task 33).
 *
 * The state and text filters travel to `GET /initiatives` as query parameters,
 * so the server narrows the list before it is sent. The scope filter is applied
 * in memory against each initiative's stored scope, because the endpoint has no
 * scope parameter and the manager's initiative list is bounded by their own
 * communities.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { Initiative, InitiativeScope } from "../../types/governance";
import type { UnitType } from "../../types/property";

/** The state filter the manager initiative list offers. */
export type InitiativeState = "all" | "open" | "closed";

/** Every state, in the order the selector offers them. */
export const INITIATIVE_STATES: readonly InitiativeState[] = [
  "all",
  "open",
  "closed",
];

/** Human-readable label for a state. */
export function initiativeStateLabel(state: InitiativeState): string {
  switch (state) {
    case "all":
      return "All states";
    case "open":
      return "Open";
    case "closed":
      return "Closed";
  }
}

/** Which part of an initiative's scope the manager is filtering on. */
export type ScopeFilterKind = "community" | "building" | "unit_type" | "tag";

/** The scope filters the manager initiative list offers. */
export interface InitiativeScopeFilter {
  /** Which scope key the value applies to. */
  kind: ScopeFilterKind;
  /** The selected value: an id for the id-based kinds, a unit type otherwise. */
  value: number | UnitType;
}

/** The filters the manager initiative list offers. */
export interface ManagerInitiativeFilters {
  /** Restrict to open, closed, or every initiative. */
  state: InitiativeState;
  /** Case-insensitive substring of the title or the description. */
  query: string;
  /** Restrict to initiatives whose scope includes one value, or `null`. */
  scope: InitiativeScopeFilter | null;
}

/** The filters with nothing selected, which match every initiative. */
export function emptyManagerInitiativeFilters(): ManagerInitiativeFilters {
  return { state: "all", query: "", scope: null };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isManagerInitiativeFilterActive(
  filters: ManagerInitiativeFilters,
): boolean {
  return (
    filters.state !== "all" ||
    filters.query.trim() !== "" ||
    filters.scope !== null
  );
}

/** The scope key a filter kind reads. */
function scopeKey(kind: ScopeFilterKind): keyof InitiativeScope {
  switch (kind) {
    case "community":
      return "community_ids";
    case "building":
      return "building_ids";
    case "unit_type":
      return "unit_types";
    case "tag":
      return "tag_ids";
  }
}

/** True when an initiative's scope restricts nothing, so every unit is eligible. */
function isEveryUnit(scope: InitiativeScope): boolean {
  return (
    scope.community_ids.length === 0 &&
    scope.building_ids.length === 0 &&
    scope.unit_types.length === 0 &&
    scope.tag_ids.length === 0
  );
}

/**
 * Return the initiatives matching the in-memory scope filter.
 *
 * Only the scope filter is applied here; the state and text filters were already
 * applied by the server. An initiative matches when its scope explicitly names
 * the selected value, or when its scope is entirely empty — an empty scope means
 * "every unit", so the selected value is eligible by definition.
 *
 * A key that is empty while another key is set does **not** match on its own:
 * an initiative restricted to one community says nothing about unit types, and
 * treating that silence as a match would make the filter select almost every
 * initiative. The result is a new array, so the caller can render it without
 * mutating the fetched list.
 */
export function applyManagerInitiativeFilters(
  initiatives: Initiative[],
  filters: ManagerInitiativeFilters,
): Initiative[] {
  if (filters.scope === null) {
    return [...initiatives];
  }
  const key = scopeKey(filters.scope.kind);
  const wanted = filters.scope.value;
  return initiatives.filter((initiative) => {
    if (isEveryUnit(initiative.scope)) {
      return true;
    }
    return initiative.scope[key].some((value) => value === wanted);
  });
}
