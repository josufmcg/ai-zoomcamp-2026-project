/**
 * User filters for the administrator screen (backlog task 34).
 *
 * The email search travels to `GET /users` as `q`, so the server narrows the
 * list before it is sent. The sort order is applied in memory: it is a
 * presentation choice over the already-fetched accounts.
 *
 * The rules are pure functions so they can be unit tested without a component.
 */

import type { User, UserRole } from "../../types/auth";

/** The orders the account list can be sorted in. */
export type UserSort = "email" | "role" | "newest";

/** Every sort order, in the order the selector offers them. */
export const USER_SORTS: readonly UserSort[] = ["email", "role", "newest"];

/** Human-readable label for a sort order. */
export function userSortLabel(sort: UserSort): string {
  switch (sort) {
    case "email":
      return "Email (A–Z)";
    case "role":
      return "Role";
    case "newest":
      return "Newest first";
  }
}

/** The role order used by the role sort, matching the navigation order. */
const ROLE_ORDER: readonly UserRole[] = [
  "administrator",
  "manager",
  "resident",
];

/**
 * Return the accounts in the requested order, as a new array.
 *
 * `email` sorts alphabetically, `role` groups by role in the administrator →
 * manager → resident order and then by email, and `newest` puts the highest id
 * first (the API does not expose a creation timestamp, and ids are assigned in
 * creation order). Every order breaks ties by email so the result is stable.
 */
export function sortUsers(users: User[], sort: UserSort): User[] {
  const ordered = [...users];
  ordered.sort((left, right) => {
    if (sort === "role") {
      const difference =
        ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role);
      if (difference !== 0) {
        return difference;
      }
    }
    if (sort === "newest" && left.id !== right.id) {
      return right.id - left.id;
    }
    return left.email.localeCompare(right.email);
  });
  return ordered;
}
