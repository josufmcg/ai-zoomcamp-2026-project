/**
 * Resident bills section tests (backlog task 15).
 *
 * Covers the status filter end to end at the component level: the tabs render
 * the per-status counts, clicking a tab shows only matching bills, and the
 * computed `overdue` status is selectable exactly like the stored ones.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { jsonResponse, makeSession, renderWithProviders } from "../../test/helpers";
import { MyBillsSection } from "./MyBillsSection";

const BILLS = [
  {
    id: 1,
    unit_id: 10,
    unit_identifier: "A-101",
    unit_type: "apartment",
    amount: "120.00",
    description: "Monthly fee",
    issue_date: "2026-01-01",
    due_date: "2026-02-01",
    status: "pending",
    files: [
      {
        id: 5,
        original_filename: "invoice.pdf",
        content_type: "application/pdf",
        size_bytes: 2048,
        checksum_sha256: "a".repeat(64),
        uploaded_by_id: 1,
        created_at: "2026-01-02T10:00:00Z",
      },
    ],
  },
  {
    id: 2,
    unit_id: 10,
    unit_identifier: "A-101",
    unit_type: "apartment",
    amount: "80.00",
    description: "Water",
    issue_date: "2026-01-01",
    due_date: "2026-01-05",
    status: "overdue",
    files: [],
  },
  {
    id: 3,
    unit_id: 11,
    unit_identifier: "G-1",
    unit_type: "garage",
    amount: "40.00",
    description: "Garage",
    issue_date: "2026-01-01",
    due_date: "2026-02-01",
    status: "paid",
    files: [],
  },
];

/** Mock a single `GET /bills` returning the fixture. */
function mockBills(bills: unknown = BILLS) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/bills")) {
        return jsonResponse(bills);
      }
      throw new Error(`Unexpected request to ${url}`);
    });
}

describe("MyBillsSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the per-status counts", async () => {
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() =>
      expect(screen.getByTestId("bill-count-all")).toHaveTextContent("(3)"),
    );
    expect(screen.getByTestId("bill-count-pending")).toHaveTextContent("(1)");
    expect(screen.getByTestId("bill-count-overdue")).toHaveTextContent("(1)");
    expect(screen.getByTestId("bill-count-paid")).toHaveTextContent("(1)");
  });

  it("shows every bill by default", async () => {
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());
    expect(screen.getByTestId("bill-2")).toBeInTheDocument();
    expect(screen.getByTestId("bill-3")).toBeInTheDocument();
  });

  it("filters to the computed overdue status when its tab is clicked", async () => {
    const user = userEvent.setup();
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /Overdue/ }));

    expect(screen.getByTestId("bill-2")).toBeInTheDocument();
    expect(screen.queryByTestId("bill-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bill-3")).not.toBeInTheDocument();
    expect(screen.getByTestId("bill-status-2")).toHaveTextContent("Overdue");
  });

  it("shows an empty message when a filter matches nothing", async () => {
    const user = userEvent.setup();
    mockBills([BILLS[0]]);
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /Paid/ }));

    expect(screen.getByText(/No paid bills/i)).toBeInTheDocument();
  });

  it("surfaces a load failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: "Unauthorized" }, { status: 401 }),
    );
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Unauthorized"),
    );
  });

  it("offers a download link for each attachment", async () => {
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() =>
      expect(screen.getByTestId("attachment-download-5")).toHaveTextContent(
        "invoice.pdf",
      ),
    );
    expect(screen.getByTestId("attachment-5")).toHaveTextContent("2.0 KB");
  });

  it("does not offer upload or remove to a resident", async () => {
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    expect(screen.queryByTestId("attachment-input-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("attachment-remove-5")).not.toBeInTheDocument();
    expect(screen.getByTestId("attachments-empty-2")).toBeInTheDocument();
  });

  it("downloads an attachment through the API", async () => {
    const user = userEvent.setup();
    const blob = new Blob(["pdf"], { type: "application/pdf" });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/files/5")) {
          return {
            ok: true,
            status: 200,
            blob: async () => blob,
          } as unknown as Response;
        }
        if (url.includes("/bills")) {
          return jsonResponse(BILLS);
        }
        throw new Error(`Unexpected request to ${url}`);
      });
    const createObjectURL = vi.fn(() => "blob:mock");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() =>
      expect(screen.getByTestId("attachment-download-5")).toBeInTheDocument(),
    );
    await user.click(screen.getByTestId("attachment-download-5"));

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(blob));
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes("/files/5")),
    ).toBe(true);
    vi.unstubAllGlobals();
  });

  it("sends the description search to the API", async () => {
    const user = userEvent.setup();
    const fetchMock = mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());
    await user.type(screen.getByLabelText("Search by description"), "water");

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("q=water"),
        ),
      ).toBe(true),
    );
  });

  it("sends the due-date range to the API", async () => {
    const user = userEvent.setup();
    const fetchMock = mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());
    await user.type(screen.getByLabelText("Due from"), "2026-01-01");
    await user.type(screen.getByLabelText("Due to"), "2026-02-01");

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input]) =>
            String(input).includes("due_from=2026-01-01") &&
            String(input).includes("due_to=2026-02-01"),
        ),
      ).toBe(true),
    );
  });

  it("offers only the properties that appear in the bills", async () => {
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    const propertySelect = screen.getByLabelText("Filter by property");
    expect(propertySelect).toHaveTextContent("A-101");
    expect(propertySelect).toHaveTextContent("G-1");
  });

  it("sorts the visible bills by amount", async () => {
    const user = userEvent.setup();
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText("Sort by"), "amount");

    const rows = within(screen.getByTestId("bill-list")).getAllByTestId(
      /^bill-\d+$/,
    );
    // 120.00 (bill 1), 80.00 (bill 2), 40.00 (bill 3).
    expect(rows.map((row) => row.getAttribute("data-testid"))).toEqual([
      "bill-1",
      "bill-2",
      "bill-3",
    ]);
  });

  it("reports the match count and clears every filter", async () => {
    const user = userEvent.setup();
    mockBills();
    renderWithProviders(<MyBillsSection />, makeSession("resident"), "/resident");

    await waitFor(() =>
      expect(screen.getByTestId("bill-match-count")).toHaveTextContent(
        "3 bills match.",
      ),
    );

    await user.selectOptions(screen.getByLabelText("Sort by"), "amount");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Sort by")).toHaveValue("due_date"),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
