/**
 * Manager resident assignments (backlog tasks 16 and 30).
 *
 * Assignments link a resident to a unit. The section lists every assignment in
 * the manager's scope with a remove action, and a form to assign an active
 * resident to one of the manager's units. Residents come from `GET /residents`
 * (a manager-accessible directory, never the administrator-only user list) and
 * units from `GET /units`, which the backend already scopes to the manager's
 * communities.
 *
 * Task 30 adds a filter row: a text search over the resident email and the unit
 * identifier, an ownership selector, and a community selector. The text and
 * ownership filters travel to `GET /assignments`; the community selector is
 * applied in memory by {@link ./assignmentFilter}, using the building list to
 * map each unit to its community.
 */

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { assignmentApi, propertyApi } from "../../services";
import type { Assignment } from "../../types/assignment";
import type {
  Building,
  Community,
  OwnershipType,
  Unit,
} from "../../types/property";
import {
  applyAssignmentFilters,
  emptyAssignmentFilters,
  isAssignmentFilterActive,
  type AssignmentFilters,
} from "./assignmentFilter";
import { ownershipLabel, unitTypeLabel } from "../format";
import {
  AsyncSection,
  Notice,
  SectionCard,
  StatusBadge,
} from "../components";

/** The two ways a resident can hold a unit. */
const OWNERSHIP_TYPES: readonly OwnershipType[] = ["owner", "tenant"];

