/** Administrator user filter tests (backlog task 34). */

import { describe, expect, it } from "vitest";

import type { User } from "../../types/auth";
import { sortUsers, USER_SORTS, userSortLabel } from "./userFilter";

/** Build a minimal account with the fields the sort reads. */
function makeUser(
  id: number,
  email: string,
  role: User["role"] = "resident",
): User {
  return { id, email, full_name: null, role, is_active: true };
}

const USERS: User[] = [
  makeUser(3, "carol@efinges.test", "resident"),
  makeUser(1, "admin@efinges.test", "administrator"),
  makeUser(2, "bob@efinges.test", "manager"),
];

describe("sortUsers", () => {
  it("sorts by email by default", () => {
    expect(sortUsers(USERS, "email").map((row) => row.email)).toEqual([
      "admin@efinges.test",
      "bob@efinges.test",
      "carol@efinges.test",
    ]);
  });

  it("groups by role in the administrator, manager, resident order", () => {
    expect(sortUsers(USERS, "role").map((row) => row.role)).toEqual([
      "administrator",
      "manager",
      "resident",
    ]);
  });

  it("breaks a role tie by email", () => {
    const residents = [
      makeUser(5, "zoe@efinges.test", "resident"),
      makeUser(6, "ana@efinges.test", "resident"),
    ];

    expect(sortUsers(residents, "role").map((row) => row.email)).toEqual([
      "ana@efinges.test",
      "zoe@efinges.test",
    ]);
  });

  it("puts the highest id first for the newest order", () => {
    expect(sortUsers(USERS, "newest").map((row) => row.id)).toEqual([3, 2, 1]);
  });

  it("does not mutate the source list", () => {
    const original = USERS.map((row) => row.id);

    sortUsers(USERS, "newest");

    expect(USERS.map((row) => row.id)).toEqual(original);
  });
});

describe("user sort metadata", () => {
  it("offers every order", () => {
    expect(USER_SORTS).toEqual(["email", "role", "newest"]);
  });

  it("labels each order", () => {
    expect(userSortLabel("email")).toBe("Email (A–Z)");
    expect(userSortLabel("role")).toBe("Role");
    expect(userSortLabel("newest")).toBe("Newest first");
  });
});
