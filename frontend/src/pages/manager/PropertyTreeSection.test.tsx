/**
 * Manager property tree tests (backlog task 16).
 *
 * Covers the tree's filters and disclosure controls alongside the two
 * creation flows a manager uses most.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { jsonResponse, makeSession, renderWithProviders } from "../../test/helpers";
import { PropertyTreeSection } from "./PropertyTreeSection";

const COMMUNITIES = [
  { id: 1, name: "Riverside" },
  { id: 2, name: "Lakeside" },
];
const BUILDINGS = [
  { id: 5, community_id: 1, name: "Block A", tags: [{ id: 9, name: "Downtown" }] },
  { id: 7, community_id: 2, name: "Block B", tags: [] },
];
const UNITS = [
  { id: 10, building_id: 5, identifier: "A-101", unit_type: "apartment", tags: [] },
  { id: 11, building_id: 5, identifier: "G-01", unit_type: "garage", tags: [] },
  { id: 12, building_id: 7, identifier: "S-01", unit_type: "storage", tags: [] },
];
const TAGS = [{ id: 9, name: "Downtown" }];

/** Mock the property endpoints and capture writes. */
function mockApi() {
  const buildings: Array<Record<string, unknown>> = [];
  const units: Array<Record<string, unknown>> = [];
  const createdTags: Array<Record<string, unknown>> = [];
  const tags = [...TAGS];
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/buildings") && method === "POST") {
        const body = JSON.parse(String(init?.body));
        buildings.push(body);
        return jsonResponse({ id: 6, ...body, tags: [] }, { status: 201 });
      }
      if (url.endsWith("/units") && method === "POST") {
        const body = JSON.parse(String(init?.body));
        units.push(body);
        return jsonResponse({ id: 11, ...body, tags: [] }, { status: 201 });
      }
      if (url.endsWith("/tags") && method === "POST") {
        const body = JSON.parse(String(init?.body));
        createdTags.push(body);
        const tag = { id: 10 + tags.length, ...body };
        tags.push(tag);
        return jsonResponse(tag, { status: 201 });
      }
      if (url.includes("/buildings")) {
        return jsonResponse(BUILDINGS);
      }
      if (url.includes("/units")) {
        return jsonResponse(UNITS);
      }
      if (url.includes("/communities")) {
        return jsonResponse(COMMUNITIES);
      }
      if (url.includes("/tags")) {
        return jsonResponse(tags);
      }
      throw new Error(`Unexpected request to ${method} ${url}`);
    });
  return { fetchMock, buildings, units, createdTags };
}

