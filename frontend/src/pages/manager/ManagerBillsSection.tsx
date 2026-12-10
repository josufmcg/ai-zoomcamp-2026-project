/**
 * Manager bills (backlog tasks 16 and 31).
 *
 * Managers issue a manual bill for one of their properties and mark a bill paid.
 * Bills are listed through `GET /bills`, which the backend scopes to the
 * manager's communities and returns with the computed display status, so an
 * `overdue` bill is shown as such without the frontend touching the dates.
 *
 * Marking paid is a one-way transition: the backend rejects a second payment
 * with 409, so the button is hidden once the bill is paid.
 *
 * Task 31 adds a filter row: a status selector, a property selector, a
 * description search, an amount range, and a due-date range. Every filter
 * travels to `GET /bills`, so the server narrows the list before it is sent.
 */

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { billingApi, propertyApi } from "../../services";
import { BILL_DISPLAY_STATUSES, type Bill } from "../../types/billing";
import type { Unit } from "../../types/property";
import {
  amountBound,
  emptyManagerBillFilters,
  isManagerBillFilterActive,
  type ManagerBillFilters,
} from "./managerBillFilter";
import { BillAttachments } from "../BillAttachments";
import { formatAmount, formatDate, unitTypeLabel } from "../format";
import {
  AsyncSection,
  Notice,
  SectionCard,
  StatusBadge,
} from "../components";

