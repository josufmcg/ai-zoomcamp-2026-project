/**
 * Manager initiatives (backlog task 16).
 *
 * Lists every initiative with its options and running ballot counts, and lets a
 * manager create a new one. The draft rules and the request body are built by
 * {@link ./initiativeScope}, so this component only owns the form state and
 * renders the eligibility filters it is handed.
 *
 * The scope is a filter over communities, buildings, property types, and tags. Its
 * keys combine with AND and leaving them all empty means "every property", which the
 * screen states explicitly so a manager cannot accidentally target the whole
 * portfolio when they meant one building.
 */

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { useAsync } from "../../hooks/useAsync";
import { useI18n } from "../../i18n/I18nContext";
import { governanceApi, propertyApi } from "../../services";
import {
  UNIT_TYPES,
  type Building,
  type Community,
  type Tag,
  type UnitType,
} from "../../types/property";
import type { Initiative, InitiativeOption } from "../../types/governance";
import {
  emptyDraft,
  isEveryUnit,
  isInitiativeValid,
  toCreatePayload,
  validateInitiative,
  type InitiativeDraft,
  type ScopeSelection,
} from "./initiativeScope";
import {
  applyManagerInitiativeFilters,
  emptyManagerInitiativeFilters,
  INITIATIVE_STATES,
  initiativeStateLabel,
  isManagerInitiativeFilterActive,
  type InitiativeState,
  type ManagerInitiativeFilters,
  type ScopeFilterKind,
} from "./managerInitiativeFilter";
import { formatDate, unitTypeLabel } from "../format";
import {
  AsyncSection,
  Notice,
  SectionCard,
  StatusBadge,
} from "../components";
import { TagChecklist } from "./TagChecklist";
import { toggleId } from "./tagSelection";

/** Shared styling for the filter inputs. */
const FIELD_CLASS =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

