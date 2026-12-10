/**
 * Manager assignments section tests (backlog task 16).
 *
 * Covers the resident directory picker and the assign/remove actions: the form
 * sends the selected resident, unit, and ownership flag, and the remove button
 * deletes the assignment.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  jsonResponse,
  makeSession,
  renderApp,
  renderWithProviders,
} from "../../test/helpers";
import {
  AssignmentsSection,
} from "./AssignmentsSection";

const RESIDENTS = [
  {
    id: 3,
    email: "ana@efinges.test",
    full_name: "Ana Alonso",
    role: "resident",
    is_active: true,
  },
];
const UNITS = [
  { id: 10, building_id: 5, identifier: "A-101", unit_type: "apartment", tags: [] },
];
const BUILDINGS = [
  { id: 5, community_id: 1, name: "Block A", tags: [] },
  { id: 7, community_id: 2, name: "Block B", tags: [] },
];
const COMMUNITIES = [
  { id: 1, name: "Riverside" },
  { id: 2, name: "Lakeside" },
];
const ASSIGNMENTS = [
  {
    id: 20,
    user_id: 3,
    unit_id: 10,
    ownership_type: "owner",
    user: {
      id: 3,
      email: "ana@efinges.test",
      full_name: "Ana Alonso",
      role: "resident",
      is_active: true,
    },
    unit: { id: 10, building_id: 5, identifier: "A-101", unit_type: "apartment", tags: [] },
  },
  {
    id: 21,
    user_id: 4,
    unit_id: 11,
    ownership_type: "tenant",
    user: { id: 4, email: "bob@efinges.test", role: "resident", is_active: true },
    unit: { id: 11, building_id: 7, identifier: "G-01", unit_type: "garage", tags: [] },
  },
];

/** Mock the endpoints the section uses and capture writes. */
function mockApi(assignments: unknown[] = ASSIGNMENTS) {
  const created: Array<Record<string, unknown>> = [];
  const deleted: number[] = [];
  const residentSearches: string[] = [];
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.includes("/assignments") && method === "POST") {
        created.push(JSON.parse(String(init?.body)));
        return jsonResponse(ASSIGNMENTS[0], { status: 201 });
      }
      if (url.includes("/assignments/") && method === "DELETE") {
        deleted.push(Number(url.split("/").pop()));
        return jsonResponse(null, { status: 204 });
      }
      if (url.includes("/assignments")) {
        return jsonResponse(assignments);
      }
      if (url.includes("/residents")) {
        const search = new URL(url, "http://localhost").searchParams.get("search");
        residentSearches.push(search ?? "");
        return jsonResponse(RESIDENTS);
      }
      if (url.includes("/buildings")) {
        return jsonResponse(BUILDINGS);
      }
      if (url.includes("/communities")) {
        return jsonResponse(COMMUNITIES);
      }
      if (url.includes("/units")) {
        return jsonResponse(UNITS);
      }
      throw new Error(`Unexpected request to ${method} ${url}`);
    });
  return { fetchMock, created, deleted, residentSearches };
}

