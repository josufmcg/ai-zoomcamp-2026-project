/**
 * Administrator global property overview (backlog tasks 17 and 35).
 *
 * A read-only view of the whole property tree: every community with its
 * buildings and units. The administrator is unrestricted by `app/access.py`, so
 * `GET /communities`, `GET /buildings`, and `GET /units` return the entire firm
 * rather than one manager's scope. No mutations are offered here: the property
 * tree is the manager's to maintain, and this screen exists so an administrator
 * can see the firm as a whole.
 *
 * The tree is assembled in memory from the three flat lists, the same way the
 * manager's `PropertyTreeSection` does it.
 *
 * Task 35 adds a filter row: a community-name search, a building-name search, a
 * unit-identifier search, a unit-type selector, and a tag selector. Every filter
 * is applied in memory by {@link ./overviewFilter} while the tree is assembled.
 */

import { useCallback, useMemo, useState } from "react";

import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { propertyApi } from "../../services";
import {
  UNIT_TYPES,
  type Building,
  type Community,
  type Tag,
  type Unit,
  type UnitType,
} from "../../types/property";
import {
  countOverviewUnits,
  emptyOverviewFilters,
  filterOverview,
  isOverviewFilterActive,
  type OverviewFilters,
} from "./overviewFilter";
import { unitTypeLabel } from "../format";
import { AsyncSection, SectionCard, StatusBadge, TagList } from "../components";

/** Shared styling for the filter inputs. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

/** One unit as a compact inline row. */
function UnitLine({ unit }: { unit: Unit }) {
  return (
    <li
      className="flex flex-wrap items-center gap-2 py-1"
      data-testid={`overview-unit-${unit.id}`}
    >
      <span className="text-sm text-slate-900 dark:text-slate-100">
        {unit.identifier}
      </span>
      <StatusBadge label={unitTypeLabel(unit.unit_type)} tone="blue" />
      <TagList tags={unit.tags} />
    </li>
  );
}

/** One building with its units, or a short note when it has none. */
function BuildingItem({
  building,
  units,
}: {
  building: Building;
  units: readonly Unit[];
}) {
  return (
    <li
      className="rounded-md border border-slate-200 p-3 dark:border-slate-700"
      data-testid={`overview-building-${building.id}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
          {building.name}
        </span>
        <TagList tags={building.tags} />
      </div>
      <ul className="mt-1 border-t border-slate-100 pt-1 dark:border-slate-700/60">
        {units.map((unit) => (
          <UnitLine key={unit.id} unit={unit} />
        ))}
        {units.length === 0 && (
          <li className="py-1 text-sm text-slate-500 dark:text-slate-400">
            No properties.
          </li>
        )}
      </ul>
    </li>
  );
}

export function GlobalOverviewSection() {
  const { t } = useI18n();
  const [filters, setFilters] = useState<OverviewFilters>(emptyOverviewFilters);

  const loadCommunities = useCallback(() => propertyApi.listCommunities(), []);
  const communities = useAsync<Community[]>(loadCommunities);
  const loadBuildings = useCallback(() => propertyApi.listBuildings(), []);
  const buildings = useAsync<Building[]>(loadBuildings);
  const loadUnits = useCallback(() => propertyApi.listUnits(), []);
  const units = useAsync<Unit[]>(loadUnits);
  const loadTags = useCallback(() => propertyApi.listTags(), []);
  const tags = useAsync<Tag[]>(loadTags);

  const tree = useMemo(
    () =>
      filterOverview(
        communities.data ?? [],
        buildings.data ?? [],
        units.data ?? [],
        filters,
      ),
    [communities.data, buildings.data, units.data, filters],
  );
  const unitCount = useMemo(() => countOverviewUnits(tree), [tree]);
  const active = isOverviewFilterActive(filters);

  function patch(update: Partial<OverviewFilters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  return (
    <SectionCard
      title="Global property overview"
      description="Every community, building, and property in the firm. Read-only."
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter communities by name")}
          <input
            type="search"
            aria-label={t("Filter communities by name")}
            value={filters.communityQuery}
            onChange={(event) => patch({ communityQuery: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter buildings by name")}
          <input
            type="search"
            aria-label={t("Filter buildings by name")}
            value={filters.buildingQuery}
            onChange={(event) => patch({ buildingQuery: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter units by name")}
          <input
            type="search"
            aria-label={t("Filter units by name")}
            value={filters.unitQuery}
            onChange={(event) => patch({ unitQuery: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter units by type")}
          <select
            aria-label={t("Filter units by type")}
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
          {t("Filter units by tag")}
          <select
            aria-label={t("Filter units by tag")}
            value={filters.tagId ?? ""}
            onChange={(event) =>
              patch({
                tagId:
                  event.target.value === "" ? null : Number(event.target.value),
              })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All tags")}</option>
            {(tags.data ?? []).map((tag) => (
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
          data-testid="overview-match-count"
        >
          {unitCount === 1
            ? t("{{count}} property matches.", { count: unitCount })
            : t("{{count}} properties match.", { count: unitCount })}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(emptyOverviewFilters())}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t("Clear filters")}
          </button>
        )}
      </div>

      <AsyncSection
        state={communities}
        emptyMessage="No communities have been created yet."
        isEmpty={() => tree.length === 0}
        render={() => (
          <ul className="flex flex-col gap-6" data-testid="overview-community-list">
            {tree.map(({ community, buildings: communityBuildings }) => (
              <li
                key={community.id}
                data-testid={`overview-community-${community.id}`}
              >
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {community.name}
                </h3>
                <ul className="mt-2 flex flex-col gap-3">
                  {communityBuildings.map(({ building, units: buildingUnits }) => (
                    <BuildingItem
                      key={building.id}
                      building={building}
                      units={buildingUnits}
                    />
                  ))}
                  {communityBuildings.length === 0 && (
                    <li className="text-sm text-slate-500 dark:text-slate-400">
                      {t("No buildings.")}
                    </li>
                  )}
                </ul>
              </li>
            ))}
          </ul>
        )}
      />
    </SectionCard>
  );
}

export default GlobalOverviewSection;
