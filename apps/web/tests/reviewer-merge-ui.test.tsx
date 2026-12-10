// @vitest-environment jsdom

import { computeSeverity } from "@/lib/domain/severity";

import type { ReactNode } from "react";
import { toast } from "sonner";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Option } from "@/components/shared/Controls";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import ReviewerMergeScreen from "@/features/reviewer/screens/ReviewerMergeScreen";
import ReviewerSplitScreen from "@/features/reviewer/screens/ReviewerSplitScreen";
import ReviewerQueueScreen from "@/features/reviewer/screens/ReviewerQueueScreen";
import ReviewerTicketScreen from "@/features/reviewer/screens/ReviewerTicketScreen";
import { reviewerErrorMessage } from "@/features/reviewer/liveReviewer";
import { ApiError } from "@/lib/api/client";
import type { ReviewerTicketDetail } from "@/lib/api/reviewer";
import type { Role } from "@/types/domain";

const { push } = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/features/map", () => ({ CampusMap: () => null, CampusMapPicker: () => null }));
vi.mock("@/components/shared/Controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/shared/Controls")>()),
  Choice: ({
    label,
    value,
    options,
    disabled,
    onChange,
  }: {
    label: string;
    value: string;
    options: Option[];
    disabled?: boolean;
    onChange: (value: string) => void;
  }) => (
    <label>
      {label}
      <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        <option value="">กรุณาเลือก</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  ),
}));

const stamp = "2026-12-01T08:00:00Z";
const deptA = { id: "dept-a", name: "ซ่อมบำรุง", isActive: true, responsibilityScope: "" };
const deptB = { id: "dept-b", name: "งานอาคาร", isActive: true, responsibilityScope: "" };
const master = {
  categories: [
    { id: "cat-1", name: "ไฟฟ้า", description: "", isActive: true },
    { id: "cat-2", name: "ประปา", description: "", isActive: true },
  ],
  departments: [deptA, deptB],
  locations: [],
};

const sourceTicket: ReviewerTicketDetail = {
  id: "11111111-1111-1111-1111-111111111111",
  ticketNumber: "TKT-2026-00001",
  title: "Pipe leaking at Gate 1",
  summary: "Water dripping near gate",
  status: "IN_PROGRESS",
  severity: "MEDIUM",
  severityAssessment: computeSeverity({
    safetyRisk: 2,
    operationalImpact: 0,
    affectedScope: 0,
    urgency: 0,
  }),
  categoryId: "cat-2",
  categoryName: "ประปา",
  location: {
    locationId: null,
    locationName: "North gate",
    detailNote: null,
    lat: 13.85,
    lng: 100.56,
  },
  departments: [
    {
      departmentId: deptB.id,
      name: deptB.name,
      assignedBy: "reviewer",
      assignedAt: stamp,
      isCompleted: false,
      completedAt: null,
      completedBy: null,
      completionNote: null,
    },
  ],
  confirmedReportCount: 1,
  isSelfReported: false,
  thumbnailUrl: null,
  confirmedAt: stamp,
  pendingReevaluation: null,
  reports: [],
  publicActivities: [],
  reevaluationRevision: 0,
  resolvedAt: null,
  resolutionSummary: null,
};

const targetTicket: ReviewerTicketDetail = {
  ...sourceTicket,
  id: "22222222-2222-2222-2222-222222222222",
  ticketNumber: "TKT-2026-00002",
  title: "Burst water pipe at Gate 1",
  summary: "Flooding on walkway",
  severity: "HIGH",
  severityAssessment: computeSeverity({
    safetyRisk: 2,
    operationalImpact: 2,
    affectedScope: 2,
    urgency: 2,
  }),
  departments: [
    {
      departmentId: deptA.id,
      name: deptA.name,
      assignedBy: "reviewer",
      assignedAt: stamp,
      isCompleted: true,
      completedAt: stamp,
      completedBy: "staff",
      completionNote: "Checked valve",
    },
  ],
  confirmedReportCount: 2,
};

const fail = (status: number, code: string) =>
  Response.json({ error: { code, message: code, details: {}, requestId: "test" } }, { status });

function installFetch(
  handle: (path: string, options: RequestInit) => Response | Promise<Response>,
  roles: Role[] | null = ["REVIEWER"],
  loadMaster = () => Promise.resolve(Response.json(master)),
) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return roles
        ? Response.json({ id: "session-reviewer", username: "reviewer", roles })
        : fail(401, "UNAUTHENTICATED");
    if (path === "/api/v1/public/master-data") return loadMaster();
    return handle(path, options);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function open(element: ReactNode) {
  return render(<LiveSessionProvider>{element}</LiveSessionProvider>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  push.mockReset();
});