describe("AssignmentsSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists an assignment with the resident and unit", async () => {
    mockApi();
    renderWithProviders(
      <AssignmentsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("assignment-20")).toBeInTheDocument());
    expect(screen.getByTestId("assignment-20")).toHaveTextContent("Ana Alonso");
    expect(screen.getByTestId("assignment-20")).toHaveTextContent("ana@efinges.test");
    expect(screen.getByTestId("assignment-20")).toHaveTextContent("A-101");
    expect(screen.getByTestId("assignment-20")).toHaveTextContent("Owner");
  });

  it("keeps the assignment form off the list and links to its creation view", async () => {
    mockApi();
    renderWithProviders(
      <AssignmentsSection />,
      makeSession("manager"),
      "/manager/assignments",
    );

    expect(screen.queryByLabelText("Resident")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Assign resident" }),
    ).toHaveAttribute("href", "/manager/assignments/new");
  });

  it("creates an assignment from its dedicated view and returns to the list", async () => {
    const user = userEvent.setup();
    const { created } = mockApi([]);
    renderApp(makeSession("manager"), "/manager/assignments/new");

    await waitFor(() =>
      expect(screen.getByLabelText("Resident")).toHaveTextContent("Search residents"),
    );

    await user.click(screen.getByLabelText("Resident"));
    await user.click(await screen.findByRole("option", { name: /Ana Alonso/ }));
    await user.selectOptions(screen.getByLabelText("Community"), "1");
    await user.selectOptions(screen.getByLabelText("Building"), "5");
    await user.click(screen.getByLabelText("Property"));
    await user.click(await screen.findByRole("option", { name: /A-101/ }));
    await user.selectOptions(screen.getByLabelText("Ownership"), "tenant");
    await user.click(screen.getByRole("button", { name: "Assign resident" }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({
      user_id: 3,
      unit_id: 10,
      ownership_type: "tenant",
    });
    expect(
      await screen.findByRole("link", { name: "Assign resident" }),
    ).toHaveAttribute("href", "/manager/assignments/new");
  });

  it("searches residents by name on the server as the user types", async () => {
    const user = userEvent.setup();
    const { residentSearches } = mockApi([]);
    renderApp(makeSession("manager"), "/manager/assignments/new");

    await waitFor(() =>
      expect(screen.getByLabelText("Resident")).toHaveTextContent("Search residents"),
    );

    await user.click(screen.getByLabelText("Resident"));
    await user.type(screen.getByRole("combobox", { name: "Resident" }), "alonso");

    await waitFor(() => expect(residentSearches).toContain("alonso"));
  });

  it("narrows the property choice by community and building", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mockApi([]);
    renderApp(makeSession("manager"), "/manager/assignments/new");

    await waitFor(() =>
      expect(screen.getByLabelText("Community")).toBeInTheDocument(),
    );

    // The unit search stays disabled until a building is chosen.
    expect(screen.getByLabelText("Property")).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Community"), "1");
    await waitFor(() =>
      expect(screen.getByLabelText("Building")).not.toBeDisabled(),
    );
    await user.selectOptions(screen.getByLabelText("Building"), "5");

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/units?building_id=5"),
        ),
      ).toBe(true),
    );
    expect(screen.getByLabelText("Property")).not.toBeDisabled();
  });

  it("filters the property list in memory as the user types", async () => {
    const user = userEvent.setup();
    mockApi([]);
    renderApp(makeSession("manager"), "/manager/assignments/new");

    await waitFor(() =>
      expect(screen.getByLabelText("Community")).toBeInTheDocument(),
    );

    await user.selectOptions(screen.getByLabelText("Community"), "1");
    await user.selectOptions(screen.getByLabelText("Building"), "5");
    await user.click(screen.getByLabelText("Property"));
    await user.type(screen.getByRole("combobox", { name: "Property" }), "zzz");

    expect(
      await screen.findByText("No properties match your search."),
    ).toBeInTheDocument();
  });

  it("removes an assignment", async () => {
    const user = userEvent.setup();
    const { deleted } = mockApi();
    renderWithProviders(
      <AssignmentsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("assignment-20")).toBeInTheDocument());
    await user.click(
      within(screen.getByTestId("assignment-20")).getByRole("button", {
        name: "Remove",
      }),
    );

    await waitFor(() => expect(deleted).toEqual([20]));
  });

  it("sends the text and ownership filters to the API", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mockApi();
    renderWithProviders(
      <AssignmentsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("assignment-match-count")).toHaveTextContent(
        "2 assignments match.",
      ),
    );

    await user.type(
      screen.getByLabelText("Search by resident or property"),
      "ana",
    );
    await user.selectOptions(
      screen.getByLabelText("Filter by ownership"),
      "tenant",
    );

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => {
          const url = String(input);
          return url.includes("q=ana") && url.includes("ownership_type=tenant");
        }),
      ).toBe(true),
    );
  });

  it("filters by community in memory", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <AssignmentsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("assignment-match-count")).toHaveTextContent(
        "2 assignments match.",
      ),
    );

    // Assignment 20 is in building 5 (community 1); assignment 21 in building 7
    // (community 2).
    await user.selectOptions(screen.getByLabelText("Filter by community"), "2");

    await waitFor(() =>
      expect(screen.getByTestId("assignment-match-count")).toHaveTextContent(
        "1 assignment matches.",
      ),
    );
    expect(screen.getByTestId("assignment-21")).toBeInTheDocument();
    expect(screen.queryByTestId("assignment-20")).not.toBeInTheDocument();
  });

  it("clears every filter", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <AssignmentsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("assignment-match-count")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Filter by community"), "2");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByTestId("assignment-match-count")).toHaveTextContent(
        "2 assignments match.",
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
