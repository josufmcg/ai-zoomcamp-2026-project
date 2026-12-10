/**
 * Cascading community → building → unit picker (manager forms).
 *
 * The assignment and bill forms used to offer every unit in the manager's
 * portfolio in a single control, which stops being usable once a firm manages
 * dozens of communities. This picker narrows the choice in three steps: the
 * community and building selects come from `/communities` and `/buildings`,
 * and the unit combobox only asks the server for the units of the chosen
 * building (`GET /units?building_id=…`), so the browser never holds the whole
 * property tree.
 *
 * Changing the community clears the building and the unit; changing the
 * building clears the unit. The unit control stays disabled until a building
 * is chosen, so a stale selection can never be submitted.
 */

import { useCallback, useMemo, useState } from "react";

import { Combobox } from "../../components/Combobox";
import type { ComboboxOption } from "../../components/comboboxOptions";
import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { propertyApi } from "../../services";
import type { Building, Community, Unit } from "../../types/property";
import { unitTypeLabel } from "../format";
import { Notice } from "../components";

/** Shared styling for the two selects. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

export function UnitPicker({
  value,
  onChange,
  label = "Property",
  placeholder = "Search properties…",
  emptyMessage = "No properties match your search.",
}: {
  /** The selected unit id as a string, or `""` for no selection. */
  value: string;
  /** Called with the chosen unit id, or `""` when the selection is cleared. */
  onChange: (value: string) => void;
  /** Accessible name of the unit control. */
  label?: string;
  /** Placeholder shown in the unit search input. */
  placeholder?: string;
  /** Message shown when the unit query matches nothing. */
  emptyMessage?: string;
}) {
  const { t } = useI18n();
  const [communityId, setCommunityId] = useState<number | null>(null);
  const [buildingId, setBuildingId] = useState<number | null>(null);

  const loadCommunities = useCallback(() => propertyApi.listCommunities(), []);
  const communities = useAsync<Community[]>(loadCommunities);

  const loadBuildings = useCallback(
    () =>
      communityId === null
        ? Promise.resolve<Building[]>([])
        : propertyApi.listBuildings(communityId),
    [communityId],
  );
  const buildings = useAsync<Building[]>(loadBuildings, [communityId]);

  const loadUnits = useCallback(
    () =>
      buildingId === null
        ? Promise.resolve<Unit[]>([])
        : propertyApi.listUnits({ buildingId }),
    [buildingId],
  );
  const units = useAsync<Unit[]>(loadUnits, [buildingId]);

  const unitOptions = useMemo<ComboboxOption[]>(
    () =>
      (units.data ?? []).map((unit) => ({
        value: String(unit.id),
        label: unit.identifier,
        hint: t(unitTypeLabel(unit.unit_type)),
      })),
    [units.data, t],
  );

  function chooseCommunity(next: string) {
    setCommunityId(next === "" ? null : Number(next));
    setBuildingId(null);
    onChange("");
  }

  function chooseBuilding(next: string) {
    setBuildingId(next === "" ? null : Number(next));
    onChange("");
  }

  return (
    <>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
        {t("Community")}
        <select
          aria-label={t("Community")}
          value={communityId ?? ""}
          onChange={(event) => chooseCommunity(event.target.value)}
          className={FIELD_CLASS}
        >
          <option value="">{t("Select a community…")}</option>
          {(communities.data ?? []).map((community) => (
            <option key={community.id} value={community.id}>
              {community.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
        {t("Building")}
        <select
          aria-label={t("Building")}
          value={buildingId ?? ""}
          disabled={communityId === null}
          onChange={(event) => chooseBuilding(event.target.value)}
          className={FIELD_CLASS}
        >
          <option value="">{t("Select a building…")}</option>
          {(buildings.data ?? []).map((building) => (
            <option key={building.id} value={building.id}>
              {building.name}
            </option>
          ))}
        </select>
      </label>
      <Combobox
        label={label}
        placeholder={
          buildingId === null ? "Select a building first…" : placeholder
        }
        emptyMessage={emptyMessage}
        options={unitOptions}
        value={value}
        onChange={onChange}
        disabled={buildingId === null}
        loading={units.loading}
      />
      {communities.error && (
        <div className="sm:col-span-full">
          <Notice tone="red">{communities.error.message}</Notice>
        </div>
      )}
    </>
  );
}

export default UnitPicker;