describe("PropertyTreeSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts with community buildings and building units collapsed", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("community-1")).toBeInTheDocument());
    expect(screen.getByTestId("community-1")).toHaveTextContent("Riverside");
    const communityToggle = screen.getByRole("button", {
      name: "Show details for Riverside",
    });
    expect(communityToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("building-5")).not.toBeVisible();

    await user.click(communityToggle);
    expect(screen.getByTestId("building-5")).toHaveTextContent("Block A");
    const unitsToggle = screen.getByRole("button", {
      name: "Show units for Block A",
    });
    expect(unitsToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("unit-10")).not.toBeVisible();

    await user.click(unitsToggle);
    expect(screen.getByTestId("unit-10")).toHaveTextContent("A-101");
  });

  it("filters communities by a case-insensitive name", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("community-1")).toBeInTheDocument());
    await user.type(
      screen.getByRole("searchbox", { name: "Filter communities by name" }),
      "lake",
    );

    expect(screen.queryByTestId("community-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("community-2")).toHaveTextContent("Lakeside");
  });

  it("filters units by identifier and unit type", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("community-1")).toBeInTheDocument(),
    );
    await user.click(
      screen.getByRole("button", {
        name: "Show details for Riverside",
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Show units for Block A" }),
    );
    await waitFor(() => expect(screen.getByTestId("unit-10")).toBeInTheDocument());
    await user.type(
      screen.getByRole("searchbox", { name: "Filter units by name" }),
      "g-01",
    );

    expect(screen.getByTestId("unit-11")).toBeInTheDocument();
    expect(screen.queryByTestId("unit-10")).not.toBeInTheDocument();
    expect(screen.queryByTestId("community-2")).not.toBeInTheDocument();

    await user.clear(
      screen.getByRole("searchbox", { name: "Filter units by name" }),
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter units by type" }),
      "storage",
    );

    await user.click(
      screen.getByRole("button", {
        name: "Show details for Lakeside",
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Show units for Block B" }),
    );
    expect(screen.getByTestId("unit-12")).toBeInTheDocument();
    expect(screen.queryByTestId("unit-10")).not.toBeInTheDocument();
    expect(screen.queryByTestId("unit-11")).not.toBeInTheDocument();
  });

  it("collapses community details and building units independently", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await user.click(
      await screen.findByRole("button", {
        name: "Show details for Riverside",
      }),
    );
    const unitsToggle = screen.getByRole("button", {
      name: "Show units for Block A",
    });
    await user.click(unitsToggle);
    expect(screen.getByTestId("unit-10")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Hide units for Block A" }),
    );
    expect(screen.getByTestId("unit-10")).not.toBeVisible();

    await user.click(
      screen.getByRole("button", {
        name: "Hide details for Riverside",
      }),
    );
    expect(screen.getByTestId("building-5")).not.toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Show details for Riverside",
      }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps tag creation collapsed until requested", async () => {
    const user = userEvent.setup();
    const { createdTags } = mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await screen.findByTestId("community-1");
    const tagToggle = screen.getByText("New tag", { selector: "summary" });
    expect(tagToggle).toBeInTheDocument();
    expect(screen.getByLabelText("New tag")).not.toBeVisible();

    await user.click(tagToggle);
    expect(screen.getByLabelText("New tag")).toBeVisible();
    await user.type(screen.getByLabelText("New tag"), "Accessible");
    await user.click(screen.getByRole("button", { name: "Create tag" }));

    await waitFor(() => expect(createdTags).toEqual([{ name: "Accessible" }]));
    expect(await screen.findByText("#Accessible")).toBeInTheDocument();
  });

  it("creates a building in the chosen community", async () => {
    const user = userEvent.setup();
    const { buildings } = mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("community-1")).toBeInTheDocument());
    await user.click(
      screen.getByRole("button", {
        name: "Show details for Riverside",
      }),
    );

    await user.click(
      within(screen.getByTestId("community-1")).getByRole("button", {
        name: "Add building",
      }),
    );
    await user.type(screen.getByLabelText("Building name"), "Block B");
    await user.click(screen.getByRole("button", { name: "Create building" }));

    await waitFor(() => expect(buildings).toHaveLength(1));
    expect(buildings[0]).toMatchObject({
      community_id: 1,
      name: "Block B",
      tag_ids: [],
    });
  });

  it("creates a unit in the chosen building", async () => {
    const user = userEvent.setup();
    const { units } = mockApi();
    renderWithProviders(
      <PropertyTreeSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("community-1")).toBeInTheDocument());
    await user.click(
      screen.getByRole("button", {
        name: "Show details for Riverside",
      }),
    );
    await waitFor(() => expect(screen.getByTestId("building-5")).toBeInTheDocument());
    await user.click(
      screen.getByRole("button", { name: "Show units for Block A" }),
    );

    await user.click(
      within(screen.getByTestId("building-5")).getByRole("button", {
        name: "Add property",
      }),
    );
    await user.type(screen.getByLabelText("Property identifier"), "G-01");
    await user.selectOptions(screen.getByLabelText("Property type"), "garage");
    await user.click(screen.getByRole("button", { name: "Create property" }));

    await waitFor(() => expect(units).toHaveLength(1));
    expect(units[0]).toMatchObject({
      building_id: 5,
      identifier: "G-01",
      unit_type: "garage",
      tag_ids: [],
    });
  });
});
