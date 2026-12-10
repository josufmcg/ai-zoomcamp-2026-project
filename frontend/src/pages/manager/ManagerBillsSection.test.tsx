/**
 * Manager bills section tests (backlog task 16).
 *
 * Covers issuing a manual bill for a managed unit and marking a bill paid: the
 * issue form sends the fields the API expects, and the pay button is only
 * offered while the bill is unpaid.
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
import { ManagerBillsSection } from "./ManagerBillsSection";

const UNITS = [
  { id: 10, building_id: 5, identifier: "A-101", unit_type: "apartment", tags: [] },
];
const BUILDINGS = [{ id: 5, community_id: 1, name: "Block A", tags: [] }];
const COMMUNITIES = [{ id: 1, name: "Riverside" }];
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
    amount: "40.00",
    description: "Garage",
    issue_date: "2026-01-01",
    due_date: "2026-01-05",
    status: "paid",
    files: [],
  },
];

/** Mock the bill endpoints and capture writes. */
function mockApi() {
  const created: Array<Record<string, unknown>> = [];
  const paid: number[] = [];
  const uploads: Array<{ billId: number; names: string[] }> = [];
  const removed: number[] = [];
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      const payMatch = url.match(/\/bills\/(\d+)\/pay$/);
      if (payMatch && method === "POST") {
        paid.push(Number(payMatch[1]));
        return jsonResponse({ ...BILLS[0], status: "paid" });
      }
      const uploadMatch = url.match(/\/bills\/(\d+)\/files$/);
      if (uploadMatch && method === "POST") {
        const body = init?.body as FormData;
        uploads.push({
          billId: Number(uploadMatch[1]),
          names: body.getAll("files").map((entry) => (entry as File).name),
        });
        return jsonResponse([], { status: 201 });
      }
      const deleteMatch = url.match(/\/files\/(\d+)$/);
      if (deleteMatch && method === "DELETE") {
        removed.push(Number(deleteMatch[1]));
        return jsonResponse(null, { status: 204 });
      }
      if (url.includes("/bills") && method === "POST") {
        created.push(JSON.parse(String(init?.body)));
        return jsonResponse(BILLS[0], { status: 201 });
      }
      if (url.includes("/bills")) {
        return jsonResponse(BILLS);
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
  return { fetchMock, created, paid, uploads, removed };
}

describe("ManagerBillsSection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("only offers the pay action for an unpaid bill", async () => {
    mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    // The pending bill can be paid; the paid one cannot.
    expect(screen.getAllByRole("button", { name: "Mark paid" })).toHaveLength(1);
    expect(screen.getByTestId("bill-2")).toBeInTheDocument();
  });

  it("keeps the bill form off the list and links to its creation view", async () => {
    mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager/bills",
    );

    expect(screen.queryByLabelText("Bill property")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Issue bill" })).toHaveAttribute(
      "href",
      "/manager/bills/new",
    );
  });

  it("issues a bill from its dedicated view and returns to the list", async () => {
    const user = userEvent.setup();
    const { created } = mockApi();
    renderApp(makeSession("manager"), "/manager/bills/new");

    await waitFor(() =>
      expect(screen.getByLabelText("Community")).toBeInTheDocument(),
    );

    await user.selectOptions(screen.getByLabelText("Community"), "1");
    await user.selectOptions(screen.getByLabelText("Building"), "5");
    await user.click(screen.getByLabelText("Bill property"));
    await user.click(await screen.findByRole("option", { name: /A-101/ }));
    await user.type(screen.getByLabelText("Amount"), "99.90");
    await user.type(screen.getByLabelText("Bill description"), "Water");
    await user.type(screen.getByLabelText("Due date"), "2026-03-01");
    await user.click(screen.getByRole("button", { name: "Issue bill" }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      unit_id: 10,
      amount: "99.90",
      description: "Water",
      due_date: "2026-03-01",
    });
    expect(
      await screen.findByRole("link", { name: "Issue bill" }),
    ).toHaveAttribute("href", "/manager/bills/new");
  });

  it("marks a bill paid", async () => {
    const user = userEvent.setup();
    const { paid } = mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Mark paid" }));

    await waitFor(() => expect(paid).toEqual([1]));
  });

  it("uploads every selected file to the bill", async () => {
    const user = userEvent.setup();
    const { uploads } = mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    const input = screen.getByTestId("attachment-input-1");
    await user.upload(input, [
      new File(["a"], "invoice.pdf", { type: "application/pdf" }),
      new File(["b"], "receipt.png", { type: "image/png" }),
    ]);

    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]).toEqual({
      billId: 1,
      names: ["invoice.pdf", "receipt.png"],
    });
  });

  it("rejects an oversized file before uploading", async () => {
    const user = userEvent.setup();
    const { uploads } = mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    const oversized = new File(
      [new Uint8Array(30 * 1024 * 1024 + 1)],
      "huge.pdf",
      { type: "application/pdf" },
    );
    await user.upload(screen.getByTestId("attachment-input-1"), oversized);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /huge\.pdf is larger than the 30\.0 MB limit/,
      ),
    );
    expect(uploads).toHaveLength(0);
  });

  it("removes an attachment", async () => {
    const user = userEvent.setup();
    const { removed } = mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("attachment-5")).toBeInTheDocument(),
    );
    await user.click(screen.getByTestId("attachment-remove-5"));

    await waitFor(() => expect(removed).toEqual([5]));
  });

  it("shows the existing attachments with a download link", async () => {
    mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("attachment-download-5")).toHaveTextContent(
        "invoice.pdf",
      ),
    );
    expect(screen.getByTestId("attachments-empty-2")).toBeInTheDocument();
  });

  it("sends every filter to the API", async () => {
    const user = userEvent.setup();
    const { fetchMock } = mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("bill-match-count")).toHaveTextContent(
        "2 bills match.",
      ),
    );

    await user.selectOptions(screen.getByLabelText("Filter by status"), "paid");
    await user.type(screen.getByLabelText("Search by description"), "garage");
    await user.type(screen.getByLabelText("Minimum amount"), "10.00");
    await user.type(screen.getByLabelText("Maximum amount"), "50.00");
    await user.type(screen.getByLabelText("Due from"), "2026-01-01");
    await user.type(screen.getByLabelText("Due to"), "2026-02-01");

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => {
          const url = String(input);
          return (
            url.includes("status=paid") &&
            url.includes("q=garage") &&
            url.includes("min_amount=10.00") &&
            url.includes("max_amount=50.00") &&
            url.includes("due_from=2026-01-01") &&
            url.includes("due_to=2026-02-01")
          );
        }),
      ).toBe(true),
    );
  });

  it("offers only the properties that appear in the bills", async () => {
    mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() => expect(screen.getByTestId("bill-1")).toBeInTheDocument());

    const propertySelect = screen.getByLabelText("Filter by property");
    expect(propertySelect).toHaveTextContent("A-101");
  });

  it("clears every filter", async () => {
    const user = userEvent.setup();
    mockApi();
    renderWithProviders(
      <ManagerBillsSection />,
      makeSession("manager"),
      "/manager",
    );

    await waitFor(() =>
      expect(screen.getByTestId("bill-match-count")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Filter by status"), "paid");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Filter by status")).toHaveValue(""),
    );
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();
  });
});