/** Shared styling for the filter inputs. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

/** Badge tone for a display status. */
function statusTone(status: Bill["status"]) {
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
function statusLabel(status: Bill["status"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

/** Today as an ISO `YYYY-MM-DD` string, for the issue-date default. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** One bill row with a pay action while it is unpaid. */
function BillRow({ bill, onChanged }: { bill: Bill; onChanged: () => void }) {
  const { language, t } = useI18n();
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setPaying(true);
    setError(null);
    try {
      await billingApi.payBill(bill.id);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to mark paid.");
    } finally {
      setPaying(false);
    }
  }

  return (
    <li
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
            {t("due")} {formatDate(bill.due_date, language)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {formatAmount(bill.amount, "USD", language)}
          </span>
          <span data-testid={`bill-status-${bill.id}`}>
            <StatusBadge label={statusLabel(bill.status)} tone={statusTone(bill.status)} />
          </span>
          {bill.status !== "paid" && (
            <button
              type="button"
              onClick={pay}
              disabled={paying}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
            >
              {paying ? t("Saving…") : t("Mark paid")}
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="mt-2">
          <Notice tone="red">{error}</Notice>
        </div>
      )}
      <BillAttachments
        billId={bill.id}
        files={bill.files}
        canManage
        onChanged={onChanged}
      />
    </li>
  );
}

export function ManagerBillsSection() {
  const { t } = useI18n();
  const [filters, setFilters] = useState<ManagerBillFilters>(
    emptyManagerBillFilters,
  );

  const loadBills = useCallback(
    () =>
      billingApi.listBills({
        status: filters.status || undefined,
        unitId: filters.unitId ?? undefined,
        query: filters.query.trim() || undefined,
        minAmount: amountBound(filters.minAmount),
        maxAmount: amountBound(filters.maxAmount),
        dueFrom: filters.dueFrom || undefined,
        dueTo: filters.dueTo || undefined,
      }),
    [
      filters.status,
      filters.unitId,
      filters.query,
      filters.minAmount,
      filters.maxAmount,
      filters.dueFrom,
      filters.dueTo,
    ],
  );
  const bills = useAsync<Bill[]>(loadBills, [
    filters.status,
    filters.unitId,
    filters.query,
    filters.minAmount,
    filters.maxAmount,
    filters.dueFrom,
    filters.dueTo,
  ]);

  const rows = useMemo(() => bills.data ?? [], [bills.data]);
  const unitOptions = useMemo(() => {
    const byId = new Map<number, { id: number; identifier: string }>();
    for (const bill of rows) {
      byId.set(bill.unit_id, {
        id: bill.unit_id,
        identifier: bill.unit_identifier,
      });
    }
    return [...byId.values()].sort((left, right) =>
      left.identifier.localeCompare(right.identifier),
    );
  }, [rows]);
  const active = isManagerBillFilterActive(filters);

  function patch(update: Partial<ManagerBillFilters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  return (
    <SectionCard
      title={t("Bills")}
      description={t("Issue a manual bill for a property you manage, and mark bills paid.")}
      actions={
        <Link
          to="/manager/bills/new"
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {t("Issue bill")}
        </Link>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by status")}
          <select
            aria-label={t("Filter by status")}
            value={filters.status}
            onChange={(event) =>
              patch({ status: event.target.value as Bill["status"] | "" })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All statuses")}</option>
            {BILL_DISPLAY_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(statusLabel(status))}
              </option>
            ))}
          </select>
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
          {t("Minimum amount")}
          <input
            type="text"
            inputMode="decimal"
            aria-label={t("Minimum amount")}
            value={filters.minAmount}
            onChange={(event) => patch({ minAmount: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Maximum amount")}
          <input
            type="text"
            inputMode="decimal"
            aria-label={t("Maximum amount")}
            value={filters.maxAmount}
            onChange={(event) => patch({ maxAmount: event.target.value })}
            className={FIELD_CLASS}
          />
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
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-sm text-slate-600 dark:text-slate-400"
          data-testid="bill-match-count"
        >
          {rows.length === 1
            ? t("{{count}} bill matches.", { count: rows.length })
            : t("{{count}} bills match.", { count: rows.length })}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(emptyManagerBillFilters())}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t("Clear filters")}
          </button>
        )}
      </div>

      <AsyncSection
        state={bills}
        emptyMessage="No bills have been issued for your properties."
        isEmpty={() => rows.length === 0}
        render={() => (
          <ul className="flex flex-col gap-3" data-testid="bill-list">
            {rows.map((bill) => (
              <BillRow key={bill.id} bill={bill} onChanged={bills.reload} />
            ))}
          </ul>
        )}
      />
    </SectionCard>
  );
}

export function NewBillSection({ onCreated }: { onCreated: () => void }) {
  const { t } = useI18n();
  const loadUnits = useCallback(() => propertyApi.listUnits(), []);
  const units = useAsync<Unit[]>(loadUnits);

  const [unitId, setUnitId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unitOptions = useMemo(() => units.data ?? [], [units.data]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const parsedUnit = Number(unitId);
    if (!parsedUnit || !amount.trim() || !description.trim() || !dueDate) {
      setError(t("Choose a property, an amount, a description, and a due date."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await billingApi.createBill({
        unit_id: parsedUnit,
        amount: amount.trim(),
        description: description.trim(),
        issue_date: issueDate || undefined,
        due_date: dueDate,
      });
      onCreated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to issue the bill.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard
      title={t("Issue bill")}
      actions={
        <Link
          to="/manager/bills"
          className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          {t("Cancel")}
        </Link>
      }
    >
      <form
        className="mb-5 grid gap-3 rounded-md border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-700"
        onSubmit={handleSubmit}
      >
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Property")}
          <select
            aria-label={t("Bill property")}
            value={unitId}
            onChange={(event) => setUnitId(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value="">{t("Select a property…")}</option>
            {unitOptions.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.identifier} ({t(unitTypeLabel(unit.unit_type))})
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Amount")}
          <input
            type="text"
            inputMode="decimal"
            aria-label={t("Amount")}
            placeholder="125.50"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300 sm:col-span-2">
          {t("Description")}
          <input
            type="text"
            aria-label={t("Bill description")}
            value={description}
            maxLength={500}
            onChange={(event) => setDescription(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Issue date")}
          <input
            type="date"
            aria-label={t("Issue date")}
            value={issueDate}
            onChange={(event) => setIssueDate(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Due date")}
          <input
            type="date"
            aria-label={t("Due date")}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        {error && (
          <div className="sm:col-span-2">
            <Notice tone="red">{error}</Notice>
          </div>
        )}
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
          >
            {saving ? t("Issuing…") : t("Issue bill")}
          </button>
        </div>
      </form>
    </SectionCard>
  );
}

export default ManagerBillsSection;