/** Shared styling for the filter inputs. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

/** One assignment row with a remove action. */
function AssignmentRow({
  assignment,
  onRemoved,
}: {
  assignment: Assignment;
  onRemoved: () => void;
}) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setRemoving(true);
    setError(null);
    try {
      await assignmentApi.deleteAssignment(assignment.id);
      onRemoved();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to remove assignment.",
      );
    } finally {
      setRemoving(false);
    }
  }

  return (
    <li
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 px-4 py-3 dark:border-slate-700"
      data-testid={`assignment-${assignment.id}`}
    >
      <div>
        <p className="font-medium text-slate-900 dark:text-slate-100">
          {assignment.user.email}
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {assignment.unit.identifier} ({t(unitTypeLabel(assignment.unit.unit_type))})
        </p>
        {error && (
          <div className="mt-1">
            <Notice tone="red">{error}</Notice>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3">
        <StatusBadge
          label={ownershipLabel(assignment.ownership_type)}
          tone={assignment.ownership_type === "owner" ? "green" : "blue"}
        />
        <button
          type="button"
          onClick={remove}
          disabled={removing}
          className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-900/30"
        >
          {removing ? t("Removing…") : t("Remove")}
        </button>
      </div>
    </li>
  );
}

export function AssignmentsSection() {
  const { t } = useI18n();
  const [filters, setFilters] = useState<AssignmentFilters>(
    emptyAssignmentFilters,
  );

  const loadAssignments = useCallback(
    () =>
      assignmentApi.listAssignments({
        query: filters.query.trim() || undefined,
        ownershipType: filters.ownership || undefined,
      }),
    [filters.query, filters.ownership],
  );
  const assignments = useAsync<Assignment[]>(loadAssignments, [
    filters.query,
    filters.ownership,
  ]);

  const loadBuildings = useCallback(() => propertyApi.listBuildings(), []);
  const buildings = useAsync<Building[]>(loadBuildings);
  const loadCommunities = useCallback(() => propertyApi.listCommunities(), []);
  const communities = useAsync<Community[]>(loadCommunities);

  const communityOfBuilding = useMemo(() => {
    const map = new Map<number, number>();
    for (const building of buildings.data ?? []) {
      map.set(building.id, building.community_id);
    }
    return map;
  }, [buildings.data]);

  const rows = useMemo(() => assignments.data ?? [], [assignments.data]);
  const visible = useMemo(
    () => applyAssignmentFilters(rows, filters, communityOfBuilding),
    [rows, filters, communityOfBuilding],
  );
  const active = isAssignmentFilterActive(filters);

  function patch(update: Partial<AssignmentFilters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  return (
    <SectionCard
      title={t("Resident assignments")}
      description={t("Link residents to properties and manage existing assignments.")}
      actions={
        <Link
          to="/manager/assignments/new"
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {t("Assign resident")}
        </Link>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Search by resident or property")}
          <input
            type="search"
            aria-label={t("Search by resident or property")}
            value={filters.query}
            onChange={(event) => patch({ query: event.target.value })}
            className={FIELD_CLASS}
          />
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
          {t("Filter by community")}
          <select
            aria-label={t("Filter by community")}
            value={filters.communityId ?? ""}
            onChange={(event) =>
              patch({
                communityId:
                  event.target.value === "" ? null : Number(event.target.value),
              })
            }
            className={FIELD_CLASS}
          >
            <option value="">{t("All communities")}</option>
            {(communities.data ?? []).map((community) => (
              <option key={community.id} value={community.id}>
                {community.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-sm text-slate-600 dark:text-slate-400"
          data-testid="assignment-match-count"
        >
          {visible.length === 1
            ? t("{{count}} assignment matches.", { count: visible.length })
            : t("{{count}} assignments match.", { count: visible.length })}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(emptyAssignmentFilters())}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t("Clear filters")}
          </button>
        )}
      </div>

      <AsyncSection
        state={assignments}
        emptyMessage="No residents are linked to properties yet."
        isEmpty={() => visible.length === 0}
        render={() => (
          <ul className="flex flex-col gap-3" data-testid="assignment-list">
            {visible.map((assignment) => (
              <AssignmentRow
                key={assignment.id}
                assignment={assignment}
                onRemoved={assignments.reload}
              />
            ))}
          </ul>
        )}
      />
    </SectionCard>
  );
}

export function NewAssignmentSection({
  onCreated,
}: {
  onCreated: () => void;
}) {
  const { t } = useI18n();
  const loadResidents = useCallback(
    () => assignmentApi.listResidents(true),
    [],
  );
  const residents = useAsync(loadResidents);
  const loadUnits = useCallback(() => propertyApi.listUnits(), []);
  const units = useAsync<Unit[]>(loadUnits);

  const [userId, setUserId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [ownershipType, setOwnershipType] =
    useState<OwnershipType>("owner");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const residentOptions = useMemo(() => residents.data ?? [], [residents.data]);
  const unitOptions = useMemo(() => units.data ?? [], [units.data]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const parsedUser = Number(userId);
    const parsedUnit = Number(unitId);
    if (!parsedUser || !parsedUnit) {
      setError(t("Choose a resident and a property."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await assignmentApi.createAssignment({
        user_id: parsedUser,
        unit_id: parsedUnit,
        ownership_type: ownershipType,
      });
      onCreated();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to assign the property.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard
      title={t("Assign resident")}
      actions={
        <Link
          to="/manager/assignments"
          className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          {t("Cancel")}
        </Link>
      }
    >
      <form
        className="mb-5 grid gap-3 rounded-md border border-slate-200 p-4 sm:grid-cols-3 dark:border-slate-700"
        onSubmit={handleSubmit}
      >
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Resident")}
          <select
            aria-label={t("Resident")}
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value="">{t("Select a resident…")}</option>
            {residentOptions.map((resident) => (
              <option key={resident.id} value={resident.id}>
                {resident.email}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Property")}
          <select
            aria-label={t("Property")}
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
          {t("Ownership")}
          <select
            aria-label={t("Ownership")}
            value={ownershipType}
            onChange={(event) =>
              setOwnershipType(event.target.value as OwnershipType)
            }
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            {OWNERSHIP_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(ownershipLabel(type))}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <div className="sm:col-span-3">
            <Notice tone="red">{error}</Notice>
          </div>
        )}
        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
          >
            {saving ? t("Assigning…") : t("Assign resident")}
          </button>
        </div>
      </form>
    </SectionCard>
  );
}

export default AssignmentsSection;
