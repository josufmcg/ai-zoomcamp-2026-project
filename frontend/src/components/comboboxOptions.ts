/**
 * Option model and filtering for the searchable combobox.
 *
 * Kept out of the component file so the component module exports only
 * components (the fast-refresh rule), and so the filtering is a plain function
 * that can be tested without rendering.
 */

/** One selectable entry. `label` is what the user reads and searches. */
export interface ComboboxOption {
  value: string;
  label: string;
  /** Extra text shown under the label and included in the search. */
  hint?: string;
}

/**
 * Filter options for a query.
 *
 * The default matches the label and hint case-insensitively. A caller that
 * searches on the server passes its own function and ignores `options`.
 */
export type ComboboxFilter = (
  options: readonly ComboboxOption[],
  query: string,
) => ComboboxOption[];

/** Default in-memory filter: case-insensitive substring over label and hint. */
export function filterOptions(
  options: readonly ComboboxOption[],
  query: string,
): ComboboxOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return [...options];
  }
  return options.filter(
    (option) =>
      option.label.toLowerCase().includes(needle) ||
      (option.hint ?? "").toLowerCase().includes(needle),
  );
}
