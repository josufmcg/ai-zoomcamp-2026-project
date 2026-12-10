/**
 * Bill filters for the resident screens (backlog tasks 15 and 26).
 *
 * The status shown on a bill — including ``overdue`` — is computed by the
 * backend from the due date, so this module only ever *selects* rows by the
 * status the API already reported. It never derives a status from dates, which
 * would risk disagreeing with the server about what "overdue" means.
 *
 * Task 26 adds the description search, the unit selector, the due-date range,
 * and the sort order. The status tabs stay in memory so their per-status counts
 * always describe the rows on screen; the other filters travel to `GET /bills`
 * as query parameters, so this module only owns the sort and the filter state.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { Bill, BillDisplayStatus } from "../../types/billing";
import { BILL_DISPLAY_STATUSES } from "../../types/billing";

/** Any filter the resident bill list offers: every bill, or one status. */
export type BillFilter = "all" | BillDisplayStatus;

/** The filters in display order, with "All" first. */
export const BILL_FILTERS: readonly BillFilter[] = [
  "all",
  ...BILL_DISPLAY_STATUSES,
];

/** The orders the bill list can be sorted in. */
export type BillSort = "due_date" | "amount";

/** Every sort order, in the order the selector offers them. */
export const BILL_SORTS: readonly BillSort[] = ["due_date", "amount"];

/** Human-readable label for a sort order. */
export function billSortLabel(sort: BillSort): string {
  switch (sort) {
    case "due_date":
      return "Soonest due";
    case "amount":
      return "Highest amount";
  }
}

/** The filters the resident bill list sends to the API, plus the sort. */
export interface BillFilters {
  /** Case-insensitive substring of the bill description. */
  query: string;
  /** Restrict to one unit, or `null` for every unit. */
  unitId: number | null;
  /** Inclusive lower bound on the due date (`YYYY-MM-DD`), or `""`. */
  dueFrom: string;
  /** Inclusive upper bound on the due date (`YYYY-MM-DD`), or `""`. */
  dueTo: string;
  /** The order the visible rows are shown in. */
  sort: BillSort;
}

/** The filters with nothing selected, which match every bill. */
export function emptyBillFilters(): BillFilters {
  return { query: "", unitId: null, dueFrom: "", dueTo: "", sort: "due_date" };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isBillFilterActive(filters: BillFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.unitId !== null ||
    filters.dueFrom !== "" ||
    filters.dueTo !== "" ||
    filters.sort !== "due_date"
  );
}

/** Human-readable label for a filter. */
export function billFilterLabel(filter: BillFilter): string {
  switch (filter) {
    case "all":
      return "All";
    case "pending":
      return "Pending";
    case "paid":
      return "Paid";
    case "overdue":
      return "Overdue";
  }
}

/** Narrow an unknown value to a {@link BillFilter}. */
export function isBillFilter(value: unknown): value is BillFilter {
  return (
    typeof value === "string" &&
    BILL_FILTERS.some((filter) => filter === value)
  );
}

/**
 * Return the bills that match `filter`.
 *
 * `"all"` returns the list untouched (but as a new array, so callers can sort
 * or slice it without mutating the source). Any other filter keeps only the
 * bills whose `status` equals it, which is what makes the computed `overdue`
 * status selectable exactly like the stored `pending` and `paid` ones.
 */
export function filterBills(bills: Bill[], filter: BillFilter): Bill[] {
  if (filter === "all") {
    return [...bills];
  }
  return bills.filter((bill) => bill.status === filter);
}

/** Count the bills per filter, for the "All (3) / Overdue (1)" tab labels. */
export function countBillsByFilter(
  bills: Bill[],
): Record<BillFilter, number> {
  const counts = {
    all: bills.length,
    pending: 0,
    paid: 0,
    overdue: 0,
  } satisfies Record<BillFilter, number>;
  for (const bill of bills) {
    counts[bill.status] += 1;
  }
  return counts;
}

/**
 * Return the bills in the requested order, as a new array.
 *
 * `due_date` puts the soonest due date first and breaks ties by id, so the
 * order is stable. `amount` puts the largest amount first. Amounts travel as
 * decimal strings and are compared as numbers **for ordering only** — never
 * added or rounded — and the two-decimal values the API issues are far apart
 * enough that the comparison cannot be affected by binary representation.
 */
export function sortBills(bills: Bill[], sort: BillSort): Bill[] {
  const ordered = [...bills];
  if (sort === "amount") {
    ordered.sort((left, right) => {
      const difference = Number(right.amount) - Number(left.amount);
      return difference !== 0 ? difference : left.id - right.id;
    });
    return ordered;
  }
  ordered.sort((left, right) => {
    if (left.due_date !== right.due_date) {
      return left.due_date < right.due_date ? -1 : 1;
    }
    return left.id - right.id;
  });
  return ordered;
}
