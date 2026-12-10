/**
 * Resident incidence section tests.
 *
 * Covers the compact list and the dedicated report flow, including returning
 * to the list after creating an incidence.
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
import { MyIncidencesSection } from "./MyIncidencesSection";

const UNITS = [
  { id: 10, building_id: 5, identifier: "A-101", unit_type: "apartment", tags: [] },
];

const INCIDENCES = [
  {
    id: 1,
    unit_id: 10,
    unit_identifier: "A-101",
    created_by_id: 1,
    created_by_email: "resident@efinges.test",
    title: "Leaking tap",
    description: "The kitchen tap drips.",
    status: "submitted",
    created_at: "2026-01-01T10:00:00Z",
    comments: [],
  },
  {
    id: 2,
    unit_id: 11,
    unit_identifier: "G-01",
    created_by_id: 1,
    created_by_email: "resident@efinges.test",
    title: "Broken door",
    description: "The garage door sticks.",
    status: "closed",
    created_at: "2026-03-01T10:00:00Z",
    comments: [],
  },
  {
    id: 3,
    unit_id: 10,
    unit_identifier: "A-101",
    created_by_id: 1,
    created_by_email: "resident@efinges.test",
    title: "Noisy pipes",
    description: "Pipes bang at night.",
    status: "in progress",
    created_at: "2026-02-01T10:00:00Z",
    comments: [],
  },
];

/** Mock resident incidence/unit reads and capture new-incidence requests. */
function mockApi(incidences: unknown = []) {
  const created: Array<Record<string, unknown>> = [];
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/incidences") && method === "POST") {
        created.push(JSON.parse(String(init?.body)));
        return jsonResponse({ id: 1 }, { status: 201 });
      }
      if (url.includes("/incidences")) {
        return jsonResponse(incidences);
      }
      if (url.includes("/auth/me/units")) {
        return jsonResponse(UNITS);
      }
      throw new Error(`Unexpected request to ${method} ${url}`);
    });
  return { fetchMock, created };
}

describe("MyIncidencesSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the report form off the list and links to its creation view", () => {
    mockApi();
    renderWithProviders(
      <MyIncidencesSection />,
      makeSession("resident"),
      "/resident/incidences",
    );

    expect(screen.queryByLabelText("Property")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New incidence" })).toHaveAttribute(
      "href",
      "/resident/incidences/new",
    );
  });

  it("reports an incidence from its dedicated view and returns to the list", async () => {
    const user = userEvent.setup();
    const { created } = mockApi();
    renderApp(makeSession("resident"), "/resident/incidences/new");

    await waitFor(() =>
      expect(screen.getByLabelText("Property")).toHaveTextContent("A-101"),
    );
    await user.selectOptions(screen.getByLabelText("Property"), "10");
    await user.type(screen.getByLabelText("Title"), "Leaking tap");
    await user.type(screen.getByLabelText("Description"), "Water is dripping.");
    await user.click(screen.getByRole("button", { name: "Submit incidence" }));

    await waitFor(() =>
      expect(created).toEqual([
        {
          unit_id: 10,
          title: "Leaking tap",
          description: "Water is dripping.",
        },
      ]),
    );
    expect(
      await screen.findByRole("link", { name: "New incidence" }),
    ).toHaveAttribute("href", "/resident/incidences/new");
  });

  it("sends the text, status, and date filters to the API", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mockApi();
    renderWithProviders(
      <MyIncidencesSection />,
      makeSession("resident"),
      "/resident/incidences",
    );

    await waitFor(() =>
      expect(screen.getByTestId("incidence-match-count")).toBeInTheDocument(),
    );
    await user.type(
      screen.getByLabelText("Search by title or description"),
      "leak",
    );
    await user.selectOptions(screen.getByLabelText("Filter by status"), "closed");
    await user.type(screen.getByLabelText("Created from"), "2026-01-01");

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => {
          const url = String(input);
          return (
            url.includes("q=leak") &&
            url.includes("status=closed") &&
            url.includes("created_from=2026-01-01")
          );
        }),
      ).toBe(true),
    );
  });

  it("filters by unit and sorts in memory", async () => {
    const user = userEvent.setup();
    mockApi(INCIDENCES);
    renderWithProviders(
      <MyIncidencesSection />,
      makeSession("resident"),
      "/resident/incidences",
    );

    await waitFor(() =>
      expect(screen.getByTestId("incidence-match-count")).toHaveTextContent(
        "3 incidences match.",
      ),
    );

    await user.selectOptions(screen.getByLabelText("Filter by property"), "10");

    await waitFor(() =>
      expect(screen.getByTestId("incidence-match-count")).toHaveTextContent(
        "2 incidences match.",
      ),
    );
    expect(screen.getByTestId("incidence-1")).toBeInTheDocument();
    expect(screen.getByTestId("incidence-3")).toBeInTheDocument();
    expect(screen.queryByTestId("incidence-2")).not.toBeInTheDocument();
  });

  it("orders the rows newest first and can reverse them", async () => {
    const user = userEvent.setup();
    mockApi(INCIDENCES);
    renderWithProviders(
      <MyIncidencesSection />,
      makeSession("resident"),
      "/resident/incidences",
    );

    await waitFor(() =>
      expect(screen.getByTestId("incidence-match-count")).toHaveTextContent(
        "3 incidences match.",
      ),
    );

    const order = () =>
      within(screen.getByTestId("incidence-list"))
        .getAllByTestId(/^incidence-\d+$/)
        .map((row) => row.getAttribute("data-testid"));

    expect(order()).toEqual(["incidence-2", "incidence-3", "incidence-1"]);

    await user.selectOptions(screen.getByLabelText("Sort by"), "oldest");

    expect(order()).toEqual(["incidence-1", "incidence-3", "incidence-2"]);
  });

  it("clears every filter", async () => {
    const user = userEvent.setup();
    mockApi(INCIDENCES);
    renderWithProviders(
      <MyIncidencesSection />,
      makeSession("resident"),
      "/resident/incidences",
    );

    await waitFor(() =>
      expect(screen.getByTestId("incidence-match-count")).toBeInTheDocument(),
    );

    await user.selectOptions(screen.getByLabelText("Sort by"), "oldest");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Sort by")).toHaveValue("newest"),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
