/**
 * Administrator global property overview tests (backlog task 17).
 *
 * The section is read-only, so the test covers the assembled tree: a community
 * with two buildings, one carrying a unit and a tag, and the empty notes for a
 * community and a building with nothing under them.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { jsonResponse, makeSession, renderWithProviders } from "../../test/helpers";
import { GlobalOverviewSection } from "./GlobalOverviewSection";

const COMMUNITIES = [
  { id: 1, name: "Residencial Norte" },
  { id: 2, name: "Residencial Sur" },
];
const BUILDINGS = [
  { id: 5, community_id: 1, name: "Torre A", tags: [{ id: 1, name: "priority" }] },
  { id: 6, community_id: 1, name: "Torre B", tags: [] },
];
const UNITS = [
  {
    id: 10,
    building_id: 5,
    identifier: "A-101",
    unit_type: "apartment",
    tags: [],
  },
];

/** Mock the three property endpoints the section reads. */
function mockApi() {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/communities")) {
        return jsonResponse(COMMUNITIES);
      }
      if (url.includes("/buildings")) {
        return jsonResponse(BUILDINGS);
      }
      if (url.includes("/units")) {
        return jsonResponse(UNITS);
      }
      throw new Error(`Unexpected request to ${url}`);
    });
  return { fetchMock };
}

describe("GlobalOverviewSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("assembles communities, buildings, and units", async () => {
    mockApi();
    renderWithProviders(
      <GlobalOverviewSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("overview-community-1")).toBeInTheDocument(),
    );

    const north = screen.getByTestId("overview-community-1");
    expect(north).toHaveTextContent("Residencial Norte");
    expect(screen.getByTestId("overview-building-5")).toHaveTextContent("Torre A");
    expect(screen.getByTestId("overview-unit-10")).toHaveTextContent("A-101");
    expect(screen.getByTestId("overview-building-5")).toHaveTextContent("#priority");
  });

  it("shows a note for a building with no units", async () => {
    mockApi();
    renderWithProviders(
      <GlobalOverviewSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("overview-building-6")).toBeInTheDocument(),
    );

    expect(screen.getByTestId("overview-building-6")).toHaveTextContent("No properties.");
  });

  it("shows a note for a community with no buildings", async () => {
    mockApi();
    renderWithProviders(
      <GlobalOverviewSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("overview-community-2")).toBeInTheDocument(),
    );

    expect(screen.getByTestId("overview-community-2")).toHaveTextContent(
      "No buildings.",
    );
  });

  it("filters the tree by community name", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <GlobalOverviewSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("overview-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );

    await user.type(
      screen.getByLabelText("Filter communities by name"),
      "sur",
    );

    expect(screen.queryByTestId("overview-community-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("overview-community-2")).toBeInTheDocument();
  });

  it("filters the tree by unit type and hides empty branches", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <GlobalOverviewSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("overview-community-1")).toBeInTheDocument(),
    );

    await user.selectOptions(
      screen.getByLabelText("Filter units by type"),
      "garage",
    );

    // The only unit is an apartment, so nothing matches and the tree is empty.
    await waitFor(() =>
      expect(screen.getByTestId("overview-match-count")).toHaveTextContent(
        "0 properties match.",
      ),
    );
    expect(
      screen.queryByTestId("overview-community-1"),
    ).not.toBeInTheDocument();
  });

  it("clears every filter", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <GlobalOverviewSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("overview-match-count")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Filter units by name"), "zzz");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByTestId("overview-match-count")).toHaveTextContent(
        "1 property matches.",
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
