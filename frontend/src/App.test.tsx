/** Route guarding tests (backlog task 14). */

import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";

import { makeSession, renderApp } from "./test/helpers";
import type { UserRole } from "./types/auth";

/** Render the app at `route` as `role` and return the render result. */
function renderAs(role: UserRole, route: string) {
  return renderApp(makeSession(role), route);
}

describe("route guarding", () => {
  it("redirects a signed-out visitor to the login form", () => {
    renderApp(null, "/overview");

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByTestId("current-role")).not.toBeInTheDocument();
  });

  it("redirects a signed-out visitor away from a role route", () => {
    renderApp(null, "/admin");

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("renders the shell for a signed-in user", () => {
    renderAs("resident", "/overview");

    expect(screen.getByTestId("current-role")).toHaveTextContent("resident");
  });

  it("blocks a role from another role's route and explains why", () => {
    renderAs("resident", "/admin");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("allows a resident onto the resident route", () => {
    renderAs("resident", "/resident");

    expect(
      screen.getByRole("heading", { name: "My properties", level: 1 }),
    ).toBeInTheDocument();
  });

  it("allows a manager onto the manager route", () => {
    renderAs("manager", "/manager");

    expect(screen.getByRole("heading", { name: "My properties" })).toBeInTheDocument();
  });

  it("allows an administrator onto the administrator route", () => {
    renderAs("administrator", "/admin");

    expect(screen.getByRole("heading", { name: "Users" })).toBeInTheDocument();
  });

  it("opens a manager subsection directly and marks it active in navigation", () => {
    renderAs("manager", "/manager/bills");

    expect(
      screen.getByRole("heading", { name: "Bill management", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Bill management", level: 1 })
        .querySelector("svg"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Bills" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.queryByRole("heading", { name: "Resident assignments" }),
    ).not.toBeInTheDocument();
  });

  it("opens the manager assignment creation view with a return link", () => {
    renderAs("manager", "/manager/assignments/new");

    expect(
      screen.getByRole("heading", { name: "New assignment", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/manager/assignments",
    );
  });

  it("blocks non-managers from the assignment creation view", () => {
    renderAs("resident", "/manager/assignments/new");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("opens the manager bill creation view with a return link", () => {
    renderAs("manager", "/manager/bills/new");

    expect(
      screen.getByRole("heading", { name: "New bill", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/manager/bills",
    );
  });

  it("blocks non-managers from the bill creation view", () => {
    renderAs("resident", "/manager/bills/new");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("opens the manager initiative creation view with a return link", () => {
    renderAs("manager", "/manager/initiatives/new");

    expect(
      screen.getByRole("heading", { name: "New initiative", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/manager/initiatives",
    );
  });

  it("blocks non-managers from the initiative creation view", () => {
    renderAs("resident", "/manager/initiatives/new");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("opens the resident incidence creation view with a return link", () => {
    renderAs("resident", "/resident/incidences/new");

    expect(
      screen.getByRole("heading", { name: "Maintenance", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/resident/incidences",
    );
  });

  it("blocks non-residents from the incidence creation view", () => {
    renderAs("manager", "/resident/incidences/new");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("opens resident and administrator subsections directly", () => {
    const resident = renderAs("resident", "/resident/bills");
    expect(
      screen.getByRole("heading", { name: "Bills", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "My bills" }),
    ).toHaveAttribute("aria-current", "page");
    resident.unmount();

    renderAs("administrator", "/admin/properties");
    expect(
      screen.getByRole("heading", { name: "Global overview", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Global overview" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("blocks other roles from a subsection route", () => {
    renderAs("resident", "/manager/bills");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("sends an already signed-in user from /login to their home screen", () => {
    renderAs("manager", "/login");

    expect(screen.getByRole("heading", { name: "My properties" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("sends / to the home screen of the signed-in role", () => {
    renderAs("administrator", "/");

    expect(screen.getByRole("heading", { name: "Users" })).toBeInTheDocument();
  });

  it("keeps /forbidden reachable for a signed-in user", () => {
    renderAs("resident", "/forbidden");

    expect(screen.getByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
  });

  it("shows a not-found page for an unknown route", () => {
    renderAs("resident", "/does-not-exist");

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});