it("links to the merge screen from Reviewer queue and ticket detail", async () => {
  installFetch((path) => {
    if (path.startsWith("/api/v1/reviewer/queue")) {
      return Response.json({
        items: [],
        counts: { pendingCount: 0, reviewableCount: 0, activeTicketCount: 1 },
        pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 0 },
      });
    }
    if (path === "/api/v1/reviewer/tickets/" + sourceTicket.ticketNumber) {
      return Response.json(sourceTicket);
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerQueueScreen />);
  const queueLink = await screen.findByRole("link", { name: "รวมเคสซ้ำซ้อน" });
  expect(queueLink.getAttribute("href")).toBe("/reviewer/tickets/merge");

  cleanup();
  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  const detailLink = await screen.findByRole("link", { name: "รวมกับเคสอื่น" });
  expect(detailLink.getAttribute("href")).toBe(
    "/reviewer/tickets/merge?source=" + sourceTicket.ticketNumber,
  );
});

it.each(["REPORTER", "ADMINISTRATOR"] as const)(
  "denies merge screen access for %s",
  async (role) => {
    installFetch(() => fail(404, "NOT_FOUND"), [role]);
    open(<ReviewerMergeScreen />);
    expect(await screen.findByText("คุณไม่มีสิทธิ์เข้าถึงหน้านี้")).toBeTruthy();
  },
);

it("pre-fills source ticket, applies AI merge preview, warns on auto-resolve, and submits merge", async () => {
  const submitSpy = vi.fn();
  installFetch((path, options) => {
    if (path === "/api/v1/reviewer/tickets/" + sourceTicket.ticketNumber) {
      return Response.json(sourceTicket);
    }
    if (path.startsWith("/api/v1/reviewer/tickets?")) {
      return Response.json({
        items: [sourceTicket, targetTicket],
        pagination: { page: 1, pageSize: 25, totalItems: 2, totalPages: 1 },
      });
    }
    if (path === "/api/v1/reviewer/tickets/merge/preview") {
      return Response.json({
        suggestedTitle: "AI Merged Pipe Burst",
        suggestedSummary: "Combined leak and burst at Gate 1",
        suggestedCategoryId: "cat-2",
        suggestedSeverity: "CRITICAL",
        severityDetails: computeSeverity({
          safetyRisk: 3,
          operationalImpact: 2,
          affectedScope: 2,
          urgency: 2,
        }),
        recommendedDepartmentIds: ["dept-a"],
        keywords: ["ท่อน้ำแตก", "น้ำท่วมขัง"],
        rationale: "น้ำไหลท่วมทางเดินหลัก",
        modelVersion: "gemini-2.5-flash",
      });
    }
    if (path === "/api/v1/reviewer/tickets/merge") {
      submitSpy(JSON.parse(String(options.body)));
      return Response.json({
        sourceTicketId: sourceTicket.id,
        sourceTicketNumber: sourceTicket.ticketNumber,
        targetTicketId: targetTicket.id,
        targetTicketNumber: targetTicket.ticketNumber,
        targetStatus: "RESOLVED",
        movedReportCount: 1,
        movedAffectedCount: 0,
      });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerMergeScreen initialSource={sourceTicket.ticketNumber} />);

  const sourceSlot = await screen.findByRole("region", { name: "เคสต้นทาง (จะถูกลบ)" });
  expect(await within(sourceSlot).findByText(sourceTicket.ticketNumber)).toBeTruthy();

  // Select target ticket from picker
  const picker = screen.getByRole("region", { name: "เลือกเคสที่เปิดอยู่" });
  const targetBtn = await within(picker).findByRole("button", { name: "ตั้งเป็นปลายทาง" });
  fireEvent.click(targetBtn);

  // AI suggestion populates fields and shows rationale/keywords + auto-resolve warning (dept-a is completed on target)
  expect(await screen.findByText("เติมค่าจาก AI แล้ว")).toBeTruthy();
  expect((screen.getByLabelText("ชื่อเรื่องหลังรวม") as HTMLInputElement).value).toBe(
    "AI Merged Pipe Burst",
  );
  expect(screen.getByText("ท่อน้ำแตก")).toBeTruthy();
  expect(screen.getByText("เคสปลายทางจะถูกปิดงานทันทีหลังรวม")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "ยืนยันรวมเคส" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "ยืนยันการรวมเคส" }));

  await waitFor(() =>
    expect(submitSpy).toHaveBeenCalledWith({
      sourceTicketId: sourceTicket.id,
      targetTicketId: targetTicket.id,
      title: "AI Merged Pipe Burst",
      summary: "Combined leak and burst at Gate 1",
      categoryId: "cat-2",
      severityFactors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 },
      departmentIds: ["dept-a"],
    }),
  );
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith("/reviewer/tickets/" + targetTicket.ticketNumber),
  );
});

