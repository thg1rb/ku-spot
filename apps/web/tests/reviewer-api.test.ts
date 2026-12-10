import { afterEach, expect, it, vi } from "vitest";
import {
  applyTicketReevaluation,
  confirmExistingTicket,
  confirmNewTicket,
  getMoveReportCandidates,
  getReviewerTicket,
  listReviewerQueue,
  listReviewerTickets,
  mergeTickets,
  previewMergeTickets,
  rejectReport,
  triggerTicketReevaluation,
  updateTicketDepartments,
} from "@/lib/api/reviewer";

afterEach(() => vi.unstubAllGlobals());

it("uses authenticated same-origin requests and encodes Reviewer filters and record paths", async () => {
  const fetch = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  await listReviewerQueue({ q: "@student", aiStatus: "NOT_RUN", page: 2, pageSize: 50 }, signal);
  await listReviewerTickets({ status: "IN_PROGRESS", severity: "HIGH", q: "gate & walk" }, signal);
  await getReviewerTicket("TKT-2026-00001", signal);
  await getMoveReportCandidates("t/a", "r#1", signal);
  expect(fetch.mock.calls).toEqual([
    [
      "/api/v1/reviewer/queue?q=%40student&aiStatus=NOT_RUN&page=2&pageSize=50",
      expect.objectContaining({ signal, credentials: "include", cache: "no-store" }),
    ],
    [
      "/api/v1/reviewer/tickets?status=IN_PROGRESS&severity=HIGH&q=gate+%26+walk",
      expect.objectContaining({ signal }),
    ],
    ["/api/v1/reviewer/tickets/TKT-2026-00001", expect.objectContaining({ signal })],
    [
      "/api/v1/reviewer/tickets/t%2Fa/reports/r%231/move-candidates",
      expect.objectContaining({ signal, credentials: "include", cache: "no-store" }),
    ],
  ]);
});

it("sends the precise HTTP method and fields for each Reviewer write", async () => {
  const fetch = vi.fn<(path: string, options: RequestInit) => Promise<Response>>(async () =>
    Response.json({}),
  );
  vi.stubGlobal("fetch", fetch);
  const fields = {
    expectedVersion: 2,
    reportTitle: "Gate light",
    categoryId: "category",
    severityFactors: { safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 } as const,
    departmentIds: ["dept"],
  };
  const created = { ...fields, title: "New light issue", summary: "Light is broken" };
  const linked = { ...fields, targetTicketId: "ticket" };
  const rejected = { expectedVersion: 2, reason: "Duplicate evidence" };
  await confirmNewTicket("r", created);
  await confirmExistingTicket("r", linked);
  await rejectReport("r", rejected);
  await updateTicketDepartments("t", ["dept"]);
  await triggerTicketReevaluation("t");
  await applyTicketReevaluation("t", "reeval-1", {
    action: "apply",
    severityFactors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 },
  });
  const mergePreviewInput = { sourceTicketId: "src", targetTicketId: "tgt" };
  const mergeInput = {
    sourceTicketId: "src",
    targetTicketId: "tgt",
    title: "Merged",
    summary: "Combined summary",
    categoryId: "category",
    severityFactors: { safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 } as const,
    departmentIds: ["dept"],
  };
  await previewMergeTickets(mergePreviewInput);
  await mergeTickets(mergeInput);
  expect(
    fetch.mock.calls.map(([path, options]) => [
      path,
      options.method,
      options.body ? JSON.parse(String(options.body)) : undefined,
    ]),
  ).toEqual([
    ["/api/v1/reviewer/reports/r/confirm-new", "POST", created],
    ["/api/v1/reviewer/reports/r/confirm-existing", "POST", linked],
    ["/api/v1/reviewer/reports/r/reject", "POST", rejected],
    ["/api/v1/reviewer/tickets/t/departments", "PUT", { departmentIds: ["dept"] }],
    ["/api/v1/reviewer/tickets/t/reevaluate", "POST", undefined],
    [
      "/api/v1/reviewer/tickets/t/reevaluations/reeval-1/apply",
      "POST",
      {
        action: "apply",
        severityFactors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 },
      },
    ],
    ["/api/v1/reviewer/tickets/merge/preview", "POST", mergePreviewInput],
    ["/api/v1/reviewer/tickets/merge", "POST", mergeInput],
  ]);
  for (const [, options] of fetch.mock.calls) {
    if (options.body)
      expect(new Headers(options.headers).get("Content-Type")).toBe("application/json");
  }
});

it("preserves HTTP conflict details for explicit stale-version recovery", async () => {
  const details = { expectedVersion: 1, currentVersion: 2 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        {
          error: {
            code: "STALE_REPORT_VERSION",
            message: "Reload",
            details,
            requestId: "review-request",
          },
        },
        { status: 409 },
      ),
    ),
  );
  await expect(
    rejectReport("report", { expectedVersion: 1, reason: "Invalid" }),
  ).rejects.toMatchObject({
    status: 409,
    code: "STALE_REPORT_VERSION",
    details,
    requestId: "review-request",
  });
});

it("preserves historical projection names and final Ticket conflict codes", async () => {
  const data = {
    categoryId: "disabled-category",
    categoryName: "Historical category",
    publicActivities: [{ departmentName: "Historical department" }],
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: "TICKET_IS_FINAL", message: "Resolved", details: {}, requestId: "test" } },
        { status: 409 },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(getReviewerTicket("TKT-2026-00001")).resolves.toEqual(data);
  await expect(updateTicketDepartments("ticket", ["department"])).rejects.toMatchObject({
    status: 409,
    code: "TICKET_IS_FINAL",
  });
});

it("encodes ids query parameter for AI similar candidate hydration", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      items: [],
      pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 0 },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  await listReviewerTickets(
    {
      ids: "11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222",
      page: 1,
      pageSize: 25,
    },
    signal,
  );
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/reviewer/tickets?ids=11111111-1111-1111-1111-111111111111%2C22222222-2222-2222-2222-222222222222&page=1&pageSize=25",
    expect.objectContaining({ signal, credentials: "include", cache: "no-store" }),
  );
});
