import { afterEach, expect, it, vi } from "vitest";
import {
  getPublicReport,
  getPublicTicket,
  getPublicUserProfile,
  listPublicMapTickets,
  listPublicTickets,
  markTicketAffected,
  unmarkTicketAffected,
} from "@/lib/api/publicTickets";

afterEach(() => vi.unstubAllGlobals());

it("encodes public filters and identifiers and preserves cancellation", async () => {
  const fetch = vi
    .fn<(path: string, options: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => Response.json({ items: [] }));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const filters = { q: "Gate & library", status: "CONFIRMED,RESOLVED", dateTo: "2026-11-30" };
  const encoded = "?q=Gate+%26+library&status=CONFIRMED%2CRESOLVED&dateTo=2026-11-30";
  await listPublicTickets({ ...filters, pageSize: 50 }, signal);
  await listPublicMapTickets(filters, signal);
  await getPublicTicket("TKT/1", signal);
  await getPublicReport("RPT/1", signal);
  await getPublicUserProfile("student", { page: 2 }, signal);
  expect(fetch.mock.calls.map((call) => call[0])).toEqual([
    "/api/v1/public/tickets" + encoded + "&pageSize=50",
    "/api/v1/public/tickets/map" + encoded,
    "/api/v1/public/tickets/TKT%2F1",
    "/api/v1/public/reports/RPT%2F1",
    "/api/v1/public/users/student?page=2",
  ]);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ signal, credentials: "include" }),
  );
});

it("puts and deletes affected state, exposing typed conflicts", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ticketId: "id", marked: true, affectedCount: 3 }))
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: "TICKET_IS_FINAL", message: "Resolved", details: {}, requestId: "r" } },
        { status: 409 },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(markTicketAffected("id")).resolves.toMatchObject({ marked: true, affectedCount: 3 });
  await expect(unmarkTicketAffected("id")).rejects.toMatchObject({
    status: 409,
    code: "TICKET_IS_FINAL",
  });
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    "/api/v1/tickets/id/affected",
    expect.objectContaining({ method: "PUT" }),
  );
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    "/api/v1/tickets/id/affected",
    expect.objectContaining({ method: "DELETE" }),
  );
});