it("allows manual merge when AI preview returns 503 SERVICE_UNAVAILABLE and shows SoD prefill error", async () => {
  const submitSpy = vi.fn();
  installFetch((path, options) => {
    if (path === "/api/v1/reviewer/tickets/" + sourceTicket.ticketNumber) {
      return fail(403, "SEPARATION_OF_DUTIES_VIOLATION");
    }
    if (path.startsWith("/api/v1/reviewer/tickets?")) {
      return Response.json({
        items: [sourceTicket, targetTicket],
        pagination: { page: 1, pageSize: 25, totalItems: 2, totalPages: 1 },
      });
    }
    if (path === "/api/v1/reviewer/tickets/merge/preview") {
      return fail(503, "SERVICE_UNAVAILABLE");
    }
    if (path === "/api/v1/reviewer/tickets/merge") {
      submitSpy(JSON.parse(String(options.body)));
      return Response.json({
        sourceTicketId: sourceTicket.id,
        sourceTicketNumber: sourceTicket.ticketNumber,
        targetTicketId: targetTicket.id,
        targetTicketNumber: targetTicket.ticketNumber,
        targetStatus: "IN_PROGRESS",
        movedReportCount: 1,
        movedAffectedCount: 0,
      });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerMergeScreen initialSource={sourceTicket.ticketNumber} />);

  expect(await screen.findByText(/จึงไม่สามารถนำมารวมได้ตามหลัก Separation of Duties/)).toBeTruthy();

  const picker = screen.getByRole("region", { name: "เลือกเคสที่เปิดอยู่" });
  const pickButtons = await within(picker).findAllByRole("button", { name: "ตั้งเป็นต้นทาง" });
  fireEvent.click(pickButtons[0]);
  const targetButtons = await within(picker).findAllByRole("button", { name: "ตั้งเป็นปลายทาง" });
  fireEvent.click(targetButtons[0]);

  expect(
    await screen.findByText("AI ไม่พร้อมใช้งานชั่วคราว — สามารถรวมเคสด้วยตนเองได้ตามปกติ"),
  ).toBeTruthy();

  // Baseline from target + union departments already prefilled so manual edit + submit works immediately
  fireEvent.change(screen.getByLabelText("ชื่อเรื่องหลังรวม"), {
    target: { value: "Manual Merged Pipe Burst" },
  });
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันรวมเคส" }));
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "ยืนยันการรวมเคส" }),
  );

  await waitFor(() =>
    expect(submitSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceTicketId: sourceTicket.id,
        targetTicketId: targetTicket.id,
        title: "Manual Merged Pipe Burst",
        departmentIds: ["dept-a", "dept-b"],
      }),
    ),
  );
});

it("does not mask 409 TICKET_IS_FINAL preview error as AI unavailable and clears stale selections", async () => {
  let previewCalls = 0;
  installFetch((path) => {
    if (path.startsWith("/api/v1/reviewer/tickets?")) {
      return Response.json({
        items: [sourceTicket, targetTicket],
        pagination: { page: 1, pageSize: 25, totalItems: 2, totalPages: 1 },
      });
    }
    if (path === "/api/v1/reviewer/tickets/merge/preview") {
      previewCalls++;
      return fail(409, "TICKET_IS_FINAL");
    }
    if (path === "/api/v1/reviewer/tickets/" + sourceTicket.ticketNumber) {
      return Response.json({ ...sourceTicket, status: "RESOLVED" });
    }
    if (path === "/api/v1/reviewer/tickets/" + targetTicket.ticketNumber) {
      return Response.json(targetTicket);
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerMergeScreen />);

  const picker = await screen.findByRole("region", { name: "เลือกเคสที่เปิดอยู่" });
  const pickButtons = await within(picker).findAllByRole("button", { name: "ตั้งเป็นต้นทาง" });
  fireEvent.click(pickButtons[0]);
  const targetButtons = await within(picker).findAllByRole("button", { name: "ตั้งเป็นปลายทาง" });
  fireEvent.click(targetButtons[0]);

  expect(await screen.findByText("เรื่องนี้แก้ไขเสร็จแล้ว กรุณาตรวจสอบสถานะล่าสุด")).toBeTruthy();
  expect(screen.queryByText("AI ไม่พร้อมใช้งานชั่วคราว — สามารถรวมเคสด้วยตนเองได้ตามปกติ")).toBeNull();
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: "เคสต้นทาง (จะถูกลบ)" })).queryByText(
        sourceTicket.ticketNumber,
      ),
    ).toBeNull(),
  );
  expect(
    within(screen.getByRole("region", { name: "เคสปลายทาง (เคสหลักที่จะคงอยู่)" })).getByText(
      targetTicket.ticketNumber,
    ),
  ).toBeTruthy();
  expect(previewCalls).toBe(1);
});

const splitReports = [1, 2, 3].map((number) => ({
  id: `report-${number}`,
  reportNumber: `RPT-2026-0000${number}`,
  version: 1,
  title: `Lamp ${number}`,
  aiGeneratedTitle: number === 1 ? "AI lamp title" : null,
  description: `Report description ${number}`,
  location: { ...sourceTicket.location, locationName: `Gate ${number}` },
  images: [],
  reporterUsername: "reporter",
  submittedAt: stamp,
}));
const detailPath = `/api/v1/reviewer/tickets/${sourceTicket.ticketNumber}`;
const movePath = `/api/v1/reviewer/tickets/${sourceTicket.id}/reports/${splitReports[0].id}/move`;
const moveCandidatesPath = `${movePath}-candidates`;
const movePickerLabel = /ค้นหาและเลือกเรื่องปลายทาง/;
const ticketListPath = "/api/v1/reviewer/tickets?";
const splitPath = `/api/v1/reviewer/tickets/${sourceTicket.id}/split`;

