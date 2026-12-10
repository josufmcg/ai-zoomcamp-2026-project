/**
 * Initiative filters for the resident "Open initiatives" screen (backlog task 28).
 *
 * The text search travels to `GET /initiatives` as `q`, so the server narrows
 * the list before it is sent. The closing window and the sort order are applied
 * in memory: the resident screen only ever holds the currently open
 * initiatives, which is a small, bounded list.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { Initiative } from "../../types/governance";

/** How soon an initiative must close to be shown. */
export type ClosingWindow = "any" | "week" | "month";

/** Every closing window, in the order the selector offers them. */
export const CLOSING_WINDOWS: readonly ClosingWindow[] = ["any", "week", "month"];

/** Human-readable label for a closing window. */
export function closingWindowLabel(window: ClosingWindow): string {
  switch (window) {
    case "any":
      return "Any closing date";
    case "week":
      return "Closing within a week";
    case "month":
      return "Closing within a month";
  }
}

/** The orders the initiative list can be sorted in. */
export type InitiativeSort = "closing_soonest" | "closing_latest";

/** Every sort order, in the order the selector offers them. */
export const INITIATIVE_SORTS: readonly InitiativeSort[] = [
  "closing_soonest",
  "closing_latest",
];

/** Human-readable label for a sort order. */
export function initiativeSortLabel(sort: InitiativeSort): string {
  switch (sort) {
    case "closing_soonest":
      return "Closing soonest";
    case "closing_latest":
      return "Closing latest";
  }
}

/** The filters the resident initiative list offers. */
export interface InitiativeFilters {
  /** Case-insensitive substring of the title or the description. */
  query: string;
  /** How soon the initiative must close. */
  closing: ClosingWindow;
  /** The order the visible rows are shown in. */
  sort: InitiativeSort;
}

/** The filters with nothing selected, which match every initiative. */
export function emptyInitiativeFilters(): InitiativeFilters {
  return { query: "", closing: "any", sort: "closing_soonest" };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isInitiativeFilterActive(filters: InitiativeFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.closing !== "any" ||
    filters.sort !== "closing_soonest"
  );
}

/** The number of days a closing window covers. */
function windowDays(window: ClosingWindow): number | null {
  switch (window) {
    case "any":
      return null;
    case "week":
      return 7;
    case "month":
      return 31;
  }
}

/**
 * Return the initiatives matching the in-memory filters, in the requested order.
 *
 * The text search was already applied by the server. The closing window keeps
 * the initiatives whose close date falls within the next N days, counted from
 * `today`; an initiative that closes today is included, and one that has
 * already closed is not. The result is a new array, so the caller can render it
 * without mutating the fetched list.
 */
export function applyInitiativeFilters(
  initiatives: Initiative[],
  filters: InitiativeFilters,
  today: Date = new Date(),
): Initiative[] {
  const days = windowDays(filters.closing);
  const selected =
    days === null
      ? [...initiatives]
      : initiatives.filter((initiative) => {
          const closes = new Date(`${initiative.closes_at}T00:00:00`);
          if (Number.isNaN(closes.getTime())) {
            return false;
          }
          const start = new Date(today);
          start.setHours(0, 0, 0, 0);
          const limit = new Date(start);
          limit.setDate(limit.getDate() + days);
          return closes >= start && closes <= limit;
        });

  selected.sort((left, right) => {
    if (left.closes_at !== right.closes_at) {
      const sooner = left.closes_at < right.closes_at ? -1 : 1;
      return filters.sort === "closing_soonest" ? sooner : -sooner;
    }
    // Break a close-date tie by id so the order never flickers between renders.
    return filters.sort === "closing_soonest"
      ? left.id - right.id
      : right.id - left.id;
  });
  return selected;
}
