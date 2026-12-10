/**
 * Resident incidence section tests.
 *
 * Covers the compact list and the dedicated report flow, including returning
 * to the list after creating an incidence.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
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

/** Mock resident incidence/unit reads and capture new-incidence requests. */
function mockApi() {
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
        return jsonResponse([]);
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
});