it.each([false, true])(
  "moves a Report or hands a stale last-Report attempt to Merge (%s)",
  async (last) => {
    const submit = vi.fn();
    const fetch = installFetch((path, options) => {
      if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
      if (path === moveCandidatesPath) return fail(503, "SERVICE_UNAVAILABLE");
      if (path.startsWith("/api/v1/reviewer/tickets?")) {
        return Response.json({
          items: [sourceTicket, targetTicket],
          pagination: { page: 1, pageSize: 25, totalItems: 2, totalPages: 1 },
        });
      }
      if (path === movePath) {
        submit(JSON.parse(String(options.body)));
        return last
          ? fail(409, "LAST_REPORT_USE_MERGE")
          : Response.json({
              reportId: splitReports[0].id,
              reportNumber: splitReports[0].reportNumber,
              sourceTicketId: sourceTicket.id,
              sourceTicketNumber: sourceTicket.ticketNumber,
              targetTicketId: targetTicket.id,
              targetTicketNumber: targetTicket.ticketNumber,
            });
      }
      return fail(404, "NOT_FOUND");
    });

    open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
    expect((await screen.findByRole("link", { name: "แยกเป็นเรื่องใหม่" })).getAttribute("href")).toBe(
      `/reviewer/tickets/${sourceTicket.ticketNumber}/split`,
    );
    fireEvent.click(screen.getByRole("button", { name: /ย้ายเรื่อง RPT-2026-00001/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/โหลดเรื่องที่แนะนำไม่สำเร็จ/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "ลองอีกครั้ง" })).toBeTruthy();
    expect(fetch.mock.calls.filter(([path]) => path.startsWith(ticketListPath))).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: movePickerLabel }));
    const search = within(dialog).getByRole("combobox", { name: "ค้นหาเลขเรื่องหรือชื่อเรื่อง" });
    fireEvent.change(search, { target: { value: "Burst" } });
    await waitFor(() =>
      expect(fetch.mock.calls.some(([path]) => path.includes("q=Burst"))).toBe(true),
    );
    expect(within(dialog).queryByRole("option", { name: /TKT-2026-00001/ })).toBeNull();
    const option = await within(dialog).findByRole("option", { name: /TKT-2026-00002 - Burst/ });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search.getAttribute("aria-activedescendant")).toBe(option.id);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(within(dialog).queryByRole("listbox")).toBeNull();
    const confirm = within(dialog).getByRole("button", { name: "ยืนยันย้ายรายงาน" });
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() =>
      expect(submit).toHaveBeenCalledExactlyOnceWith({ targetTicketId: targetTicket.id }),
    );
    if (last) {
      expect(
        (await within(dialog).findByRole("link", { name: "ไปหน้ารวมเคส (Merge)" })).getAttribute(
          "href",
        ),
      ).toBe(`/reviewer/tickets/merge?source=${sourceTicket.ticketNumber}`);
      expect(fetch.mock.calls.filter(([path]) => path === detailPath)).toHaveLength(1);
      fireEvent.keyDown(dialog, { key: "Escape" });
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(fetch.mock.calls.filter(([path]) => path === detailPath)).toHaveLength(2),
    );
  },
);

it("explains that the last Report must use Merge", () => {
  const error = new ApiError(409, {
    code: "LAST_REPORT_USE_MERGE",
    message: "",
    details: {},
    requestId: null,
  });
  expect(reviewerErrorMessage(error)).toMatch(/รายงานสุดท้าย.*รวมเคส/);
});

it.each([
  [409, "TICKET_IS_FINAL"],
  [404, "NOT_FOUND"],
] as const)("refreshes the Move source after %s %s", async (status, code) => {
  let reads = 0;
  installFetch((path) => {
    if (path === detailPath) {
      reads++;
      if (reads === 1) return Response.json({ ...sourceTicket, reports: splitReports });
      return code === "NOT_FOUND"
        ? fail(status, code)
        : Response.json({ ...sourceTicket, status: "RESOLVED", reports: splitReports });
    }
    if (path === moveCandidatesPath)
      return Response.json({ aiStatus: "UNAVAILABLE", candidates: [] });
    if (path.startsWith("/api/v1/reviewer/tickets?")) {
      return Response.json({
        items: [targetTicket],
        pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
      });
    }
    return fail(status, code);
  });
  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: /ย้ายเรื่อง RPT-2026-00001/ }));
  fireEvent.click(screen.getByRole("button", { name: movePickerLabel }));
  fireEvent.click(await screen.findByRole("option", { name: /TKT-2026-00002/ }));
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันย้ายรายงาน" }));
  await waitFor(() => expect(reads).toBe(2));
  await waitFor(() => expect(screen.queryByRole("button", { name: /ย้ายเรื่อง/ })).toBeNull());
});

