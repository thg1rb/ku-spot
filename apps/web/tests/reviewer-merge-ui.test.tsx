// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Option } from "@/components/shared/Controls";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import ReviewerMergeScreen from "@/features/reviewer/screens/ReviewerMergeScreen";
import ReviewerSplitScreen from "@/features/reviewer/screens/ReviewerSplitScreen";
import ReviewerQueueScreen from "@/features/reviewer/screens/ReviewerQueueScreen";
import ReviewerTicketScreen from "@/features/reviewer/screens/ReviewerTicketScreen";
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
) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return roles
        ? Response.json({ id: "session-reviewer", username: "reviewer", roles })
        : fail(401, "UNAUTHENTICATED");
    if (path === "/api/v1/public/master-data") return Response.json(master);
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
      severity: "CRITICAL",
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
  aiGeneratedTitle: null,
  description: `Report description ${number}`,
  location: { ...sourceTicket.location, locationName: `Gate ${number}` },
  images: [],
  reporterUsername: "reporter",
  submittedAt: stamp,
}));
const detailPath = `/api/v1/reviewer/tickets/${sourceTicket.ticketNumber}`;
const movePath = `/api/v1/reviewer/tickets/${sourceTicket.id}/reports/${splitReports[0].id}/move`;
const splitPath = `/api/v1/reviewer/tickets/${sourceTicket.id}/split`;

it.each([false, true])(
  "moves a Report or hands a stale last-Report attempt to Merge (%s)",
  async (last) => {
    const submit = vi.fn();
    const fetch = installFetch((path, options) => {
      if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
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
    fireEvent.change(within(dialog).getByRole("searchbox"), { target: { value: "Burst" } });
    await waitFor(() =>
      expect(fetch.mock.calls.some(([path]) => path.includes("q=Burst"))).toBe(true),
    );
    expect(within(dialog).queryByRole("radio", { name: /TKT-2026-00001/ })).toBeNull();
    fireEvent.click(await within(dialog).findByRole("radio", { name: /TKT-2026-00002/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "ยืนยันย้ายรายงาน" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith({ targetTicketId: targetTicket.id }));
    if (last) {
      expect(
        (await within(dialog).findByRole("link", { name: "ไปหน้ารวมเคส (Merge)" })).getAttribute(
          "href",
        ),
      ).toBe(`/reviewer/tickets/merge?source=${sourceTicket.ticketNumber}`);
    } else {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(fetch.mock.calls.filter(([path]) => path === detailPath)).toHaveLength(2),
      );
    }
  },
);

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
  expect(fetch.mock.calls.some(([path]) => path.startsWith("/api/v1/reviewer/tickets?"))).toBe(
    false,
  );
});

it("enforces Split selection and location, ignores stale AI, and submits after an outage", async () => {
  let resolveOld: ((response: Response) => void) | undefined;
  const submit = vi.fn();
  const advice = {
    suggestedTitle: "AI title",
    suggestedSummary: "AI summary",
    suggestedCategoryId: "cat-1",
    suggestedSeverity: "HIGH",
    severityConfidence: 0.81,
    rationale: "เหตุผลจากรายงาน",
    recommendedDepartmentIds: [deptA.id],
    keywords: [],
    modelVersion: "test",
  };
  let previews = 0;
  installFetch((path, options) => {
    if (path === detailPath) return Response.json({ ...sourceTicket, reports: splitReports });
    if (path === `${splitPath}/preview`) {
      previews++;
      if (previews === 1)
        return new Promise<Response>((resolve) => {
          resolveOld = resolve;
        });
      return previews === 2 ? Response.json(advice) : fail(503, "SERVICE_UNAVAILABLE");
    }
    if (path === splitPath) {
      submit(JSON.parse(String(options.body)));
      return Response.json({ newTicketNumber: targetTicket.ticketNumber }, { status: 201 });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerSplitScreen ticketNumber={sourceTicket.ticketNumber} />);
  const check = (number: number) =>
    screen.getByRole<HTMLInputElement>("checkbox", { name: new RegExp(`RPT-2026-0000${number}`) });
  const radio = (number: number) =>
    screen.getByRole<HTMLInputElement>("radio", { name: new RegExp(`RPT-2026-0000${number}`) });
  await screen.findByRole("heading", { name: "เลือกรายงานที่จะแยก" });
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
  expect(check(3).disabled).toBe(false);
  resolveOld?.(Response.json({ ...advice, suggestedTitle: "Old AI title" }));
  fireEvent.click(previewButton());
  expect(await screen.findByText(/ความมั่นใจ 81%/)).toBeTruthy();
  expect(screen.queryByText("Old AI title")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ใช้คำแนะนำ" }));
  expect(submitButton.disabled).toBe(false);
  fireEvent.click(previewButton());
  expect(await screen.findByText("กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้")).toBeTruthy();
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: /ชื่อเรื่อง/ });
  fireEvent.change(title, { target: { value: " ".repeat(3) } });
  expect(submitButton.disabled).toBe(true);
  fireEvent.change(title, { target: { value: " ".concat("ก".repeat(201)) } });
  expect(submitButton.disabled).toBe(true);
  fireEvent.change(title, { target: { value: "  Manual title  " } });
  fireEvent.click(submitButton);
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith(`/reviewer/tickets/${targetTicket.ticketNumber}`),
  );
  expect(submit).toHaveBeenCalledWith({
    reportIds: [splitReports[1].id],
    primaryLocationReportId: splitReports[1].id,
    title: "Manual title",
    summary: "AI summary",
    categoryId: "cat-1",
    severity: "HIGH",
    departmentIds: [deptA.id],
  });
});
