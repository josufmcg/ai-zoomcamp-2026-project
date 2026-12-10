/**
 * Administrator user-management section tests (backlog task 17).
 *
 * Covers the create form, the role change action, the activation toggle, and
 * the self-action guards that stop an administrator from demoting or
 * deactivating their own account.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  jsonResponse,
  makeSession,
  renderWithProviders,
} from "../../test/helpers";
import { UsersSection } from "./UsersSection";

// The seeded administrator's id is 1 (see `makeSession`), so this row is "you".
const ADMIN = {
  id: 1,
  email: "admin@efinges.test",
  full_name: null,
  role: "administrator",
  is_active: true,
};
const RESIDENT = {
  id: 3,
  email: "ana@efinges.test",
  full_name: "Ana Alonso",
  role: "resident",
  is_active: true,
};

/** Mock the `/users` endpoints used by the section and capture writes. */
function mockApi(users: unknown[] = [ADMIN, RESIDENT]) {
  const created: Array<Record<string, unknown>> = [];
  const patched: Array<{ id: number; body: Record<string, unknown> }> = [];
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      const patchMatch = url.match(/\/users\/(\d+)$/);
      if (patchMatch && method === "PATCH") {
        const id = Number(patchMatch[1]);
        const body = JSON.parse(String(init?.body));
        patched.push({ id, body });
        return jsonResponse({ ...RESIDENT, id, ...body });
      }
      if (url.endsWith("/users") && method === "POST") {
        created.push(JSON.parse(String(init?.body)));
        return jsonResponse(RESIDENT, { status: 201 });
      }
      if (url.includes("/users")) {
        return jsonResponse(users);
      }
      throw new Error(`Unexpected request to ${method} ${url}`);
    });
  return { fetchMock, created, patched };
}

describe("UsersSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists accounts with their role and status", async () => {
    mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() => expect(screen.getByTestId("user-3")).toBeInTheDocument());
    const row = screen.getByTestId("user-3");
    expect(row).toHaveTextContent("Ana Alonso");
    expect(row).toHaveTextContent("ana@efinges.test");
    expect(row).toHaveTextContent("Resident");
    expect(row).toHaveTextContent("Active");
  });

  it("falls back to the email when an account has no name", async () => {
    mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() => expect(screen.getByTestId("user-1")).toBeInTheDocument());
    expect(screen.getByTestId("user-1")).toHaveTextContent("admin@efinges.test");
  });

  it("creates a user from the form with the entered role", async () => {
    const user = userEvent.setup();
    const { created } = mockApi([]);
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByText(/No accounts match/i)).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Add user" }));
    await user.type(screen.getByLabelText("Email"), "nuevo@efinges.test");
    await user.type(screen.getByLabelText("Full name"), "Nuevo Vecino");
    await user.type(screen.getByLabelText("Password"), "supersecret");
    await user.selectOptions(screen.getByLabelText("New user role"), "manager");
    await user.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({
      email: "nuevo@efinges.test",
      full_name: "Nuevo Vecino",
      password: "supersecret",
      role: "manager",
    });
  });

  it("sends no name when the name field is left blank", async () => {
    const user = userEvent.setup();
    const { created } = mockApi([]);
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByText(/No accounts match/i)).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Add user" }));
    await user.type(screen.getByLabelText("Email"), "nuevo@efinges.test");
    await user.type(screen.getByLabelText("Password"), "supersecret");
    await user.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({
      email: "nuevo@efinges.test",
      full_name: null,
      password: "supersecret",
      role: "resident",
    });
  });

  it("rejects a too-short password before sending", async () => {
    const user = userEvent.setup();
    const { created } = mockApi([]);
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByText(/No accounts match/i)).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Add user" }));
    await user.type(screen.getByLabelText("Email"), "nuevo@efinges.test");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create user" }));

    expect(
      await screen.findByText("The password must be at least 8 characters."),
    ).toBeInTheDocument();
    expect(created).toHaveLength(0);
  });

  it("changes another user's role", async () => {
    const user = userEvent.setup();
    const { patched } = mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() => expect(screen.getByTestId("user-3")).toBeInTheDocument());
    const row = screen.getByTestId("user-3");
    await user.selectOptions(
      within(row).getByLabelText("Role for Ana Alonso"),
      "manager",
    );

    await waitFor(() => expect(patched).toEqual([{ id: 3, body: { role: "manager" } }]));
  });

  it("deactivates another account", async () => {
    const user = userEvent.setup();
    const { patched } = mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() => expect(screen.getByTestId("user-3")).toBeInTheDocument());
    const row = screen.getByTestId("user-3");
    await user.click(within(row).getByRole("button", { name: "Deactivate" }));

    await waitFor(() =>
      expect(patched).toEqual([{ id: 3, body: { is_active: false } }]),
    );
  });

  it("refuses to demote the signed-in administrator", async () => {
    const user = userEvent.setup();
    const { patched } = mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() => expect(screen.getByTestId("user-1")).toBeInTheDocument());
    const row = screen.getByTestId("user-1");
    await user.selectOptions(
      within(row).getByLabelText("Role for admin@efinges.test"),
      "manager",
    );

    expect(
      await screen.findByText("You cannot change your own role."),
    ).toBeInTheDocument();
    expect(patched).toHaveLength(0);
  });

  it("refuses to deactivate the signed-in administrator", async () => {
    const user = userEvent.setup();
    const { patched } = mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() => expect(screen.getByTestId("user-1")).toBeInTheDocument());
    const row = screen.getByTestId("user-1");
    await user.click(within(row).getByRole("button", { name: "Deactivate" }));

    expect(
      await screen.findByText("You cannot deactivate your own account."),
    ).toBeInTheDocument();
    expect(patched).toHaveLength(0);
  });

  it("sends the email search to the API", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("user-match-count")).toHaveTextContent(
        "2 accounts match.",
      ),
    );

    await user.type(screen.getByLabelText("Search by email"), "ana");

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes("q=ana")),
      ).toBe(true),
    );
  });

  it("sorts the visible accounts in memory", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("user-match-count")).toHaveTextContent(
        "2 accounts match.",
      ),
    );

    const order = () =>
      within(screen.getByTestId("user-list"))
        .getAllByTestId(/^user-\d+$/)
        .map((row) => row.getAttribute("data-testid"));

    // Email order: admin@ (id 1) then ana@ (id 3).
    expect(order()).toEqual(["user-1", "user-3"]);

    await user.selectOptions(screen.getByLabelText("Sort by"), "newest");

    expect(order()).toEqual(["user-3", "user-1"]);
  });

  it("clears every filter", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <UsersSection />,
      makeSession("administrator"),
      "/admin",
    );

    await waitFor(() =>
      expect(screen.getByTestId("user-match-count")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Filter by role"), "resident");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Filter by role")).toHaveValue(""),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