it.each([
  [409, "TICKET_IS_FINAL", "เรื่องนี้แก้ไขเสร็จแล้ว กรุณาตรวจสอบสถานะล่าสุด"],
  [404, "NOT_FOUND", "ไม่พบรายงานหรือเรื่องที่ระบุ"],
  [403, "SEPARATION_OF_DUTIES_VIOLATION", "คุณไม่สามารถตรวจสอบรายงานหรือเรื่องที่คุณเป็นผู้แจ้งได้"],
] as const)("closes and refreshes on shortlist conflict %s %s", async (status, code, message) => {
  const errorToast = vi.spyOn(toast, "error");
  const fetch = installFetch((path) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === moveCandidatesPath) return fail(status, code);
    return fail(500, "INTERNAL_ERROR");
  });

  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "ย้ายเรื่อง RPT-2026-00001" }));
  await waitFor(() => expect(errorToast).toHaveBeenCalledExactlyOnceWith(message));
  await screen.findByRole("button", { name: "ย้ายเรื่อง RPT-2026-00001" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch.mock.calls.filter(([path]) => path === detailPath)).toHaveLength(2);
  expect(fetch.mock.calls.filter(([path]) => path.startsWith(ticketListPath))).toHaveLength(0);
});

it("fetches Move destinations only while open and refreshes page one on reopen", async () => {
  let initialPageReads = 0;
  let searchSignal: AbortSignal | null | undefined;
  const nextTitle = "Fresh active destination";
  const fetch = installFetch((path, options) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === moveCandidatesPath)
      return Response.json({ aiStatus: "COMPLETED", candidates: [] });
    if (path.startsWith(ticketListPath)) {
      if (path.includes("q=Burst")) {
        searchSignal = options.signal;
        return new Promise<Response>((_, reject) => {
          searchSignal?.addEventListener("abort", () => reject(searchSignal?.reason), {
            once: true,
          });
        });
      }
      initialPageReads++;
      return Response.json({
        items: [
          { ...targetTicket, title: initialPageReads === 1 ? targetTicket.title : nextTitle },
        ],
        pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
      });
    }
    return fail(500, "INTERNAL_ERROR");
  });
  const listCalls = () => fetch.mock.calls.filter(([path]) => path.startsWith(ticketListPath));

  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "ย้ายเรื่อง RPT-2026-00001" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText("0 เรื่อง")).toBeTruthy();
  expect(listCalls()).toHaveLength(0);

  const trigger = dialog.getByRole("button", { name: movePickerLabel });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const search = dialog.getByRole<HTMLInputElement>("combobox", { name: "ค้นหาเลขเรื่องหรือชื่อเรื่อง" });
  await dialog.findByRole("option", { name: /Burst water pipe/ });
  fireEvent.change(search, { target: { value: "Burst" } });
  expect(fireEvent.keyDown(search, { key: "Home" })).toBe(true);
  expect(fireEvent.keyDown(search, { key: "End" })).toBe(true);
  expect(fireEvent.keyDown(search, { key: "ArrowDown" })).toBe(true);
  await waitFor(() => expect(searchSignal).toBeDefined());
  fireEvent.keyDown(search, { key: "Escape" });
  expect(searchSignal?.aborted).toBe(true);
  expect(dialog.queryByRole("listbox")).toBeNull();

  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(listCalls()).toHaveLength(2);
  fireEvent.click(trigger);
  expect(dialog.queryByRole("option", { name: /Burst water pipe/ })).toBeNull();
  expect(await dialog.findByRole("option", { name: /Fresh active destination/ })).toBeTruthy();
  expect(listCalls().map(([path]) => path)).toEqual([
    ticketListPath + "page=1&pageSize=25",
    ticketListPath + "q=Burst&page=1&pageSize=25",
    ticketListPath + "page=1&pageSize=25",
  ]);
});

it("closes and aborts the destination picker when a Move starts", async () => {
  let listSignal: AbortSignal | null | undefined;
  let finishMove: (response: Response) => void = () => {};
  installFetch((path, options) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === moveCandidatesPath)
      return Response.json({
        aiStatus: "COMPLETED",
        candidates: [{ similarity: 85, ticket: targetTicket }],
      });
    if (path.startsWith(ticketListPath)) {
      listSignal = options.signal;
      return new Promise<Response>((_, reject) => {
        listSignal?.addEventListener("abort", () => reject(listSignal?.reason), { once: true });
      });
    }
    if (path === movePath)
      return new Promise<Response>((resolve) => {
        finishMove = resolve;
      });
    return fail(500, "INTERNAL_ERROR");
  });
  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "ย้ายเรื่อง RPT-2026-00001" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(await dialog.findByRole("button", { name: /เลือกเรื่องนี้/ }));
  const trigger = dialog.getByRole<HTMLButtonElement>("button", { name: movePickerLabel });
  fireEvent.click(trigger);
  expect(dialog.getByRole("listbox")).toBeTruthy();

  fireEvent.click(dialog.getByRole("button", { name: "ยืนยันย้ายรายงาน" }));
  expect(trigger.disabled).toBe(true);
  expect(dialog.queryByRole("listbox")).toBeNull();
  expect(listSignal?.aborted).toBe(true);

  finishMove(fail(503, "SERVICE_UNAVAILABLE"));
  await waitFor(() => expect(trigger.disabled).toBe(false));
  expect(dialog.queryByRole("listbox")).toBeNull();
});

