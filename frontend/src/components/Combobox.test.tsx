/**
 * Searchable combobox tests.
 *
 * The manager assignment form uses this component for the resident and unit
 * pickers, so the tests cover the behaviour those screens depend on: filtering
 * by label and hint, choosing an option, clearing a selection, and the
 * keyboard path through the listbox.
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { I18nProvider } from "../i18n/I18nProvider";
import { Combobox } from "./Combobox";
import { filterOptions, type ComboboxOption } from "./comboboxOptions";

const OPTIONS: ComboboxOption[] = [
  { value: "1", label: "Ana Alonso", hint: "ana@efinges.test" },
  { value: "2", label: "Bea Bermejo", hint: "bea@efinges.test" },
  { value: "3", label: "Carol Cabrera" },
];

function renderCombobox(props: Partial<Parameters<typeof Combobox>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <I18nProvider>
      <Combobox
        label="Resident"
        placeholder="Search residents…"
        options={OPTIONS}
        value=""
        onChange={onChange}
        {...props}
      />
    </I18nProvider>,
  );
  return { onChange };
}

describe("filterOptions", () => {
  it("returns every option for an empty query", () => {
    expect(filterOptions(OPTIONS, "   ")).toHaveLength(3);
  });

  it("matches the label case-insensitively", () => {
    expect(filterOptions(OPTIONS, "alonso").map((o) => o.value)).toEqual(["1"]);
  });

  it("matches the hint so an email search finds the person", () => {
    expect(filterOptions(OPTIONS, "bea@").map((o) => o.value)).toEqual(["2"]);
  });

  it("returns nothing when no option matches", () => {
    expect(filterOptions(OPTIONS, "zzz")).toEqual([]);
  });
});

describe("Combobox", () => {
  it("shows the placeholder until an option is chosen", () => {
    renderCombobox();

    expect(screen.getByLabelText("Resident")).toHaveTextContent("Search residents…");
  });

  it("shows the selected option's label", () => {
    renderCombobox({ value: "2" });

    expect(screen.getByLabelText("Resident")).toHaveTextContent("Bea Bermejo");
  });

  it("filters the list as the user types and reports the choice", async () => {
    const user = userEvent.setup();
    const { onChange } = renderCombobox();

    await user.click(screen.getByLabelText("Resident"));
    await user.type(screen.getByRole("combobox", { name: "Resident" }), "carol");
    await user.click(await screen.findByRole("option", { name: /Carol Cabrera/ }));

    expect(onChange).toHaveBeenCalledWith("3");
  });

  it("shows the empty message when nothing matches", async () => {
    const user = userEvent.setup();
    renderCombobox({ emptyMessage: "No residents match your search." });

    await user.click(screen.getByLabelText("Resident"));
    await user.type(screen.getByRole("combobox", { name: "Resident" }), "zzz");

    expect(
      await screen.findByText("No residents match your search."),
    ).toBeInTheDocument();
  });

  it("selects the highlighted option with the keyboard", async () => {
    const user = userEvent.setup();
    const { onChange } = renderCombobox();

    await user.click(screen.getByLabelText("Resident"));
    const input = screen.getByRole("combobox", { name: "Resident" });
    await user.type(input, "bea");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenCalledWith("2");
  });

  it("clears the selection without reopening the search", async () => {
    const user = userEvent.setup();
    const { onChange } = renderCombobox({ value: "1" });

    await user.click(screen.getByRole("button", { name: "Clear selection" }));

    expect(onChange).toHaveBeenCalledWith("");
  });

  it("reports the raw query so a server-backed caller can search", async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    renderCombobox({ onQueryChange });

    await user.click(screen.getByLabelText("Resident"));
    await user.type(screen.getByRole("combobox", { name: "Resident" }), "ana");

    expect(onQueryChange).toHaveBeenLastCalledWith("ana");
  });
});
