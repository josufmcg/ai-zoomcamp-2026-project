/**
 * "My bills" resident section (backlog tasks 15 and 26).
 *
 * Shows the bills for the resident's own properties with a status filter that
 * includes the computed `overdue` status. The backend already computed that
 * status (a pending bill past its due date), so this section only *selects* the
 * rows it was sent — it never derives a status from the dates itself. The
 * filtering rule lives in {@link filterBills} and is unit tested there.
 *
 * Task 26 adds a description search, a unit selector, a due-date range, and a
 * sort order. The status tabs stay in memory so their per-status counts always
 * describe the rows on screen; the other filters travel to `GET /bills` as
 * query parameters, so the request is repeated only when one of them changes.
 */

import { useCallback, useMemo, useState } from "react";

import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { billingApi } from "../../services";
import type { Bill, BillDisplayStatus } from "../../types/billing";
import {
  BILL_FILTERS,
  BILL_SORTS,
  billFilterLabel,
  billSortLabel,
  countBillsByFilter,
  emptyBillFilters,
  filterBills,
  isBillFilterActive,
  sortBills,
  type BillFilter,
  type BillFilters,
  type BillSort,
} from "./billFilter";
import { BillAttachments } from "../BillAttachments";
import { formatAmount, formatDate, unitTypeLabel } from "../format";
import { AsyncSection, SectionCard, StatusBadge } from "../components";

/** Badge tone for each display status. */
function statusTone(status: BillDisplayStatus) {
  switch (status) {
    case "paid":
      return "green" as const;
    case "overdue":
      return "red" as const;
    case "pending":
      return "amber" as const;
  }
}

/** Title-case label for a display status. */
function statusLabel(status: BillDisplayStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

/** Shared styling for the filter inputs. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

export function MyBillsSection() {
  const { language, t } = useI18n();
  const [filter, setFilter] = useState<BillFilter>("all");
  const [filters, setFilters] = useState<BillFilters>(emptyBillFilters);

  const loadBills = useCallback(
    () =>
      billingApi.listBills({
        query: filters.query.trim() || undefined,
        unitId: filters.unitId ?? undefined,
        dueFrom: filters.dueFrom || undefined,
        dueTo: filters.dueTo || undefined,
      }),
    [filters.query, filters.unitId, filters.dueFrom, filters.dueTo],
  );
  const request = useAsync<Bill[]>(loadBills, [
    filters.query,
    filters.unitId,
    filters.dueFrom,
    filters.dueTo,
  ]);

  const bills = useMemo(() => request.data ?? [], [request.data]);
  const counts = useMemo(() => countBillsByFilter(bills), [bills]);
  const visible = useMemo(
    () => sortBills(filterBills(bills, filter), filters.sort),
    [bills, filter, filters.sort],
  );
  const unitOptions = useMemo(() => {
    const byId = new Map<number, { id: number; identifier: string }>();
    for (const bill of bills) {
      byId.set(bill.unit_id, {
        id: bill.unit_id,
        identifier: bill.unit_identifier,
      });
    }
    return [...byId.values()].sort((left, right) =>
      left.identifier.localeCompare(right.identifier),
    );
  }, [bills]);
  const active = isBillFilterActive(filters);

  function patch(update: Partial<BillFilters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  return (
    <SectionCard
      title="My bills"
      description="Bills issued for your properties. Overdue is computed from the due date."
    >
      <div
        className="mb-4 flex flex-wrap gap-2"
        role="group"
        aria-label={t("Bill status filter")}
      >
        {BILL_FILTERS.map((option) => {
          const activeTab = option === filter;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={activeTab}
              onClick={() => setFilter(option)}
              className={`rounded-md border px-3 py-1.5 text-sm font-medium transition ${
                activeTab
                  ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                  : "border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              {t(billFilterLabel(option))}{" "}
              <span data-testid={`bill-count-${option}`}>
                ({counts[option]})
              </span>
            </button>
          );
        })}
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Search by description")}
          <input
            type="search"
            aria-label={t("Search by description")}
            value={filters.query}
            onChange={(event) => patch({ query: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by property")}
          <select
            aria-label={t("Filter by property")}
            value={filters.unitId ?? ""}
            onChange={(event) =>
              patch({
                unitId:
                  event.target.value === "" ? null : Number(event.target.value),
              })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All properties")}</option>
            {unitOptions.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.identifier}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Due from")}
          <input
            type="date"
            aria-label={t("Due from")}
            value={filters.dueFrom}
            onChange={(event) => patch({ dueFrom: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Due to")}
          <input
            type="date"
            aria-label={t("Due to")}
            value={filters.dueTo}
            onChange={(event) => patch({ dueTo: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Sort by")}
          <select
            aria-label={t("Sort by")}
            value={filters.sort}
            onChange={(event) => patch({ sort: event.target.value as BillSort })}
            className={FIELD_CLASS}
          >
            {BILL_SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {t(billSortLabel(sort))}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-sm text-slate-600 dark:text-slate-400"
          data-testid="bill-match-count"
        >
          {visible.length === 1
            ? t("{{count}} bill matches.", { count: visible.length })
            : t("{{count}} bills match.", { count: visible.length })}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(emptyBillFilters())}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t("Clear filters")}
          </button>
        )}
      </div>

      <AsyncSection
        state={request}
        emptyMessage={
          filter === "all"
            ? "You have no bills."
            : `No ${billFilterLabel(filter).toLowerCase()} bills.`
        }
        isEmpty={() => visible.length === 0}
        render={() => (
          <ul className="flex flex-col gap-3" data-testid="bill-list">
            {visible.map((bill) => (
              <li
                key={bill.id}
                className="rounded-md border border-slate-200 px-4 py-3 dark:border-slate-700"
                data-testid={`bill-${bill.id}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {bill.description}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {bill.unit_identifier} ({t(unitTypeLabel(bill.unit_type))})
                      {" · "}
                      {t("issued")} {formatDate(bill.issue_date, language)}
                      {" · "}
                      {t("due")} {formatDate(bill.due_date, language)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatAmount(bill.amount, "USD", language)}
                    </span>
                    <span data-testid={`bill-status-${bill.id}`}>
                      <StatusBadge
                        label={statusLabel(bill.status)}
                        tone={statusTone(bill.status)}
                      />
                    </span>
                  </div>
                </div>
                <BillAttachments
                  billId={bill.id}
                  files={bill.files}
                  canManage={false}
                  onChanged={request.reload}
                />
              </li>
            ))}
          </ul>
        )}
      />
    </SectionCard>
  );
}
