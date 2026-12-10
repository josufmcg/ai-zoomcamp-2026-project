/**
 * Resident properties section tests (backlog task 25).
 *
 * Covers the filter row: the identifier search, the unit-type, ownership, and
 * tag selectors, the match count, and the "Clear filters" action. The list is
 * fetched once and filtered in memory, so the mocked API is only asked for the
 * units.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { jsonResponse, makeSession, renderWithProviders } from "../../test/helpers";
import { MyUnitsSection } from "./MyUnitsSection";

const UNITS = [
  {
    id: 1,
    building_id: 5,
    identifier: "A-101",
    unit_type: "apartment",
    tags: [],
    ownership_type: "owner",
  },
  {
    id: 2,
    building_id: 5,
    identifier: "G-01",
    unit_type: "garage",
    tags: [{ id: 9, name: "Downtown" }],
    ownership_type: "tenant",
  },
  {
    id: 3,
    building_id: 7,
    identifier: "S-01",
    unit_type: "storage",
    tags: [{ id: 9, name: "Downtown" }],
    ownership_type: "owner",
  },
];

/** Mock the resident unit endpoint. */
function mockApi() {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/auth/me/units")) {
        return jsonResponse(UNITS);
      }
      throw new Error(`Unexpected request to ${method} ${url}`);
    });
  return { fetchMock };
}

/** Render the section and wait for the units to arrive. */
async function renderSection() {
  mockApi();
  renderWithProviders(
    <MyUnitsSection />,
    makeSession("resident"),
    "/resident/units",
  );
  await waitFor(() => expect(screen.getByTestId("my-units")).toBeInTheDocument());
}

describe("MyUnitsSection filters", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists every unit and reports the match count", async () => {
    await renderSection();

    expect(
      within(screen.getByTestId("my-units")).getAllByTestId(/^unit-\d+$/),
    ).toHaveLength(3);
    expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
      "3 properties match.",
    );
  });

  it("narrows the list by identifier", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.type(screen.getByLabelText("Search by identifier"), "g-0");

    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );
    expect(screen.getByText("G-01")).toBeInTheDocument();
    expect(screen.queryByText("A-101")).not.toBeInTheDocument();
  });

  it("narrows the list by unit type", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.selectOptions(screen.getByLabelText("Filter by type"), "storage");

    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );
    expect(screen.getByText("S-01")).toBeInTheDocument();
  });

  it("narrows the list by ownership", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.selectOptions(
      screen.getByLabelText("Filter by ownership"),
      "tenant",
    );

    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );
    expect(screen.getByText("G-01")).toBeInTheDocument();
  });

  it("offers only the tags carried by the resident's units", async () => {
    await renderSection();

    const tagSelect = screen.getByLabelText("Filter by tag");
    expect(tagSelect).toHaveTextContent("Downtown");
    expect(tagSelect).not.toHaveTextContent("Block A");
  });

  it("narrows the list by tag", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.selectOptions(screen.getByLabelText("Filter by tag"), "9");

    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "2 properties match.",
      ),
    );
    expect(screen.queryByText("A-101")).not.toBeInTheDocument();
  });

  it("combines the filters", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.selectOptions(screen.getByLabelText("Filter by type"), "storage");
    await user.selectOptions(
      screen.getByLabelText("Filter by ownership"),
      "owner",
    );

    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );
    expect(screen.getByText("S-01")).toBeInTheDocument();
  });

  it("clears every filter and restores the full list", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.type(screen.getByLabelText("Search by identifier"), "g-0");
    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByTestId("unit-match-count")).toHaveTextContent(
        "3 properties match.",
      ),
    );
    expect(screen.getByLabelText("Search by identifier")).toHaveValue("");
  });

  it("hides the clear action while no filter is set", async () => {
    await renderSection();

    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });

  it("shows the empty message when nothing matches", async () => {
    const user = userEvent.setup();
    await renderSection();

    await user.type(screen.getByLabelText("Search by identifier"), "zzz");

    await waitFor(() =>
      expect(
        screen.getByText("You have no properties linked to you yet. Ask your manager for help."),
      ).toBeInTheDocument(),
    );
  });
});