it("filters self-reported Move destinations and offers the next page", async () => {
  installFetch((path) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === moveCandidatesPath)
      return Response.json({ aiStatus: "UNAVAILABLE", candidates: [] });
    const secondPage = new URL(path, "http://localhost").searchParams.get("page") === "2";
    return Response.json({
      items: secondPage
        ? [targetTicket]
        : [
            sourceTicket,
            { ...targetTicket, isSelfReported: true },
            { ...targetTicket, status: "RESOLVED" },
          ],
      pagination: { page: secondPage ? 2 : 1, pageSize: 25, totalItems: 26, totalPages: 2 },
    });
  });
  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: /ย้ายเรื่อง RPT-2026-00001/ }));
  expect(await screen.findByText(/ไม่มีข้อมูลความคล้ายจาก AI/)).toBeTruthy();
  expect(screen.queryByText("0 เรื่อง")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: movePickerLabel }));
  expect(await screen.findByText(/ไม่มีเรื่องปลายทางอื่นในหน้านี้/)).toBeTruthy();
  expect(within(screen.getByRole("listbox")).queryByRole("option")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ถัดไป" }));
  expect(await screen.findByRole("option", { name: /TKT-2026-00002/ })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "ค้นหาเลขเรื่องหรือชื่อเรื่อง" }), {
    key: "Escape",
  });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("keeps Move discoverable on a single-Report Ticket and opens the Merge handoff directly", async () => {
  const fetch = installFetch((path) =>
    path === detailPath
      ? Response.json({ ...sourceTicket, reports: [splitReports[0]] })
      : fail(404, "NOT_FOUND"),
  );
  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: /ย้ายเรื่อง RPT-2026-00001/ }));
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).getByRole("link", { name: "ไปหน้ารวมเคส (Merge)" }).getAttribute("href"),
  ).toBe(`/reviewer/tickets/merge?source=${sourceTicket.ticketNumber}`);
  expect(screen.queryByRole("link", { name: "แยกเป็นเรื่องใหม่" })).toBeNull();
  expect(
    fetch.mock.calls.some(
      ([path]) => path.startsWith("/api/v1/reviewer/tickets?") || path === moveCandidatesPath,
    ),
  ).toBe(false);
});

it("shows ranked Move advice and synchronizes both ways with manual selection", async () => {
  const other = {
    ...targetTicket,
    id: "other",
    ticketNumber: "TKT-2026-00003",
    title: "Gate walkway",
  };
  installFetch((path) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === moveCandidatesPath)
      return Response.json({
        aiStatus: "COMPLETED",
        candidates: [
          { similarity: 86.5, ticket: targetTicket },
          { similarity: 51.2, ticket: other },
        ],
      });
    if (path.startsWith("/api/v1/reviewer/tickets?"))
      return Response.json({
        items: [other, targetTicket],
        pagination: { page: 1, pageSize: 25, totalItems: 2, totalPages: 1 },
      });
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerTicketScreen ticketNumber={sourceTicket.ticketNumber} />);
  const trigger = await screen.findByRole("button", { name: "ย้ายเรื่อง RPT-2026-00001" });
  const article = trigger.closest("article")!;
  const report = within(article);
  expect(report.getByRole("heading", { level: 3 })).toBeTruthy();
  expect(report.queryByText(/ภาพหลักฐาน/)).toBeNull();
  const detach = report.getByRole("button", { name: "ถอนและปฏิเสธ RPT-2026-00001" });
  expect(trigger.parentElement).toBe(detach.parentElement);
  expect([trigger, detach].every((button) => button.classList.contains("min-h-11"))).toBe(true);
  fireEvent.click(trigger);
  const dialog = within(await screen.findByRole("dialog"));
  const source = within(dialog.getByRole("region", { name: "รายงานที่จะย้าย" }));
  const destination = within(dialog.getByRole("region", { name: "เรื่องปลายทาง" }));
  expect(source.getByText(splitReports[0].reportNumber)).toBeTruthy();
  expect(source.getByText(splitReports[0].aiGeneratedTitle ?? splitReports[0].title)).toBeTruthy();
  expect(destination.getByText("ยังไม่ได้เลือกเรื่องปลายทาง")).toBeTruthy();
  const picker = dialog.getByRole<HTMLButtonElement>("button", {
    name: /ค้นหาและเลือกเรื่องปลายทาง เลือกเรื่องปลายทาง/,
  });
  expect(picker.labels?.[0]?.textContent).toBe("ค้นหาและเลือกเรื่องปลายทาง");
  await dialog.findByText("อันดับ 1 · ความมั่นใจ 87%");
  const recommendations = dialog.getAllByRole("listitem");
  expect(recommendations.map((item) => item.textContent)).toEqual([
    expect.stringContaining("อันดับ 1 · ความมั่นใจ 87%"),
    expect.stringContaining("อันดับ 2 · ความมั่นใจ 51%"),
  ]);
  const suggestion = within(recommendations[0]).getByRole("button", { name: /เลือกเรื่องนี้/ });
  fireEvent.click(suggestion);
  expect(suggestion.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(suggestion);
  expect(suggestion.getAttribute("aria-pressed")).toBe("false");
  expect(destination.getByText("ยังไม่ได้เลือกเรื่องปลายทาง")).toBeTruthy();
  fireEvent.click(suggestion);
  expect(destination.getByRole("status").textContent).toContain(targetTicket.ticketNumber);
  expect(destination.getByText(targetTicket.title)).toBeTruthy();
  fireEvent.click(
    dialog.getByRole("button", {
      name: `ค้นหาและเลือกเรื่องปลายทาง ${targetTicket.ticketNumber} - ${targetTicket.title}`,
    }),
  );
  fireEvent.click(await dialog.findByRole("option", { name: /TKT-2026-00003 - Gate walkway/ }));
  expect(
    within(recommendations[1])
      .getByRole("button", { name: /เลือกเรื่องนี้/ })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    dialog.getByRole("button", { name: "ค้นหาและเลือกเรื่องปลายทาง TKT-2026-00003 - Gate walkway" }),
  ).toBeTruthy();
  expect(destination.getByRole("status").textContent).toContain(other.ticketNumber);
  fireEvent.click(dialog.getByRole("button", { name: "ล้าง" }));
  expect(destination.getByText("ยังไม่ได้เลือกเรื่องปลายทาง")).toBeTruthy();
  expect(document.activeElement).toBe(picker);
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "ยืนยันย้ายรายงาน" }).disabled).toBe(
    true,
  );
});

