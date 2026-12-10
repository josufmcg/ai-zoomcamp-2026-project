/**
 * Bill filters for the manager screen (backlog task 31).
 *
 * Every filter travels to `GET /bills` as a query parameter, so the server
 * narrows the list before it is sent: a manager's bill history grows without
 * bound, and the amount and due-date ranges are exactly the kind of question a
 * manager asks of it.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { BillDisplayStatus } from "../../types/billing";

/** The filters the manager bill list offers. */
export interface ManagerBillFilters {
  /** Restrict to one display status, or `""` for every status. */
  status: BillDisplayStatus | "";
  /** Restrict to one unit, or `null` for every unit. */
  unitId: number | null;
  /** Case-insensitive substring of the bill description. */
  query: string;
  /** Inclusive lower bound on the amount, as typed, or `""`. */
  minAmount: string;
  /** Inclusive upper bound on the amount, as typed, or `""`. */
  maxAmount: string;
  /** Inclusive lower bound on the due date (`YYYY-MM-DD`), or `""`. */
  dueFrom: string;
  /** Inclusive upper bound on the due date (`YYYY-MM-DD`), or `""`. */
  dueTo: string;
}

/** The filters with nothing selected, which match every bill. */
export function emptyManagerBillFilters(): ManagerBillFilters {
  return {
    status: "",
    unitId: null,
    query: "",
    minAmount: "",
    maxAmount: "",
    dueFrom: "",
    dueTo: "",
  };
}

/** True when at least one filter is set, so the "Clear filters" action applies. */
export function isManagerBillFilterActive(filters: ManagerBillFilters): boolean {
  return (
    filters.status !== "" ||
    filters.unitId !== null ||
    filters.query.trim() !== "" ||
    filters.minAmount.trim() !== "" ||
    filters.maxAmount.trim() !== "" ||
    filters.dueFrom !== "" ||
    filters.dueTo !== ""
  );
}

/**
 * Return the amount bounds as the API expects them, or `undefined` when unset.
 *
 * The value is passed through as the manager typed it: the backend parses it
 * into a `Decimal`, so the frontend never converts money to a float. A value
 * that is not a number is dropped rather than sent, so a half-typed entry does
 * not turn into a 422.
 */
export function amountBound(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === "") {
    return undefined;
  }
  return Number.isFinite(Number(trimmed)) ? trimmed : undefined;
}