/** Today as an ISO `YYYY-MM-DD` string. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Ballot tally per option for one initiative. */
function OptionTally({ options }: { options: InitiativeOption[] }) {
  return (
    <ul className="mt-3 flex flex-col gap-1" data-testid="initiative-options">
      {options.map((option) => (
        <li
          key={option.id}
          className="flex items-center justify-between rounded bg-slate-50 px-3 py-1.5 text-sm dark:bg-slate-900/40"
        >
          <span className="text-slate-700 dark:text-slate-300">
            {option.label}
          </span>
          <span
            className="font-medium text-slate-900 dark:text-slate-100"
            data-testid={`option-votes-${option.id}`}
          >
            {option.votes}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Read-only summary of an initiative's eligible scope. */
function ScopeSummary({ scope }: { scope: Initiative["scope"] }) {
  const { t } = useI18n();
  const parts: string[] = [];
  if (scope.community_ids.length > 0) {
    parts.push(`${t("communities")} ${scope.community_ids.join(", ")}`);
  }
  if (scope.building_ids.length > 0) {
    parts.push(`${t("buildings")} ${scope.building_ids.join(", ")}`);
  }
  if (scope.unit_types.length > 0) {
    parts.push(scope.unit_types.map((type) => t(unitTypeLabel(type))).join(", "));
  }
  if (scope.tag_ids.length > 0) {
    parts.push(`${t("tags")} ${scope.tag_ids.join(", ")}`);
  }
  return (
    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
      {t("Eligible")}: {parts.length === 0 ? t("every property") : parts.join(" · ")}
    </p>
  );
}

/** The create-initiative form. */
function NewInitiativeForm({ onCreated }: { onCreated: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<InitiativeDraft>(() =>
    emptyDraft(todayIso()),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCommunities = useCallback(() => propertyApi.listCommunities(), []);
  const communities = useAsync<Community[]>(loadCommunities);
  const loadBuildings = useCallback(() => propertyApi.listBuildings(), []);
  const buildings = useAsync<Building[]>(loadBuildings);
  const loadTags = useCallback(() => propertyApi.listTags(), []);
  const tags = useAsync<Tag[]>(loadTags);

  const problems = useMemo(() => validateInitiative(draft), [draft]);

  function patch(update: Partial<InitiativeDraft>) {
    setDraft((current) => ({ ...current, ...update }));
  }

  function patchScope(update: Partial<ScopeSelection>) {
    setDraft((current) => ({
      ...current,
      scope: { ...current.scope, ...update },
    }));
  }

  function setOption(index: number, value: string) {
    setDraft((current) => {
      const optionLabels = [...current.optionLabels];
      optionLabels[index] = value;
      return { ...current, optionLabels };
    });
  }

  function addOption() {
    setDraft((current) => ({
      ...current,
      optionLabels: [...current.optionLabels, ""],
    }));
  }

  function removeOption(index: number) {
    setDraft((current) => ({
      ...current,
      optionLabels: current.optionLabels.filter((_, i) => i !== index),
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !isInitiativeValid(draft)) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await governanceApi.createInitiative(toCreatePayload(draft));
      setDraft(emptyDraft(todayIso()));
      onCreated();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to create initiative.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="mb-6 flex flex-col gap-3 rounded-md border border-slate-200 p-4 dark:border-slate-700"
      onSubmit={handleSubmit}
    >
      <div className="flex justify-end">
        <Link
          to="/manager/initiatives"
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          {t("Cancel")}
        </Link>
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
        {t("Title")}
        <input
          type="text"
          aria-label={t("Initiative title")}
          value={draft.title}
          maxLength={200}
          onChange={(event) => patch({ title: event.target.value })}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
        {t("Description")}
        <textarea
          aria-label={t("Initiative description")}
          rows={3}
          value={draft.description}
          maxLength={4000}
          onChange={(event) => patch({ description: event.target.value })}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Opens")}
          <input
            type="date"
            aria-label={t("Opens at")}
            value={draft.opensAt}
            onChange={(event) => patch({ opensAt: event.target.value })}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Closes")}
          <input
            type="date"
            aria-label={t("Closes at")}
            value={draft.closesAt}
            onChange={(event) => patch({ closesAt: event.target.value })}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
      </div>

      <fieldset>
        <legend className="text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Options")}
        </legend>
        <div className="mt-1 flex flex-col gap-2">
          {draft.optionLabels.map((label, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                type="text"
                aria-label={`${t("Option")} ${index + 1}`}
                value={label}
                maxLength={200}
                onChange={(event) => setOption(index, event.target.value)}
                className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              />
              {draft.optionLabels.length > 2 && (
                <button
                  type="button"
                  onClick={() => removeOption(index)}
                  className="text-xs font-medium text-red-700 underline dark:text-red-300"
                >
                  {t("Remove")}
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addOption}
          className="mt-2 text-xs font-medium text-slate-600 underline hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
        >
          {t("Add option")}
        </button>
      </fieldset>

      <fieldset className="rounded-md border border-slate-200 p-3 dark:border-slate-700">
        <legend className="px-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Eligible properties")}
        </legend>
        <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
          {isEveryUnit(draft.scope)
            ? t("No filters — every property is eligible to vote.")
            : t("Only properties matching all of the filters below may vote.")}
        </p>
        <div className="flex flex-col gap-3">
          <div>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {t("Communities")}
            </span>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {(communities.data ?? []).map((community) => (
                <label
                  key={community.id}
                  className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={draft.scope.communityIds.includes(community.id)}
                    onChange={() =>
                      patchScope({
                        communityIds: toggleId(
                          draft.scope.communityIds,
                          community.id,
                        ),
                      })
                    }
                  />
                  {community.name}
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {t("Buildings")}
            </span>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {(buildings.data ?? []).map((building) => (
                <label
                  key={building.id}
                  className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={draft.scope.buildingIds.includes(building.id)}
                    onChange={() =>
                      patchScope({
                        buildingIds: toggleId(
                          draft.scope.buildingIds,
                          building.id,
                        ),
                      })
                    }
                  />
                  {building.name}
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {t("Property types")}
            </span>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {UNIT_TYPES.map((type: UnitType) => (
                <label
                  key={type}
                  className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={draft.scope.unitTypes.includes(type)}
                    onChange={() =>
                      patchScope({
                        unitTypes: toggleId(
                          draft.scope.unitTypes,
                          type,
                        ),
                      })
                    }
                  />
                  {t(unitTypeLabel(type))}
                </label>
              ))}
            </div>
          </div>

          <TagChecklist
            tags={tags.data ?? []}
            selected={draft.scope.tagIds}
            onToggle={(tagId) =>
              patchScope({ tagIds: toggleId(draft.scope.tagIds, tagId) })
            }
          />
        </div>
      </fieldset>

      {problems.length > 0 && (
        <Notice tone="red">
          <ul className="list-disc pl-5">
            {problems.map((problem) => (
              <li key={problem}>{t(problem)}</li>
            ))}
          </ul>
        </Notice>
      )}
      {error && <Notice tone="red">{error}</Notice>}

      <div>
        <button
          type="submit"
          disabled={saving || problems.length > 0}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {saving ? t("Creating…") : t("Create initiative")}
        </button>
      </div>
    </form>
  );
}

export function NewInitiativeSection({
  onCreated,
}: {
  onCreated: () => void;
}) {
  return <NewInitiativeForm onCreated={onCreated} />;
}

export function InitiativesSection() {
  const { language, t } = useI18n();
  const [filters, setFilters] = useState<ManagerInitiativeFilters>(
    emptyManagerInitiativeFilters,
  );

  const loadInitiatives = useCallback(
    () =>
      governanceApi.listInitiatives({
        isOpen:
          filters.state === "all" ? undefined : filters.state === "open",
        query: filters.query.trim() || undefined,
      }),
    [filters.state, filters.query],
  );
  const initiatives = useAsync<Initiative[]>(loadInitiatives, [
    filters.state,
    filters.query,
  ]);

  const loadCommunities = useCallback(() => propertyApi.listCommunities(), []);
  const communities = useAsync<Community[]>(loadCommunities);
  const loadBuildings = useCallback(() => propertyApi.listBuildings(), []);
  const buildings = useAsync<Building[]>(loadBuildings);
  const loadTags = useCallback(() => propertyApi.listTags(), []);
  const tags = useAsync<Tag[]>(loadTags);

  const rows = useMemo(() => initiatives.data ?? [], [initiatives.data]);
  const visible = useMemo(
    () => applyManagerInitiativeFilters(rows, filters),
    [rows, filters],
  );
  const active = isManagerInitiativeFilterActive(filters);

  function patch(update: Partial<ManagerInitiativeFilters>) {
    setFilters((current) => ({ ...current, ...update }));
  }

  /** The scope selector's value, encoded as `kind:value` so one control drives both. */
  const scopeValue =
    filters.scope === null
      ? ""
      : `${filters.scope.kind}:${String(filters.scope.value)}`;

  function setScope(encoded: string) {
    if (encoded === "") {
      patch({ scope: null });
      return;
    }
    const [kind, raw] = encoded.split(":");
    patch({
      scope: {
        kind: kind as ScopeFilterKind,
        value: kind === "unit_type" ? (raw as UnitType) : Number(raw),
      },
    });
  }

  return (
    <SectionCard
      title="Initiatives"
      description="Community votes and their ballot counts. Create one with options and an eligible property scope."
      actions={
        <Link
          to="/manager/initiatives/new"
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {t("New initiative")}
        </Link>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by state")}
          <select
            aria-label={t("Filter by state")}
            value={filters.state}
            onChange={(event) =>
              patch({ state: event.target.value as InitiativeState })
            }
            className={FIELD_CLASS}
          >
            {INITIATIVE_STATES.map((state) => (
              <option key={state} value={state}>
                {t(initiativeStateLabel(state))}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Search by title or description")}
          <input
            type="search"
            aria-label={t("Search by title or description")}
            value={filters.query}
            onChange={(event) => patch({ query: event.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
          {t("Filter by eligible scope")}
          <select
            aria-label={t("Filter by eligible scope")}
            value={scopeValue}
            onChange={(event) => setScope(event.target.value)}
            className={FIELD_CLASS}
          >
            <option value="">{t("Any eligible scope")}</option>
            <optgroup label={t("Communities")}>
              {(communities.data ?? []).map((community) => (
                <option key={`community:${community.id}`} value={`community:${community.id}`}>
                  {community.name}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("Buildings")}>
              {(buildings.data ?? []).map((building) => (
                <option key={`building:${building.id}`} value={`building:${building.id}`}>
                  {building.name}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("Property types")}>
              {UNIT_TYPES.map((type) => (
                <option key={`unit_type:${type}`} value={`unit_type:${type}`}>
                  {t(unitTypeLabel(type))}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("Tags")}>
              {(tags.data ?? []).map((tag) => (
                <option key={`tag:${tag.id}`} value={`tag:${tag.id}`}>
                  #{tag.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-sm text-slate-600 dark:text-slate-400"
          data-testid="initiative-match-count"
        >
          {visible.length === 1
            ? t("{{count}} initiative matches.", { count: visible.length })
            : t("{{count}} initiatives match.", { count: visible.length })}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(emptyManagerInitiativeFilters())}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {t("Clear filters")}
          </button>
        )}
      </div>

      <AsyncSection
        state={initiatives}
        emptyMessage="No initiatives have been created yet."
        isEmpty={() => visible.length === 0}
        render={() => (
          <ul className="flex flex-col gap-4" data-testid="initiative-list">
            {visible.map((initiative) => (
              <li
                key={initiative.id}
                className="rounded-md border border-slate-200 p-4 dark:border-slate-700"
                data-testid={`initiative-${initiative.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {initiative.title}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {formatDate(initiative.opens_at, language)} –{" "}
                      {formatDate(initiative.closes_at, language)}
                    </p>
                    <ScopeSummary scope={initiative.scope} />
                  </div>
                  <StatusBadge
                    label={initiative.is_open ? "Open" : "Closed"}
                    tone={initiative.is_open ? "green" : "slate"}
                  />
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">
                  {initiative.description}
                </p>
                <OptionTally options={initiative.options} />
              </li>
            ))}
          </ul>
        )}
      />
    </SectionCard>
  );
}

export default InitiativesSection;