const splitAdvice = {
  suggestedTitle: "AI title",
  suggestedSummary: "AI summary",
  suggestedCategoryId: "cat-1",
  suggestedSeverity: "HIGH",
  severityDetails: computeSeverity({
    safetyRisk: 2,
    operationalImpact: 2,
    affectedScope: 2,
    urgency: 2,
  }),
  severityConfidence: 0.81,
  rationale: "เหตุผลจากรายงาน",
  recommendedDepartmentIds: [deptA.id],
  keywords: [],
  modelVersion: "test",
};

it("enforces Split selection and location, ignores stale AI, and submits after an outage", async () => {
  let resolveOld: ((response: Response) => void) | undefined;
  const submit = vi.fn();
  let previews = 0;
  let pendingPreviewSignal: AbortSignal | null | undefined;
  installFetch((path, options) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === `${splitPath}/preview`) {
      previews++;
      if (previews === 1)
        return new Promise<Response>((resolve) => {
          resolveOld = resolve;
        });
      if (previews === 2) return Response.json(splitAdvice);
      if (previews === 3) return fail(503, "SERVICE_UNAVAILABLE");
      if (previews === 4) throw new TypeError("network unavailable");
      pendingPreviewSignal = options.signal;
      return new Promise<Response>(() => {});
    }
    if (path === splitPath) {
      submit(JSON.parse(String(options.body)));
      return Response.json({ newTicketNumber: targetTicket.ticketNumber }, { status: 201 });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerSplitScreen ticketNumber={sourceTicket.ticketNumber} />);
  const check = (number: number) => {
    const report = splitReports[number - 1];
    return screen.getByRole<HTMLInputElement>("checkbox", {
      name: `${report.reportNumber} ${report.aiGeneratedTitle ?? report.title}`,
    });
  };
  const radio = (number: number) =>
    screen.getByRole<HTMLInputElement>("radio", { name: new RegExp(`RPT-2026-0000${number}`) });
  await screen.findByRole("heading", { name: "เลือกรายงานที่จะแยก" });
  expect(screen.getByText(sourceTicket.title)).toBeTruthy();
  expect(screen.getByRole("link", { name: "ยกเลิก" }).getAttribute("href")).toBe(
    `/reviewer/tickets/${sourceTicket.ticketNumber}`,
  );
  const previewButton = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: "ให้ AI ช่วยสรุปจากรายงานที่เลือก" });
  const submitButton = screen.getByRole<HTMLButtonElement>("button", { name: "ยืนยันแยกเป็นเรื่องใหม่" });
  expect(previewButton().disabled).toBe(true);
  expect(submitButton.disabled).toBe(true);
  fireEvent.click(check(1));
  expect(radio(1).checked).toBe(true);
  fireEvent.click(previewButton());
  await waitFor(() => expect(resolveOld).toBeDefined());
  fireEvent.click(check(2));
  expect(check(3).disabled).toBe(true);
  fireEvent.click(check(1));
  expect(radio(2).checked).toBe(true);
  expect(screen.getByText(/พิกัดและสถานที่ของเรื่องใหม่/).textContent).toContain("RPT-2026-00002");
  expect(screen.getByText(/แยก 1 รายงานไปยังเรื่องใหม่ · คงเหลือ 2 รายงาน/)).toBeTruthy();
  expect(check(3).disabled).toBe(false);
  resolveOld?.(Response.json({ ...splitAdvice, suggestedTitle: "Old AI title" }));
  fireEvent.click(previewButton());
  expect(await screen.findByText(/ความมั่นใจ 81%/)).toBeTruthy();
  expect(screen.queryByText("Old AI title")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ใช้คำแนะนำ" }));
  expect(submitButton.disabled).toBe(false);
  fireEvent.click(previewButton());
  expect(await screen.findByText("กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้")).toBeTruthy();
  fireEvent.click(previewButton());
  expect(await screen.findByText("กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้")).toBeTruthy();
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: /ชื่อเรื่อง/ });
  fireEvent.change(title, { target: { value: " ".repeat(3) } });
  expect(submitButton.disabled).toBe(true);
  fireEvent.change(title, { target: { value: " ".concat("ก".repeat(201)) } });
  expect(submitButton.disabled).toBe(true);
  expect(screen.getByText("201/200").getAttribute("data-invalid")).toBe("true");
  fireEvent.change(title, { target: { value: "  Manual title  " } });
  fireEvent.click(previewButton());
  await waitFor(() => expect(pendingPreviewSignal).toBeTruthy());
  const form = submitButton.form!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith(`/reviewer/tickets/${targetTicket.ticketNumber}`),
  );
  expect(pendingPreviewSignal?.aborted).toBe(true);
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    reportIds: [splitReports[1].id],
    primaryLocationReportId: splitReports[1].id,
    title: "Manual title",
    summary: "AI summary",
    categoryId: "cat-1",
    severityFactors: { safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 },
    departmentIds: [deptA.id],
  });
});

