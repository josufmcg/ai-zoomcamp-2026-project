/** Manager bill filter tests (backlog task 31). */

import { describe, expect, it } from "vitest";

import {
  amountBound,
  emptyManagerBillFilters,
  isManagerBillFilterActive,
} from "./managerBillFilter";

describe("amountBound", () => {
  it("returns undefined for an empty value", () => {
    expect(amountBound("")).toBeUndefined();
    expect(amountBound("   ")).toBeUndefined();
  });

  it("passes a decimal string through unchanged", () => {
    // The value is never converted to a float: the backend parses it into a
    // Decimal, so the exact text the manager typed is what travels.
    expect(amountBound("0.30")).toBe("0.30");
    expect(amountBound(" 125.50 ")).toBe("125.50");
  });

  it("drops a value that is not a number", () => {
    expect(amountBound("abc")).toBeUndefined();
    expect(amountBound("12,50")).toBeUndefined();
  });
});

describe("isManagerBillFilterActive", () => {
  it("is false for the empty filter set", () => {
    expect(isManagerBillFilterActive(emptyManagerBillFilters())).toBe(false);
  });

  it("is false for whitespace-only text fields", () => {
    expect(
      isManagerBillFilterActive({
        ...emptyManagerBillFilters(),
        query: "  ",
        minAmount: " ",
      }),
    ).toBe(false);
  });

  it("is true as soon as one filter is set", () => {
    expect(
      isManagerBillFilterActive({ ...emptyManagerBillFilters(), status: "paid" }),
    ).toBe(true);
    expect(
      isManagerBillFilterActive({ ...emptyManagerBillFilters(), unitId: 10 }),
    ).toBe(true);
    expect(
      isManagerBillFilterActive({ ...emptyManagerBillFilters(), dueFrom: "2026-01-01" }),
    ).toBe(true);
    expect(
      isManagerBillFilterActive({ ...emptyManagerBillFilters(), maxAmount: "50" }),
    ).toBe(true);
  });
});
