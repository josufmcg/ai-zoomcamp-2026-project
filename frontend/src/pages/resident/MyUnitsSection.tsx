/**
 * The resident's properties (backlog tasks 15 and 25).
 *
 * Lists the units assigned to the signed-in resident via `GET /auth/me/units`,
 * showing the ownership flag and the tags so the resident can tell an owned
 * apartment from a rented garage at a glance. A resident can hold several units,
 * so the response is always a list.
 *
 * Task 25 adds a filter row: an identifier search, a unit-type selector, an
 * ownership selector, and a tag selector. The list is bounded by the resident's
 * own assignments, so every filter is applied in memory by {@link ./unitFilter}
 * and no request is repeated per keystroke.
 */

import { useCallback, useMemo, useState } from "react";

import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { propertyApi } from "../../services";
import {
  UNIT_TYPES,
  type MyUnit,
  type OwnershipType,
  type UnitType,
} from "../../types/property";
import {
  emptyUnitFilters,
  filterUnits,
  isUnitFilterActive,
  tagsOfUnits,
  type UnitFilters,
} from "./unitFilter";
import { ownershipLabel, unitTypeLabel } from "../format";
import { AsyncSection, SectionCard, StatusBadge, TagList } from "../components";

/** The two ways a resident can hold a unit, for the ownership selector. */
const OWNERSHIP_TYPES: readonly OwnershipType[] = ["owner", "tenant"];

/** Shared styling for the filter inputs. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

export function MyUnitsSection() {
  const { t } = useI18n();
  const [filters, setFilters] = useState<UnitFilters>(emptyUnitFilters);

  const loadUnits = useCallback(() => propertyApi.listMyUnits(), []);
  const units = useAsync<MyUnit[]>(loadUnits);

  const rows = useMemo(() => units.data ?? [], [units.data]);
  const visible = useMemo(() => filterUnits(rows, filters), [rows, filters]);
  const tagOptions = useMemo(() => tagsOfUnits(rows), [rows]);
  const active = isUnitFilterActive(filters);

  function patch(update: Partial<UnitFilters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  return (
    <SectionCard
      title="Properties assigned to you"
      description="Apartments, garages, and storage properties linked to your account."
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Search by identifier")}
          <input
            type="search"
            aria-label={t("Search by identifier")}
            value={filters.query}
            onChange={(event) => patch({ query: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by type")}
          <select
            aria-label={t("Filter by type")}
            value={filters.unitType}
            onChange={(event) =>
              patch({ unitType: event.target.value as UnitType | "" })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All unit types")}</option>
            {UNIT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(unitTypeLabel(type))}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by ownership")}
          <select
            aria-label={t("Filter by ownership")}
            value={filters.ownership}
            onChange={(event) =>
              patch({ ownership: event.target.value as OwnershipType | "" })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All ownership types")}</option>
            {OWNERSHIP_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(ownershipLabel(type))}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by tag")}
          <select
            aria-label={t("Filter by tag")}
            value={filters.tagId ?? ""}
            onChange={(event) =>
              patch({
                tagId: event.target.value === "" ? null : Number(event.target.value),
              })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All tags")}</option>
            {tagOptions.map((tag) => (
              <option key={tag.id} value={tag.id}>
                #{tag.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-sm text-slate-600 dark:text-slate-400"
          data-testid="unit-match-count"
        >
          {visible.length === 1
            ? t("{{count}} property matches.", { count: visible.length })
            : t("{{count}} properties match.", { count: visible.length })}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(emptyUnitFilters())}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t("Clear filters")}
          </button>
        )}
      </div>

      <AsyncSection
        state={units}
        emptyMessage="You have no properties linked to you yet. Ask your manager for help."
        isEmpty={() => visible.length === 0}
        render={() => (
          <ul className="flex flex-col gap-3" data-testid="my-units">
            {visible.map((unit) => (
              <li
                key={unit.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 px-4 py-3 dark:border-slate-700"
                data-testid={`unit-${unit.id}`}
              >
                <div>
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {unit.identifier}
                  </p>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {t(unitTypeLabel(unit.unit_type))}
                    {" · "}
                    {t(ownershipLabel(unit.ownership_type))}
                  </p>
                  <TagList tags={unit.tags} />
                </div>
                <StatusBadge
                  label={ownershipLabel(unit.ownership_type)}
                  tone={unit.ownership_type === "owner" ? "green" : "blue"}
                />
              </li>
            ))}
          </ul>
        )}
      />
    </SectionCard>
  );
}