it.each(["TICKET_IS_FINAL", "LAST_REPORT_REMAINING_REQUIRED"])(
  "refreshes the Split source and clears stale selection after %s",
  async (code) => {
    let reads = 0;
    installFetch((path) => {
      if (path === detailPath) {
        reads++;
        const updated = reads > 1;
        return Response.json({
          ...sourceTicket,
          status: updated && code === "TICKET_IS_FINAL" ? "RESOLVED" : sourceTicket.status,
          reports: updated ? splitReports.slice(0, 2) : splitReports,
        });
      }
      return fail(409, code);
    });
    open(<ReviewerSplitScreen ticketNumber={sourceTicket.ticketNumber} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: /RPT-2026-00001/ }));
    fireEvent.click(screen.getByRole("button", { name: "ให้ AI ช่วยสรุปจากรายงานที่เลือก" }));
    const message = code === "TICKET_IS_FINAL" ? /กรุณาตรวจสอบสถานะล่าสุด/ : /กรุณาตรวจสอบรายการล่าสุด/;
    expect((await screen.findByRole("alert")).textContent).toMatch(message);
    await waitFor(() => expect(reads).toBe(2));
    if (code === "TICKET_IS_FINAL") {
      expect(await screen.findByText(/เรื่องนี้ปิดงานแล้ว/)).toBeTruthy();
    } else {
      await waitFor(() =>
        expect(screen.queryByRole("checkbox", { name: /RPT-2026-00003/ })).toBeNull(),
      );
      expect(
        screen.getByRole<HTMLInputElement>("checkbox", { name: /RPT-2026-00001/ }).checked,
      ).toBe(false);
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "ยืนยันแยกเป็นเรื่องใหม่" }).disabled,
      ).toBe(true);
    }
  },
);

it("shows Split recommendation names and waits for master data before applying advice", async () => {
  let resolveMaster!: (value: Response) => void;
  const delayedMaster = new Promise<Response>((resolve) => {
    resolveMaster = resolve;
  });
  installFetch(
    (path) => {
      if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
      return Response.json(splitAdvice);
    },
    ["REVIEWER"],
    () => delayedMaster,
  );
  open(<ReviewerSplitScreen ticketNumber={sourceTicket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("checkbox", { name: /RPT-2026-00001/ }));
  fireEvent.click(screen.getByRole("button", { name: "ให้ AI ช่วยสรุปจากรายงานที่เลือก" }));
  const apply = await screen.findByRole<HTMLButtonElement>("button", { name: "ใช้คำแนะนำ" });
  expect(apply.disabled).toBe(true);
  resolveMaster(Response.json(master));
  expect(await screen.findByText("ประเภทปัญหา ไฟฟ้า")).toBeTruthy();
  expect(screen.getByText("หน่วยงานที่แนะนำ ซ่อมบำรุง")).toBeTruthy();
  expect(apply.disabled).toBe(false);
});
