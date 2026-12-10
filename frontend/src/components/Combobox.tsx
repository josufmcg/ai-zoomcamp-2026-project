/**
 * Searchable single-select combobox (manager screens).
 *
 * A native `<select>` is fine for a handful of options, but the manager
 * assignment form lists every resident and every unit in the firm, which grows
 * without bound. This component replaces those selects with a typeahead: the
 * user types to filter, the matches appear in a listbox, and the chosen option
 * is shown as a button that reopens the search.
 *
 * It is deliberately dependency-free and follows the WAI-ARIA combobox pattern
 * (a text input with `role="combobox"`, `aria-expanded`, and
 * `aria-activedescendant` pointing at the highlighted `role="option"`), so it
 * stays keyboard- and screen-reader-accessible without a UI library.
 *
 * Filtering is done by the caller through `filter`, so the same component
 * serves an in-memory list (units) and a server-side search (residents).
 */

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { useI18n } from "../i18n/I18nContext";
import {
  filterOptions,
  type ComboboxFilter,
  type ComboboxOption,
} from "./comboboxOptions";

export function Combobox({
  options,
  value,
  onChange,
  label,
  placeholder,
  emptyMessage,
  filter = filterOptions,
  onQueryChange,
  loading = false,
  disabled = false,
}: {
  /** The options to offer. May be a server-filtered page when `filter` is set. */
  options: readonly ComboboxOption[];
  /** The selected option's value, or `""` for no selection. */
  value: string;
  /** Called with the chosen value, or `""` when the selection is cleared. */
  onChange: (value: string) => void;
  /** Accessible name of the control, also used as the visible field label. */
  label: string;
  /** Placeholder shown in the search input. */
  placeholder?: string;
  /** Message shown when the query matches nothing. */
  emptyMessage?: string;
  /** Filter applied to `options` for the current query. */
  filter?: ComboboxFilter;
  /**
   * Called with the raw query on every keystroke.
   *
   * A server-backed caller uses this to fetch matches; the returned `options`
   * are then shown as-is, so `filter` should be the identity function.
   */
  onQueryChange?: (query: string) => void;
  /** True while a server-backed search is in flight. */
  loading?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rawActiveIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const selected = useMemo(
    () => options.find((option) => option.value === value) ?? null,
    [options, value],
  );

  const matches = useMemo(() => filter(options, query), [filter, options, query]);

  // Clamp the highlight during render rather than in an effect: the match list
  // can shrink while the popup is open, and a synchronous setState in an effect
  // would cause a cascading render.
  const activeIndex =
    matches.length === 0 ? 0 : Math.min(rawActiveIndex, matches.length - 1);

  // Close the popup when focus or a click leaves the component, so it never
  // stays open behind another control.
  useEffect(() => {
    if (!open) {
      return;
    }
    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  function openSearch() {
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
    onQueryChange?.("");
    // Focus after the input mounts.
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function choose(option: ComboboxOption) {
    onChange(option.value);
    setOpen(false);
    setQuery("");
  }

  function clear() {
    onChange("");
    setQuery("");
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(
        matches.length === 0 ? 0 : (activeIndex + 1) % matches.length,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(
        matches.length === 0
          ? 0
          : (activeIndex - 1 + matches.length) % matches.length,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = matches[activeIndex];
      if (option) {
        choose(option);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  }

  const activeOptionId =
    open && matches.length > 0 ? `${listboxId}-option-${activeIndex}` : undefined;

  return (
    <div className="flex flex-col gap-1 text-sm font-medium text-slate-700 dark:text-slate-300">
      <span id={`${listboxId}-label`}>{t(label)}</span>
      <div ref={containerRef} className="relative">
        {open ? (
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={t(label)}
            aria-expanded
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            value={query}
            placeholder={placeholder ? t(placeholder) : undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              onQueryChange?.(event.target.value);
            }}
            onKeyDown={handleKeyDown}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          />
        ) : (
          <button
            type="button"
            aria-label={t(label)}
            aria-haspopup="listbox"
            aria-expanded={false}
            disabled={disabled}
            onClick={openSearch}
            className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-left text-slate-900 outline-none transition hover:border-slate-400 focus:border-slate-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-500"
          >
            <span className={selected ? "" : "text-slate-500 dark:text-slate-400"}>
              {selected ? selected.label : t(placeholder ?? "Select…")}
            </span>
            <span className="flex items-center gap-1">
              {selected && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={t("Clear selection")}
                  onClick={(event) => {
                    event.stopPropagation();
                    clear();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.stopPropagation();
                      clear();
                    }
                  }}
                  className="rounded px-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  ×
                </span>
              )}
              <span aria-hidden className="text-slate-400">
                ▾
              </span>
            </span>
          </button>
        )}

        {open && (
          <ul
            id={listboxId}
            role="listbox"
            aria-labelledby={`${listboxId}-label`}
            className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-600 dark:bg-slate-800"
          >
            {loading && (
              <li className="px-3 py-2 text-sm text-slate-500 dark:text-slate-400">
                {t("Loading…")}
              </li>
            )}
            {!loading && matches.length === 0 && (
              <li className="px-3 py-2 text-sm text-slate-500 dark:text-slate-400">
                {t(emptyMessage ?? "No matches.")}
              </li>
            )}
            {!loading &&
              matches.map((option, index) => (
                <li
                  key={option.value}
                  id={`${listboxId}-option-${index}`}
                  role="option"
                  aria-selected={option.value === value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option)}
                  className={`cursor-pointer px-3 py-2 text-sm ${
                    index === activeIndex
                      ? "bg-slate-100 dark:bg-slate-700"
                      : ""
                  }`}
                >
                  <span className="block text-slate-900 dark:text-slate-100">
                    {option.label}
                  </span>
                  {option.hint && (
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {option.hint}
                    </span>
                  )}
                </li>
              ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default Combobox;
