// @vitest-environment jsdom

import { bangkhen, sriracha } from "./campus-fixtures";

import { computeSeverity } from "@/lib/domain/severity";

import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { Option } from "@/components/shared/Controls";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import { DepartmentManager } from "@/features/reviewer/components/TicketReviewControls";
import { AIRecommendationStrip } from "@/features/reviewer/components/AIRecommendationStrip";
import ReviewerQueueScreen from "@/features/reviewer/screens/ReviewerQueueScreen";
import ReviewerReportScreen from "@/features/reviewer/screens/ReviewerReportScreen";
import ReviewerTicketScreen from "@/features/reviewer/screens/ReviewerTicketScreen";
import type { ReviewerQueueItem, ReviewerTicketDetail } from "@/lib/api/reviewer";
import type { AIAnalysisRun, Role } from "@/types/domain";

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

const stamp = "2026-11-29T08:00:00Z";
const report: ReviewerQueueItem = {
  id: "report-id",
  reportNumber: "RPT-2026-00001",
  title: "Broken walkway",
  description: "Concrete broke",
  location: {
    locationId: null,
    locationName: "North gate",
    detailNote: null,
    lat: 13.85,
    lng: 100.56,
  },
  aiGeneratedTitle: null,
  latestAiRun: null,
  images: [],
  reporterUsername: "student",
  version: 1,
  submittedAt: stamp,
  updatedAt: stamp,
  isSelfReported: false,
  requestedTargetTicketId: null,
  requestedTargetTicketNumber: null,
};
const department = { id: "dept-a", name: "ซ่อมบำรุง", isActive: true, responsibilityScope: "" };
const secondDepartment = {
  id: "dept-b",
  name: "งานอาคาร",
  isActive: true,
  responsibilityScope: "",
};
const master = {
  categories: [
    { id: "category", name: "สถานที่", description: "", isActive: true },
    { id: "electrical", name: "ระบบไฟฟ้า", description: "", isActive: true },
    { id: "historical", name: "หมวดหมู่เดิม", description: "", isActive: false },
  ],
  departments: [department, secondDepartment],
  locations: [],
};
const assignments = [
  {
    departmentId: department.id,
    name: department.name,
    assignedBy: "reviewer",
    assignedAt: stamp,
    isCompleted: true,
    completedAt: stamp,
    completedBy: "staff",
    completionNote: null,
  },
  {
    departmentId: secondDepartment.id,
    name: secondDepartment.name,
    assignedBy: "reviewer",
    assignedAt: stamp,
    isCompleted: false,
    completedAt: null,
    completedBy: null,
    completionNote: null,
  },
];
const ticket: ReviewerTicketDetail = {
  id: "ticket-id",
  ticketNumber: "TKT-2026-00001",
  title: "Gate repairs",
  summary: "Repair broken pavement",
  status: "WAITING_INFORMATION",
  severity: "HIGH",
  severityAssessment: computeSeverity({
    safetyRisk: 2,
    operationalImpact: 2,
    affectedScope: 2,
    urgency: 2,
  }),
  categoryId: "category",
  categoryName: "ประเภทเดิม",
  location: report.location,
  departments: assignments,
  confirmedAt: stamp,
  resolvedAt: null,
  resolutionSummary: null,
  confirmedReportCount: 1,
  isSelfReported: false,
  pendingReevaluation: null,
  thumbnailUrl: null,
  reevaluationRevision: 0,
  publicActivities: [],
  reports: [report],
};
const completedReevaluation: NonNullable<ReviewerTicketDetail["pendingReevaluation"]> = {
  id: "reeval-completed",
  ticketId: ticket.id,
  triggeredByReportId: report.id,
  ticketRevision: 1,
  status: "COMPLETED",
  isOutdated: false,
  suggestedTitle: "Updated title",
  suggestedSummary: "Updated summary",
  suggestedSeverity: "HIGH",
  severityDetails: computeSeverity({
    safetyRisk: 2,
    operationalImpact: 2,
    affectedScope: 2,
    urgency: 2,
  }),
  recommendedDepartmentIds: [department.id, secondDepartment.id],
  rationale: "ต้องประสานงานเพิ่ม",
  modelVersion: "gemini-2.5-flash",
  errorMessage: null,
  isReviewed: false,
  createdAt: stamp,
};
const workspace = "/api/v1/reviewer";
const reportURL = workspace + "/reports/" + report.id;
const ticketURL = workspace + "/tickets/" + ticket.ticketNumber;
const ticketMetadataURL = workspace + "/tickets/" + ticket.id;

function respondPage<T>(items: T[], counts?: object) {
  return Response.json({
    items,
    counts,
    pagination: {
      page: 1,
      pageSize: 25,
      totalItems: items.length,
      totalPages: items.length ? 1 : 0,
    },
  });
}

const respondQueue = (item = report) =>
  respondPage([item], {
    pendingCount: Number(!item.isSelfReported),
    reviewableCount: Number(!item.isSelfReported),
    activeTicketCount: 2,
  });
const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
  Response.json({ error: { code, message: code, details, requestId: "test" } }, { status });

function installFetch(
  handle: (path: string, options: RequestInit) => Response | Promise<Response>,
  roles: Role[] | null = ["REVIEWER"],
  masterData: typeof master & { campuses?: (typeof bangkhen)[] } = master,
  reviewerCampusIds?: string[],
) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return roles
        ? Response.json({ id: "session-reviewer", username: "reviewer", roles, reviewerCampusIds })
        : fail(401, "UNAUTHENTICATED");
    if (path === "/api/v1/campus/master-data") return Response.json(masterData);
    return handle(path, options);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function open(element: ReactNode) {
  return render(<LiveSessionProvider>{element}</LiveSessionProvider>);
}

function activate(label: string | RegExp) {
  fireEvent.mouseDown(screen.getByRole("tab", { name: label }), { button: 0, ctrlKey: false });
}

async function fillVerifiedFields() {
  fireEvent.change(screen.getByLabelText("ประเภทปัญหา"), { target: { value: "category" } });
  for (const name of ["เสี่ยงบาดเจ็บ / เสียหาย", "กระทบการใช้งานหลัก", "ทั้งชั้น / หลายห้อง", "ภายในวันนี้"]) {
    fireEvent.click(screen.getByRole("radio", { name }));
  }
  const trigger = screen.getByRole("button", { name: /หน่วยงานที่รับผิดชอบ/ });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("checkbox", { name: "ซ่อมบำรุง" }));
  fireEvent.click(trigger);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  push.mockReset();
});

it("uses the live queue, debounced search, and ticket tab with caller-eligible counts", async () => {
  const fetch = installFetch((path) => {
    if (path.startsWith(workspace + "/queue"))
      return respondQueue({
        ...report,
        requestedTargetTicketNumber: ticket.ticketNumber,
      });
    if (path.startsWith(workspace + "/tickets"))
      return respondPage([{ ...ticket, pendingReevaluation: completedReevaluation }]);
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerQueueScreen />);
  expect((await screen.findByRole("link", { name: /เปิดรายงาน/ })).getAttribute("href")).toBe(
    "/reviewer/reports/" + report.reportNumber,
  );
  const stats = within(screen.getByRole("banner"));
  expect(stats.getAllByRole("term").map((term) => term.textContent)).toEqual([
    "รอตรวจสอบ",
    "เคสที่กำลังดำเนินการ",
  ]);
  expect(stats.getAllByRole("definition").map((value) => value.textContent)).toEqual(["1", "2"]);
  expect(screen.queryByLabelText("สิทธิ์ตรวจสอบ")).toBeNull();
  expect(screen.getByText(/ผู้แจ้งระบุ/).textContent).toContain(ticket.ticketNumber);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "student" } });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("q=student"), expect.anything()),
  );
  const queueRequests = () =>
    fetch.mock.calls.filter(([path]) => path.startsWith(workspace + "/queue"));
  const baseline = queueRequests().length;
  activate(/^เคสปัญหา/);
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  expect((await screen.findByRole("link", { name: /จัดการเคส/ })).getAttribute("href")).toBe(
    "/reviewer/tickets/" + ticket.ticketNumber,
  );
  expect(screen.getByText("รอทบทวน AI")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("สถานะเคส"), { target: { value: "RESOLVED" } });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "gate" } });
  await waitFor(() => {
    const requests = fetch.mock.calls.map(([path]) => path);
    expect(
      requests.some(
        (path) =>
          path.includes("/tickets?") && path.includes("q=gate") && path.includes("status=RESOLVED"),
      ),
    ).toBe(true);
  });
  expect(queueRequests()).toHaveLength(baseline);
  activate(/^รอตรวจสอบ/);
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("student");
});

it.each(["REPORTER", "ADMINISTRATOR"] as const)(
  "denies live workspace access for %s",
  async (role) => {
    const fetch = installFetch(() => respondQueue(), [role]);
    open(<ReviewerQueueScreen />);
    expect(await screen.findByText("คุณไม่มีสิทธิ์เข้าถึงหน้านี้")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

it("denies a live self-reported pending report without loading workspace data", async () => {
  const fetch = installFetch(() => fail(403, "SEPARATION_OF_DUTIES_VIOLATION"));
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByText("คุณไม่สามารถเข้าดูหรือตรวจสอบรายงานที่คุณเป็นผู้แจ้งได้");
  expect(screen.queryByText(report.description)).toBeNull();
  expect(screen.queryByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" })).toBeNull();
  expect(screen.queryByRole("button", { name: "ลองอีกครั้ง" })).toBeNull();
  expect(screen.getByRole("link", { name: "กลับคิวตรวจสอบ" }).getAttribute("href")).toBe("/reviewer");
  expect(screen.getByRole("link", { name: "ไปที่รายงานของฉัน" }).getAttribute("href")).toBe(
    "/my-reports",
  );
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    "/api/v1/me",
    workspace + "/queue?reportNumber=" + report.reportNumber,
  ]);
});

it("denies a live self-reported ticket and links to its public detail", async () => {
  const fetch = installFetch(() => fail(403, "SEPARATION_OF_DUTIES_VIOLATION"));
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  await screen.findByText("คุณไม่สามารถเข้าดูหรือจัดการเรื่องที่คุณเป็นผู้แจ้งในหน้าผู้ตรวจสอบได้");
  expect(screen.queryByText(ticket.title)).toBeNull();
  expect(screen.queryByText(ticket.summary)).toBeNull();
  expect(screen.queryByText("ข้อเสนอแนะอัปเดตเรื่องจาก AI")).toBeNull();
  expect(screen.queryByRole("button", { name: "นำข้อเสนอแนะไปใช้" })).toBeNull();
  expect(screen.queryByRole("button", { name: "ลองอีกครั้ง" })).toBeNull();
  expect(screen.getByRole("link", { name: "กลับคิวตรวจสอบ" }).getAttribute("href")).toBe("/reviewer");
  expect(screen.getByRole("link", { name: "เปิดรายละเอียดเรื่อง" }).getAttribute("href")).toBe(
    "/tickets/" + ticket.ticketNumber,
  );
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/v1/me", ticketURL]);
});

it("reloads stale report evidence and submits a new decision with the refreshed version", async () => {
  let current = report;
  const decisions = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue?reportNumber=")) return respondQueue(current);
    if (path === reportURL + "/confirm-new") {
      const body = JSON.parse(String(options.body));
      decisions(body);
      if (body.expectedVersion === 1) {
        current = { ...report, version: 2, title: "Updated walkway" };
        return fail(409, "STALE_REPORT_VERSION", { expectedVersion: 1, currentVersion: 2 });
      }
      return Response.json(
        { reportId: report.id, ticketId: ticket.id, ticketNumber: ticket.ticketNumber },
        { status: 201 },
      );
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  const title = (await screen.findByLabelText("ชื่อเรื่องใหม่")) as HTMLInputElement;
  expect(title.value).toBe(report.title);
  expect((screen.getByLabelText("ชื่อรายงานที่ยืนยัน") as HTMLInputElement).value).toBe(report.title);
  await fillVerifiedFields();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" }));
  const reload = await screen.findByRole("button", { name: "โหลดข้อมูลล่าสุด" });
  expect(screen.getByRole("alert").textContent).toContain("คุณกำลังตรวจ v1 แต่เวอร์ชันล่าสุดคือ v2");
  expect(
    (screen.getByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(reload);
  await screen.findByText("v2");
  expect((screen.getByLabelText("ชื่อเรื่องใหม่") as HTMLInputElement).value).toBe(current.title);
  await fillVerifiedFields();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" }));
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith("/reviewer/tickets/" + ticket.ticketNumber),
  );
  expect(decisions).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      expectedVersion: 2,
      title: current.title,
      reportTitle: current.title,
    }),
  );
});

it("filters self-reported targets and submits the selected active ticket ID", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue();
    if (path.startsWith(workspace + "/tickets"))
      return respondPage([
        ticket,
        {
          ...ticket,
          id: "self",
          ticketNumber: "TKT-2026-00002",
          title: "Self reported ticket",
          isSelfReported: true,
        },
      ]);
    if (path === reportURL + "/confirm-existing") {
      write(JSON.parse(String(options.body)));
      return Response.json({
        reportId: report.id,
        ticketId: ticket.id,
        ticketNumber: ticket.ticketNumber,
      });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByRole("tab", { name: "เพิ่มในเรื่องเดิม" });
  activate("เพิ่มในเรื่องเดิม");
  fireEvent.click(await screen.findByRole("button", { name: /เลือกเรื่องนี้/ }));
  expect(screen.queryByText("Self reported ticket")).toBeNull();
  await fillVerifiedFields();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ targetTicketId: ticket.id, expectedVersion: 1 }),
    ),
  );
});

it("requires a rejection reason and returns to the queue after success", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue();
    if (path === reportURL + "/reject") {
      write(JSON.parse(String(options.body)));
      return Response.json({ reportId: report.id, status: "REJECTED", version: 1 });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByRole("tab", { name: "ปฏิเสธ" });
  activate("ปฏิเสธ");
  fireEvent.click(screen.getByRole("button", { name: "ปฏิเสธรายงาน" }));
  expect(screen.getByRole("alert").textContent).toContain("กรุณาระบุเหตุผล");
  expect(write).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("เหตุผลที่ปฏิเสธ"), { target: { value: "นอกขอบเขต" } });
  fireEvent.click(screen.getByRole("button", { name: "ปฏิเสธรายงาน" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/reviewer"));
  expect(write).toHaveBeenCalledWith({ expectedVersion: 1, reason: "นอกขอบเขต" });
});

it("shows only assigned departments until editing and restores the selection on cancel", async () => {
  const available = Array.from({ length: 50 }, (_, index) => ({
    ...department,
    id: `option-${index + 1}`,
    name: `หน่วยงานตัวเลือก ${index + 1}`,
  }));
  const write = vi.fn();
  installFetch(
    (path) => {
      if (path === ticketURL) return Response.json(ticket);
      write(path);
      return fail(404, "NOT_FOUND");
    },
    ["REVIEWER"],
    {
      ...master,
      departments: [secondDepartment, ...available],
    },
  );
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  const panel = within(await screen.findByRole("region", { name: "จัดการหน่วยงาน" }));
  expect(panel.getByText(department.name)).toBeTruthy();
  expect(panel.getByText(secondDepartment.name)).toBeTruthy();
  expect(panel.getByText("เสร็จสิ้นแล้ว")).toBeTruthy();
  expect(panel.getByText("กำลังดำเนินการ")).toBeTruthy();
  expect(panel.queryByText(available[49].name)).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();

  const edit = () => fireEvent.click(panel.getByRole("button", { name: "แก้ไขหน่วยงาน" }));
  const picker = () => panel.getByRole("button", { name: /เพิ่มหรือเลือกหน่วยงานที่รับผิดชอบ/ });
  edit();
  expect(document.activeElement).toBe(picker());
  fireEvent.click(picker());
  const dropdown = within(await screen.findByRole("dialog", { name: "เลือกหน่วยงาน" }));
  expect(dropdown.getAllByRole("checkbox")).toHaveLength(52);
  const inactive = dropdown.getByRole("checkbox", { name: department.name });
  expect(inactive.getAttribute("aria-checked")).toBe("true");
  expect(dropdown.getByText("ปิดใช้งาน")).toBeTruthy();
  const search = dropdown.getByRole("searchbox", { name: "ค้นหาชื่อหน่วยงาน" });
  fireEvent.change(search, { target: { value: "ไม่พบ" } });
  expect(dropdown.getByText("ไม่พบหน่วยงานที่ตรงกับคำค้น")).toBeTruthy();
  fireEvent.click(dropdown.getByRole("button", { name: "ล้างคำค้น" }));
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: " 50 " } });
  expect(dropdown.getAllByRole("checkbox")).toHaveLength(1);
  fireEvent.click(dropdown.getByRole("checkbox", { name: available[49].name }));
  fireEvent.keyDown(search, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "เลือกหน่วยงาน" })).toBeNull();
  expect(panel.getByText("เพิ่มใหม่")).toBeTruthy();
  expect(panel.getByText("เพิ่ม 1 หน่วยงาน · นำออก 0 หน่วยงาน")).toBeTruthy();
  for (const name of [secondDepartment.name, department.name, available[49].name]) {
    fireEvent.click(panel.getByRole("button", { name: `นำ ${name} ออก` }));
  }
  expect(panel.getByText("กรุณาเลือกหน่วยงานอย่างน้อย 1 แห่ง")).toBeTruthy();
  fireEvent.click(panel.getByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" }));
  expect(panel.getByRole("alert").textContent).toContain("กรุณาเลือกอย่างน้อยหนึ่งหน่วยงาน");
  expect(write.mock.calls.filter(([path]) => path.endsWith("/departments"))).toHaveLength(0);
  fireEvent.click(panel.getByRole("button", { name: "ยกเลิก" }));
  expect(panel.queryByText("กำลังแก้ไข")).toBeNull();
  expect(document.activeElement).toBe(panel.getByRole("button", { name: "แก้ไขหน่วยงาน" }));
  expect(panel.getByText(secondDepartment.name)).toBeTruthy();
  edit();
  expect(picker().textContent).toContain("เลือกแล้ว 2 หน่วยงาน");
});

it("submits department replacement only after confirming auto-resolution, then reloads", async () => {
  let latest = ticket;
  const write = vi.fn();
  installFetch((path, options) => {
    if (path === ticketURL) return Response.json(latest);
    if (path === workspace + "/tickets/" + ticket.id + "/departments") {
      write(JSON.parse(String(options.body)));
      latest = { ...ticket, status: "RESOLVED", resolvedAt: stamp, departments: [assignments[0]] };
      return Response.json({ status: "RESOLVED", resolvedAt: stamp });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "แก้ไขหน่วยงาน" }));
  fireEvent.click(screen.getByRole("button", { name: `นำ ${secondDepartment.name} ออก` }));
  expect(screen.getByText(/หากบันทึก ระบบจะปิดเรื่อง/)).toBeTruthy();
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "ยืนยันการเปลี่ยนหน่วยงาน" }));
  await screen.findByText(/แก้ไขเสร็จเมื่อ/);
  expect(write).toHaveBeenCalledWith({ departmentIds: [department.id] });
  expect(screen.queryByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" })).toBeNull();
});

it.each(["CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION", "RESOLVED"] as const)(
  "renders linked Confirmed Reports read-only on %s tickets",
  async (status) => {
    const linked = {
      ...report,
      location: {
        ...report.location,
        locationName: "East walkway",
        detailNote: "Next to the ramp",
      },
    };
    const detail: ReviewerTicketDetail = { ...ticket, status, reports: [linked] };
    const threadRequest = vi.fn();
    installFetch((path) => {
      if (path === ticketURL) return Response.json(detail);
      if (path.startsWith("/api/v1/tickets/" + ticket.id + "/thread")) threadRequest(path);
      return fail(404, "NOT_FOUND");
    });

    open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
    const card = within((await screen.findByText(linked.reportNumber)).closest("article")!);
    const heading = card.getByRole("heading", { level: 3, name: linked.title });
    const location = card.getByText("East walkway · Next to the ramp").closest("p");
    expect(heading).toBeTruthy();
    expect(card.getByText(linked.description)).toBeTruthy();
    expect(location).toBeTruthy();
    expect(location?.parentElement).toBe(heading.parentElement);
    expect(heading.nextElementSibling).toBe(location);
    expect(screen.queryByRole("button", { name: "แก้ไข " + linked.reportNumber })).toBeNull();
    expect(screen.queryByRole("button", { name: "บันทึกรายงานที่แก้ไข" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    if (status === "RESOLVED") {
      expect(screen.getByText("การจัดการหน่วยงานที่รับผิดชอบถูกล็อกแล้ว")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "แก้ไขหน่วยงาน" })).toBeNull();
      expect(screen.queryByRole("button", { name: "ขอข้อมูลเพิ่มเติม" })).toBeNull();
      return;
    }

    expect(await screen.findByRole("button", { name: "แก้ไขหน่วยงาน" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "ขอข้อมูลเพิ่มเติม" })).toBeNull();
    expect(screen.queryByRole("region", { name: "ช่องทางขอข้อมูลเพิ่มเติม" })).toBeNull();
    expect(threadRequest).not.toHaveBeenCalled();
  },
);

const hintedReport = {
  ...report,
  requestedTargetTicketId: ticket.id,
  requestedTargetTicketNumber: ticket.ticketNumber,
};
const alternative = {
  ...ticket,
  id: "alternative",
  ticketNumber: "TKT-2026-00002",
  title: "Another ticket",
};

it("pins an eligible hint once ahead of other targets without auto-selecting it", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(hintedReport);
    if (path === ticketURL) return Response.json(ticket);
    if (path.startsWith(workspace + "/tickets?")) return respondPage([alternative, ticket]);
    if (path === reportURL + "/confirm-existing") {
      write(JSON.parse(String(options.body)));
      return Response.json({ ticketNumber: ticket.ticketNumber });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  const badge = await screen.findByText("เรื่องที่ผู้แจ้งระบุ · คำแนะนำเบื้องต้น");
  const card = badge.closest("li");
  expect(card).toBe(card?.parentElement?.firstElementChild);
  await screen.findByRole("button", { name: /เลือกเรื่องนี้.*00002/ });
  const hintButton = screen.getByRole("button", { name: /เลือกเรื่องนี้.*00001/ });
  expect(hintButton.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(hintButton);
  expect(screen.getAllByRole("button", { name: /เลือกแล้ว.*00001/ })).toHaveLength(1);
  expect(screen.getByText(/บันทึกในประวัติการตรวจสอบรายงาน/)).toBeTruthy();
  await fillVerifiedFields();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ targetTicketId: ticket.id })),
  );
});

it.each([
  ["resolved", { status: "RESOLVED" } as const, /เรื่องที่ผู้แจ้งระบุแก้ไขเสร็จแล้ว/],
  [
    "self-reported",
    { isSelfReported: true },
    /จึงไม่สามารถผูกเข้าเรื่องเดิมได้ตามหลัก Separation of Duties/,
  ],
])("explains a %s hint and prevents its selection", async (_, patch, explanation) => {
  installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(hintedReport);
    if (path === ticketURL) return Response.json({ ...ticket, ...patch });
    if (path.startsWith(workspace + "/tickets?")) return respondPage([ticket, alternative]);
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  expect(await screen.findByText(explanation)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /เลือก.*00001/ })).toBeNull();
  expect(await screen.findByRole("button", { name: /เลือก.*00002/ })).toBeTruthy();
});

it("treats an advisory target denial as informational and submits a different target", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(hintedReport);
    if (path === ticketURL) return fail(403, "SEPARATION_OF_DUTIES_VIOLATION");
    if (path.startsWith(workspace + "/tickets?")) return respondPage([alternative]);
    if (path === reportURL + "/confirm-existing") {
      write(JSON.parse(String(options.body)));
      return Response.json({ ticketNumber: alternative.ticketNumber });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByText(/จึงไม่สามารถผูกเข้าเรื่องเดิมได้ตามหลัก Separation of Duties/);
  expect(screen.queryByText(/โหลดเรื่องที่ผู้แจ้งระบุไม่สำเร็จ/)).toBeNull();
  expect(screen.queryByRole("button", { name: "ลองอีกครั้ง" })).toBeNull();
  expect(screen.queryByRole("button", { name: /เลือก.*00001/ })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: /เลือกเรื่องนี้.*00002/ }));
  await fillVerifiedFields();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ targetTicketId: alternative.id })),
  );
});

it("shows a retryable Reporter hint load error", async () => {
  installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(hintedReport);
    if (path === ticketURL) return fail(404, "NOT_FOUND");
    return respondPage([alternative]);
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  expect(await screen.findByText(/โหลดเรื่องที่ผู้แจ้งระบุไม่สำเร็จ/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "ลองอีกครั้ง" })).toBeTruthy();
});

it.each([
  [409, "TICKET_IS_FINAL", /เรื่องนี้แก้ไขเสร็จแล้ว/],
  [403, "SEPARATION_OF_DUTIES_VIOLATION", /คุณไม่สามารถตรวจสอบรายงานหรือเรื่องที่คุณเป็นผู้แจ้งได้/],
])("refreshes the target picker after %s %s", async (status, code, message) => {
  const write = vi.fn();
  const fetch = installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(hintedReport);
    if (path === ticketURL) return Response.json(ticket);
    if (path.startsWith(workspace + "/tickets?")) return respondPage([ticket, alternative]);
    if (path === reportURL + "/confirm-existing") {
      write(JSON.parse(String(options.body)));
      return write.mock.calls.length === 1
        ? fail(status, code)
        : Response.json({ ticketNumber: alternative.ticketNumber });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: /เลือกเรื่องนี้.*00001/ }));
  await fillVerifiedFields();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  expect(await screen.findByText(message)).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: /เลือกเรื่องนี้.*00002/ }));
  expect(screen.queryByRole("button", { name: /เลือก.*00001/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  await waitFor(() =>
    expect(write).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ targetTicketId: alternative.id }),
    ),
  );
  expect(
    fetch.mock.calls.filter(([path]) => path.startsWith(workspace + "/tickets?")),
  ).toHaveLength(2);
});

it("locks decision controls and offers a queue link after a concurrent status change", async () => {
  installFetch((path) =>
    path.startsWith(workspace + "/queue") ? respondQueue() : fail(409, "TRANSITION_FORBIDDEN"),
  );
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByRole("tab", { name: "ปฏิเสธ" });
  activate("ปฏิเสธ");
  fireEvent.change(screen.getByLabelText("เหตุผลที่ปฏิเสธ"), { target: { value: "อยู่นอกขอบเขต" } });
  const submit = screen.getByRole("button", { name: "ปฏิเสธรายงาน" }) as HTMLButtonElement;
  fireEvent.click(submit);
  expect(await screen.findByText(/สถานะรายงานเปลี่ยนแล้ว/)).toBeTruthy();
  expect(submit.disabled).toBe(true);
  expect(
    screen
      .getAllByRole("link", { name: "กลับคิวตรวจสอบ" })
      .some((link) => link.getAttribute("href") === "/reviewer"),
  ).toBe(true);
});

it("keeps invalid record numbers in a not-found state without API requests", async () => {
  const fetch = installFetch(() => fail(400, "INVALID_REQUEST"));
  open(<ReviewerReportScreen reportNumber="broken" />);
  expect(await screen.findByText("ไม่พบรายงานรอตรวจสอบ")).toBeTruthy();
  cleanup();
  open(<ReviewerTicketScreen ticketNumber="broken" />);
  expect(await screen.findByText("ไม่พบเรื่องที่ระบุ")).toBeTruthy();
  expect(fetch.mock.calls.every(([path]) => path === "/api/v1/me")).toBe(true);
});

it("renders historical category, mapped location text and enriched activities for a resolved ticket", async () => {
  installFetch(() =>
    Response.json({
      ...ticket,
      status: "RESOLVED",
      resolvedAt: stamp,
      location: { ...ticket.location, detailNote: "ทางเข้าด้านซ้าย" },
      publicActivities: [
        {
          id: "activity",
          type: "DEPARTMENT_ADDED",
          actorRole: "REVIEWER",
          departmentId: "old-department",
          departmentName: "หน่วยงานเดิม",
          oldStatus: "CONFIRMED",
          newStatus: "IN_PROGRESS",
          summary: "เพิ่มหน่วยงานเดิมกลับเข้ามา",
          createdAt: stamp,
          evidenceImages: [],
        },
        {
          id: "completion-undo",
          type: "DEPARTMENT_COMPLETION_REVERTED",
          actorRole: "DEPARTMENT_STAFF",
          departmentId: "old-department",
          departmentName: "หน่วยงานเดิม",
          oldStatus: null,
          newStatus: null,
          summary: "ตรวจสอบจุดเดิมอีกครั้ง",
          createdAt: stamp,
          evidenceImages: [],
        },
        {
          id: "system",
          type: "STATUS_CHANGED",
          actorRole: "SYSTEM",
          departmentId: null,
          departmentName: null,
          oldStatus: null,
          newStatus: null,
          summary: "บันทึกสถานะ",
          createdAt: stamp,
          evidenceImages: [
            {
              id: "evidence",
              fileName: "repair.png",
              mimeType: "image/png",
              sizeBytes: 12,
              sortOrder: 0,
              previewUrl: "/api/v1/media/activity-images/evidence",
            },
          ],
        },
      ],
    }),
  );
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  expect(await screen.findByText("ประเภทเดิม")).toBeTruthy();
  expect(screen.getByText("North gate · ทางเข้าด้านซ้าย")).toBeTruthy();
  const historyRegion = screen.getByRole("region", { name: "ประวัติการดำเนินงาน" });
  const history = within(historyRegion);
  expect(history.getByText("3 รายการ")).toBeTruthy();
  const [assignment, undo, system] = history.getAllByRole("listitem");
  expect(within(assignment).getByText("เพิ่มหน่วยงาน").dataset.tone).toBe("violet");
  expect(within(assignment).getByText("ผู้ตรวจสอบ")).toBeTruthy();
  expect(within(assignment).getByText("หน่วยงานเดิม")).toBeTruthy();
  const transition = within(assignment).getByRole("group", { name: "การเปลี่ยนสถานะ" });
  expect(transition.textContent).toBe("ยืนยันแล้ว→กำลังดำเนินการ");
  expect(transition.querySelector('[data-tone="info"]')?.textContent).toBe("ยืนยันแล้ว");
  expect(transition.querySelector('[data-tone="warning"]')?.textContent).toBe("กำลังดำเนินการ");
  expect(within(undo).getByText("ตรวจสอบจุดเดิมอีกครั้ง")).toBeTruthy();
  const undoLabel = within(undo).getByText("ยกเลิกการยืนยันเสร็จสิ้น");
  expect(undoLabel.getAttribute("data-tone")).toBe("warning");
  expect(historyRegion.querySelectorAll('[data-slot="badge"]')).toHaveLength(0);
  expect(within(undo).getByText("เจ้าหน้าที่หน่วยงาน")).toBeTruthy();
  expect(within(undo).getByText("หน่วยงานเดิม")).toBeTruthy();
  expect(undo.querySelector("svg.lucide-rotate-ccw")).toBeTruthy();
  expect(within(system).getByText("เปลี่ยนสถานะ")).toBeTruthy();
  expect(within(system).getByText("ระบบ")).toBeTruthy();
  expect(system.querySelector("time")?.dateTime).toBe(stamp);
  expect(within(system).getByText("หลักฐานประกอบ (1 ภาพ)")).toBeTruthy();
  expect(within(system).getByAltText("ภาพประกอบ").getAttribute("src")).toBe(
    "/api/v1/media/activity-images/evidence",
  );
});

it("shows an explicit final lock and skips master data for resolved tickets", async () => {
  const fetch = installFetch(() =>
    Response.json({ ...ticket, status: "RESOLVED", resolvedAt: stamp }),
  );
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  expect(await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว")).toBeTruthy();
  expect(screen.getByText("ยังไม่มีประวัติการดำเนินงาน")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" })).toBeNull();
  expect(screen.queryByRole("button", { name: "แก้ไขข้อมูล" })).toBeNull();
  expect(fetch.mock.calls.some(([path]) => path.includes("master-data"))).toBe(false);
});

it("edits the prefilled Ticket metadata once, reloads, and renders the update activity", async () => {
  const success = vi.spyOn(toast, "success");
  const payload = {
    title: "เปลี่ยนไฟหน้าประตู",
    summary: "ไฟหน้าประตูหลักดับ",
    categoryId: "electrical",
    severityFactors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 } as const,
  };
  const activity = {
    id: "ticket-update",
    type: "TICKET_UPDATED",
    actorRole: "REVIEWER",
    departmentId: null,
    departmentName: null,
    oldStatus: null,
    newStatus: null,
    summary: "อัปเดตข้อมูลเรื่อง (หัวข้อเรื่อง)",
    createdAt: stamp,
    evidenceImages: [],
  };
  let saved = false;
  const pending = Promise.withResolvers<Response>();
  const fetch = installFetch((path) => {
    if (path === ticketURL)
      return Response.json(
        saved
          ? {
              ...ticket,
              ...payload,
              severity: "CRITICAL",
              severityAssessment: computeSeverity(payload.severityFactors),
              publicActivities: [activity],
            }
          : ticket,
      );
    if (path === ticketMetadataURL) return pending.promise;
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  const trigger = await screen.findByRole("button", { name: "แก้ไขข้อมูล" });
  const merge = screen.getByRole("link", { name: "รวมกับเคสอื่น" });
  expect(trigger.parentElement).toBe(merge.parentElement);
  expect(trigger.parentElement?.classList.contains("grid-cols-1")).toBe(true);
  expect(trigger.parentElement?.classList.contains("min-[360px]:grid-cols-2")).toBe(true);
  fireEvent.click(trigger);
  const dialog = within(await screen.findByRole("dialog", { name: "แก้ไขข้อมูลเรื่อง" }));
  const title = dialog.getByLabelText<HTMLInputElement>("หัวข้อเรื่อง");
  const summary = dialog.getByLabelText<HTMLTextAreaElement>("สรุปรายละเอียดปัญหา");
  const category = dialog.getByLabelText<HTMLSelectElement>("หมวดหมู่ปัญหา");
  expect(title.value).toBe(ticket.title);
  expect(summary.value).toBe(ticket.summary);
  expect(category.value).toBe(ticket.categoryId);
  expect(dialog.queryByRole("option", { name: "หมวดหมู่เดิม" })).toBeNull();
  const selectedSafety = dialog.getByRole<HTMLInputElement>("radio", {
    name: "เสี่ยงบาดเจ็บ / เสียหาย",
  });
  expect(selectedSafety.checked).toBe(true);
  expect(dialog.getAllByRole("group").filter((group) => group.tagName === "FIELDSET")).toHaveLength(
    4,
  );
  const save = dialog.getByRole<HTMLButtonElement>("button", { name: "บันทึกการแก้ไข" });
  expect(save.disabled).toBe(true);
  fireEvent.change(title, { target: { value: " " + ticket.title + " " } });
  expect(save.disabled).toBe(true);
  fireEvent.change(title, { target: { value: "💡".repeat(201) } });
  expect(dialog.getByText("(201/200)")).toBeTruthy();
  expect(save.disabled).toBe(true);
  fireEvent.change(title, { target: { value: " " + payload.title + " " } });
  fireEvent.change(summary, { target: { value: payload.summary } });
  fireEvent.change(category, { target: { value: payload.categoryId } });
  fireEvent.click(dialog.getByRole("radio", { name: "อันตรายร้ายแรงทันที" }));
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "กำลังบันทึก…" }).disabled).toBe(true);
  fireEvent.submit(save.closest("form")!);
  const mutations = fetch.mock.calls.filter(([path]) => path === ticketMetadataURL);
  expect(mutations).toHaveLength(1);
  expect(mutations[0]?.[1]).toMatchObject({
    method: "PATCH",
    body: JSON.stringify({
      title: payload.title,
      summary: payload.summary,
      categoryId: payload.categoryId,
      severityFactors: payload.severityFactors,
    }),
  });
  saved = true;
  pending.resolve(Response.json({ ...payload, ticketId: ticket.id }));
  expect(await screen.findByRole("heading", { name: payload.title })).toBeTruthy();
  expect(screen.getByText(activity.summary)).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch.mock.calls.filter(([path]) => path === ticketURL)).toHaveLength(2);
  expect(success).toHaveBeenCalledWith("อัปเดตรายละเอียดเรื่องแล้ว");
});

it.each([
  [422, "VALIDATION_ERROR", "กรุณาตรวจสอบข้อมูลที่กรอก"],
  [422, "CATEGORY_UNAVAILABLE", "ประเภทปัญหาที่เลือกไม่พร้อมใช้งาน กรุณาเลือกประเภทอื่น"],
  [403, "SEPARATION_OF_DUTIES_VIOLATION", "คุณไม่สามารถตรวจสอบรายงานหรือเรื่องที่คุณเป็นผู้แจ้งได้"],
] as const)("keeps the draft visible after %s %s", async (status, code, message) => {
  const fetch = installFetch((path) =>
    path === ticketURL ? Response.json(ticket) : fail(status, code),
  );
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "แก้ไขข้อมูล" }));
  const dialog = within(await screen.findByRole("dialog"));
  const title = dialog.getByLabelText<HTMLInputElement>("หัวข้อเรื่อง");
  fireEvent.change(title, { target: { value: "หัวข้อใหม่" } });
  fireEvent.click(dialog.getByRole("button", { name: "บันทึกการแก้ไข" }));
  expect((await dialog.findByRole("alert")).textContent).toContain(message);
  expect(title.value).toBe("หัวข้อใหม่");
  expect(fetch.mock.calls.filter(([path]) => path === ticketURL)).toHaveLength(1);
});

it("reloads the resolved Ticket and keeps the metadata conflict visible", async () => {
  let resolved = false;
  const fetch = installFetch((path) => {
    if (path === ticketURL)
      return Response.json(
        resolved ? { ...ticket, status: "RESOLVED", resolvedAt: stamp } : ticket,
      );
    if (path !== ticketMetadataURL) return fail(404, "NOT_FOUND");
    resolved = true;
    return fail(409, "TICKET_IS_FINAL");
  });
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "แก้ไขข้อมูล" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("หัวข้อเรื่อง"), { target: { value: "หัวข้อใหม่" } });
  fireEvent.click(dialog.getByRole("button", { name: "บันทึกการแก้ไข" }));
  await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว");
  expect(screen.getByRole("alert").textContent).toContain("เรื่องนี้แก้ไขเสร็จแล้ว");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "แก้ไขข้อมูล" })).toBeNull();
  expect(fetch.mock.calls.filter(([path]) => path === ticketURL)).toHaveLength(2);
});

it("reloads after a final Ticket conflict from department replacement", async () => {
  let status = ticket.status;
  const errorToast = vi.spyOn(toast, "error");
  const fetch = installFetch((path) => {
    if (path === ticketURL) return Response.json({ ...ticket, status });
    status = "RESOLVED";
    return fail(409, "TICKET_IS_FINAL");
  });
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "แก้ไขหน่วยงาน" }));
  const save = (await screen.findByRole("button", {
    name: "บันทึกหน่วยงานที่รับผิดชอบ",
  })) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: `นำ ${secondDepartment.name} ออก` }));
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "ยืนยันการเปลี่ยนหน่วยงาน",
    }),
  );
  await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว");
  expect(errorToast).toHaveBeenCalledExactlyOnceWith("เรื่องนี้แก้ไขเสร็จแล้ว กรุณาตรวจสอบสถานะล่าสุด");
  expect(screen.queryByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" })).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(fetch.mock.calls.filter(([path]) => path === ticketURL)).toHaveLength(2);
});

it.each(["cancel", "disable"] as const)(
  "clears the auto-resolution warning on edit %s",
  async (exit) => {
    const save = vi.fn(async () => ({}));
    const manager = (disabled: boolean) => (
      <DepartmentManager
        assignments={assignments}
        departments={master.departments}
        disabled={disabled}
        save={save}
      />
    );
    const { rerender } = render(manager(false));
    const edit = () => fireEvent.click(screen.getByRole("button", { name: "แก้ไขหน่วยงาน" }));
    edit();
    fireEvent.click(screen.getByRole("button", { name: `นำ ${secondDepartment.name} ออก` }));
    fireEvent.click(screen.getByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" }));
    const warning = await screen.findByRole("alertdialog");
    if (exit === "cancel") {
      fireEvent.click(within(warning).getByRole("button", { name: "กลับ" }));
      fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
    } else {
      rerender(manager(true));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      rerender(manager(false));
    }

    edit();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("หน่วยงานที่เลือก (2)")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  },
);

it("closes the department picker while saving and allows reopening after a recoverable failure", async () => {
  let finishSave: (result: { error: string }) => void = () => {};
  const save = vi.fn(
    () =>
      new Promise<{ error: string }>((resolve) => {
        finishSave = resolve;
      }),
  );
  render(
    <DepartmentManager
      assignments={assignments}
      departments={master.departments}
      disabled={false}
      save={save}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "แก้ไขหน่วยงาน" }));
  fireEvent.click(screen.getByRole("button", { name: `นำ ${department.name} ออก` }));
  const picker = screen.getByRole<HTMLButtonElement>("button", {
    name: /เพิ่มหรือเลือกหน่วยงานที่รับผิดชอบ/,
  });
  fireEvent.click(picker);
  const input = await screen.findByRole("searchbox", { name: "ค้นหาชื่อหน่วยงาน" });
  fireEvent.change(input, { target: { value: department.name } });
  fireEvent.click(screen.getByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" }));
  expect(picker.disabled).toBe(true);
  expect(screen.queryByRole("dialog", { name: "เลือกหน่วยงาน" })).toBeNull();

  finishSave({ error: "บันทึกไม่สำเร็จ" });
  await screen.findByText("บันทึกไม่สำเร็จ");
  expect(picker.disabled).toBe(false);
  expect(screen.queryByRole("dialog", { name: "เลือกหน่วยงาน" })).toBeNull();
  fireEvent.click(picker);
  expect(
    (await screen.findByRole<HTMLInputElement>("searchbox", { name: "ค้นหาชื่อหน่วยงาน" })).value,
  ).toBe("");
});

it("copies selected ticket classification defaults with one click when attaching to an existing ticket", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue();
    if (path.startsWith(workspace + "/tickets")) return respondPage([ticket]);
    if (path === reportURL + "/confirm-existing") {
      write(JSON.parse(String(options.body)));
      return Response.json({ ticketNumber: ticket.ticketNumber });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByRole("tab", { name: "เพิ่มในเรื่องเดิม" });
  activate("เพิ่มในเรื่องเดิม");
  fireEvent.click(await screen.findByRole("button", { name: /เลือกเรื่องนี้/ }));
  fireEvent.click(screen.getByRole("button", { name: "ใช้ค่าตามเรื่องที่เลือก" }));
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        targetTicketId: ticket.id,
        categoryId: ticket.categoryId,
        severityFactors: ticket.severityAssessment.factors,
        departmentIds: [department.id, secondDepartment.id],
      }),
    ),
  );
});

it("applies a quick rejection preset chip and hides ticket classification fields in reject mode", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue();
    if (path === reportURL + "/reject") {
      write(JSON.parse(String(options.body)));
      return Response.json({ reportId: report.id, status: "REJECTED", version: 1 });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByRole("tab", { name: "ปฏิเสธ" });
  activate("ปฏิเสธ");
  expect(screen.queryByLabelText("ประเภทปัญหา")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "อยู่นอกขอบเขตระบบ" }));
  expect((screen.getByLabelText("เหตุผลที่ปฏิเสธ") as HTMLTextAreaElement).value).toBe(
    "อยู่นอกขอบเขตระบบ",
  );
  fireEvent.click(screen.getByRole("button", { name: "ปฏิเสธรายงาน" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/reviewer"));
  expect(write).toHaveBeenCalledWith({ expectedVersion: 1, reason: "อยู่นอกขอบเขตระบบ" });
});

it("renders the separated AI recommendation strip with one-click fill actions and fallback states", () => {
  const onApplyNewTicket = vi.fn();
  const onSelectMatchedTicket = vi.fn();
  const run: AIAnalysisRun = {
    id: "ai-run-1",
    reportId: report.id,
    reportVersion: 1,
    status: "COMPLETED",
    isOutdated: false,
    suggestedCategoryId: "category",
    categoryConfidence: 91,
    alternativeCategoryId: null,
    suggestedSeverity: "HIGH",
    severityRationale: "ทางเดินชำรุดเสี่ยงสะดุดล้ม",
    recommendedDepartmentIds: [department.id],
    matchDecision: "MATCHED",
    candidateTicketId: ticket.id,
    candidateSimilarity: 88,
    ticketCandidateDraft: null,
    errorMessage: null,
    createdAt: stamp,
  };
  render(
    <AIRecommendationStrip
      run={run}
      candidateTicketNumber={ticket.ticketNumber}
      categories={master.categories}
      departments={master.departments}
      disabled={false}
      onApplyNewTicket={onApplyNewTicket}
      onSelectMatchedTicket={onSelectMatchedTicket}
    />,
  );
  expect(screen.getByText("TKT-2026-00001")).toBeTruthy();
  expect(screen.queryByText(/ทางเดินชำรุดเสี่ยงสะดุดล้ม/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /ดูเหตุผล AI/ }));
  expect(screen.getByText(/ทางเดินชำรุดเสี่ยงสะดุดล้ม/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /เลือกผูกกับ TKT-2026-00001/ }));
  fireEvent.click(screen.getByRole("button", { name: /นำค่าไปกรอกเปิดเรื่องใหม่/ }));
  expect(onSelectMatchedTicket).toHaveBeenCalledTimes(1);
  expect(onApplyNewTicket).toHaveBeenCalledTimes(1);

  cleanup();
  render(
    <AIRecommendationStrip
      run={{ ...run, status: "FAILED", errorMessage: "timeout" }}
      categories={master.categories}
      departments={master.departments}
      disabled={false}
    />,
  );
  expect(screen.getByText(/AI วิเคราะห์ไม่สำเร็จ/)).toBeTruthy();
});

it("auto-fills live reviewer report fields from latestAiRun and renders detailed AI rationale", async () => {
  const write = vi.fn();
  const reportWithAI: ReviewerQueueItem = {
    ...report,
    latestAiRun: {
      id: "ai-live-1",
      reportId: report.id,
      reportVersion: 1,
      status: "COMPLETED",
      isOutdated: false,
      suggestedCategoryId: "category",
      categoryConfidence: 93,
      categoryReason: "พื้นทางเดินแตกร้าวชัดเจน",
      alternativeCategoryId: null,
      suggestedSeverity: "HIGH",
      severityRationale: "เสี่ยงสะดุดล้มในจุดที่มีคนเดินหนาแน่น",
      severityDetails: {
        riskScore: 2.3,
        factors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 },
        safetyOverrideTriggered: true,
        confidence: 0.9,
      },
      recommendedDepartmentIds: [department.id],
      recommendedDepartments: [
        { departmentId: department.id, confidence: 0.91, reason: "รับผิดชอบซ่อมพื้นทางเดิน" },
      ],
      keywords: ["ทางเดิน", "พื้นแตก"],
      matchDecision: "NO_MATCH",
      candidateTicketId: null,
      candidateSimilarity: null,
      similarCandidates: [],
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(reportWithAI);
    if (path === reportURL + "/confirm-new") {
      write(JSON.parse(String(options.body)));
      return Response.json(
        { reportId: report.id, ticketId: ticket.id, ticketNumber: ticket.ticketNumber },
        { status: 201 },
      );
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  expect(await screen.findByText("เติมค่าจาก AI แล้ว")).toBeTruthy();
  expect((screen.getByLabelText("ประเภทปัญหา") as HTMLSelectElement).value).toBe("category");
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /^อันตรายร้ายแรงทันที/ }).checked).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: /ดูเหตุผล AI/ }));
  expect(screen.getByText(/พื้นทางเดินแตกร้าวชัดเจน/)).toBeTruthy();
  expect(screen.getByText(/รับผิดชอบซ่อมพื้นทางเดิน/)).toBeTruthy();
  expect(
    screen.getAllByText("ยกระดับเป็นวิกฤตอัตโนมัติจากความเสี่ยงด้านความปลอดภัยสูงสุด").length,
  ).toBeGreaterThan(0);
  expect(screen.getByText("ทางเดิน")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        categoryId: "category",
        severityFactors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 },
        departmentIds: [department.id],
      }),
    ),
  );
});

it("preserves reviewer-edited reportTitle when resetting AI recommendations", async () => {
  const reportWithAI: ReviewerQueueItem = {
    ...report,
    latestAiRun: {
      id: "ai-live-reset",
      reportId: report.id,
      reportVersion: 1,
      status: "COMPLETED",
      isOutdated: false,
      suggestedCategoryId: "category",
      categoryConfidence: 90,
      categoryReason: null,
      alternativeCategoryId: null,
      suggestedSeverity: "HIGH",
      severityRationale: null,
      severityDetails: {
        ...computeSeverity({ safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 }),
        confidence: 0.9,
      },
      recommendedDepartmentIds: [department.id],
      recommendedDepartments: [],
      keywords: [],
      matchDecision: "NO_MATCH",
      candidateTicketId: null,
      candidateSimilarity: null,
      similarCandidates: [],
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
  installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(reportWithAI);
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByText("เติมค่าจาก AI แล้ว");
  fireEvent.change(screen.getByLabelText("ชื่อรายงานที่ยืนยัน"), {
    target: { value: "ชื่อรายงานที่ผู้ตรวจสอบปรับแก้เอง" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "ไม่มี" }));
  fireEvent.click(await screen.findByRole("button", { name: /คืนค่าตามที่ AI แนะนำ/ }));
  expect(
    screen.getByRole<HTMLInputElement>("radio", { name: /^เสี่ยงบาดเจ็บ \/ เสียหาย/ }).checked,
  ).toBe(true);
  expect((screen.getByLabelText("ชื่อรายงานที่ยืนยัน") as HTMLInputElement).value).toBe(
    "ชื่อรายงานที่ผู้ตรวจสอบปรับแก้เอง",
  );
});

it("preserves in-progress reviewer edits when refreshing a pending AI run", async () => {
  let queueCalls = 0;
  const pendingRun = {
    id: "ai-pending-1",
    reportId: report.id,
    reportVersion: 1,
    status: "PENDING" as const,
    isOutdated: false,
    suggestedCategoryId: null,
    categoryConfidence: null,
    categoryReason: null,
    alternativeCategoryId: null,
    suggestedSeverity: null,
    severityRationale: null,
    severityDetails: null,
    recommendedDepartmentIds: [],
    recommendedDepartments: [],
    keywords: [],
    matchDecision: null,
    candidateTicketId: null,
    candidateSimilarity: null,
    similarCandidates: [],
    modelVersion: null,
    errorMessage: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const completedRun = {
    ...pendingRun,
    status: "COMPLETED" as const,
    suggestedCategoryId: "category",
    suggestedSeverity: "HIGH" as const,
    severityDetails: {
      ...computeSeverity({ safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 }),
      confidence: 0.9,
    },
    recommendedDepartmentIds: [department.id],
  };
  installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) {
      queueCalls++;
      return respondQueue({ ...report, latestAiRun: queueCalls === 1 ? pendingRun : completedRun });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByRole("button", { name: "รีเฟรชผล AI" });
  fireEvent.change(screen.getByLabelText("ชื่อเรื่องใหม่"), {
    target: { value: "หัวข้อที่ผู้ตรวจสอบพิมพ์ค้างไว้" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "อันตรายร้ายแรงทันที" }));
  fireEvent.click(screen.getByRole("button", { name: "รีเฟรชผล AI" }));
  await screen.findByRole("button", { name: /นำค่าไปกรอกเปิดเรื่องใหม่/ });
  expect((screen.getByLabelText("ชื่อเรื่องใหม่") as HTMLInputElement).value).toBe(
    "หัวข้อที่ผู้ตรวจสอบพิมพ์ค้างไว้",
  );
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /^อันตรายร้ายแรงทันที/ }).checked).toBe(
    true,
  );
});

it("does not show prefilled AI badge when a completed run has no usable active suggestions", async () => {
  const emptyAI: ReviewerQueueItem = {
    ...report,
    latestAiRun: {
      id: "ai-empty-1",
      reportId: report.id,
      reportVersion: 1,
      status: "COMPLETED",
      isOutdated: false,
      suggestedCategoryId: "inactive-category",
      categoryConfidence: 70,
      categoryReason: null,
      alternativeCategoryId: null,
      suggestedSeverity: null,
      severityRationale: null,
      severityDetails: null,
      recommendedDepartmentIds: ["inactive-dept"],
      recommendedDepartments: [],
      keywords: [],
      matchDecision: "NO_MATCH",
      candidateTicketId: null,
      candidateSimilarity: null,
      similarCandidates: [],
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
  installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(emptyAI);
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  await screen.findByLabelText("ชื่อเรื่องใหม่");
  expect(screen.queryByText("เติมค่าจาก AI แล้ว")).toBeNull();
  expect(screen.queryByRole("button", { name: /นำค่าไปกรอกเปิดเรื่องใหม่/ })).toBeNull();
});

it("defaults to existing tab on MATCHED, hydrates separated AI vs all-active sections, and supports AI strip quick-select", async () => {
  const secondCandidate: ReviewerTicketDetail = {
    ...ticket,
    id: "ticket-id-2",
    ticketNumber: "TKT-2026-00002",
    title: "Sidewalk curb damage",
  };
  const thirdActive: ReviewerTicketDetail = {
    ...ticket,
    id: "ticket-id-3",
    ticketNumber: "TKT-2026-00003",
    title: "Broken campus bench",
  };
  const matchedReport: ReviewerQueueItem = {
    ...report,
    latestAiRun: {
      id: "ai-match-run",
      reportId: report.id,
      reportVersion: 1,
      status: "COMPLETED",
      isOutdated: false,
      suggestedCategoryId: "category",
      categoryConfidence: 94,
      categoryReason: "ทางเดินชำรุดคล้ายเรื่องเดิม",
      alternativeCategoryId: null,
      suggestedSeverity: "HIGH",
      severityRationale: "เสี่ยงสะดุดล้ม",
      severityDetails: {
        ...computeSeverity({ safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 }),
        confidence: 0.9,
      },
      recommendedDepartmentIds: [department.id],
      recommendedDepartments: [],
      keywords: ["ทางเดิน"],
      matchDecision: "MATCHED",
      candidateTicketId: ticket.id,
      candidateSimilarity: 88,
      similarCandidates: [
        { ticketId: secondCandidate.id, similarity: 52 },
        { ticketId: ticket.id, similarity: 88 },
      ],
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
  const write = vi.fn();
  installFetch((path, options) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(matchedReport);
    if (path.startsWith(workspace + "/tickets?")) {
      const params = new URLSearchParams(path.split("?")[1] ?? "");
      if (params.get("ids")) {
        expect(params.get("ids")).toBe(`${ticket.id},${secondCandidate.id}`);
        return respondPage([secondCandidate, ticket]);
      }
      if (params.get("q") === "Gate") {
        return respondPage([ticket]);
      }
      return respondPage([ticket, secondCandidate, thirdActive]);
    }
    if (path === reportURL + "/confirm-existing") {
      write(JSON.parse(String(options.body)));
      return Response.json({
        reportId: report.id,
        ticketId: ticket.id,
        ticketNumber: ticket.ticketNumber,
      });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);

  const existingTab = await screen.findByRole("tab", { name: "เพิ่มในเรื่องเดิม" });
  expect(existingTab.getAttribute("aria-selected")).toBe("true");

  const aiHeading = await screen.findByRole("heading", { name: "เรื่องที่ AI แนะนำ" });
  const aiSection = aiHeading.closest("section")!;
  const allHeading = screen.getByRole("heading", { name: "เรื่องที่เปิดอยู่ทั้งหมด" });
  const allSection = allHeading.closest("section")!;

  await waitFor(() => {
    expect(within(aiSection).getByText("อันดับ 1 · ความคล้าย 88%")).toBeTruthy();
    expect(within(aiSection).getByText("อันดับ 2 · ความคล้าย 52%")).toBeTruthy();
  });
  expect(within(aiSection).getByText(ticket.title)).toBeTruthy();
  expect(within(aiSection).getByText(secondCandidate.title)).toBeTruthy();
  expect(within(aiSection).queryByText(thirdActive.title)).toBeNull();

  // Deduplicated from all-active list while search is empty
  expect(within(allSection).getByText(thirdActive.title)).toBeTruthy();
  expect(within(allSection).queryByText(ticket.title)).toBeNull();
  expect(within(allSection).queryByText(secondCandidate.title)).toBeNull();

  // Searching reveals matching active tickets in all-active section
  fireEvent.change(within(allSection).getByLabelText("ค้นหาเรื่องที่เปิดอยู่"), {
    target: { value: "Gate" },
  });
  expect(await within(allSection).findByText(ticket.title)).toBeTruthy();

  // Quick-select from AIRecommendationStrip selects TKT-2026-00001 and confirms existing
  fireEvent.click(screen.getByRole("button", { name: /เลือกผูกกับ TKT-2026-00001/ }));
  expect(screen.getByRole("button", { name: /ใช้ค่าตามเรื่องที่เลือก/ })).toBeTruthy();
  expect(
    within(aiSection)
      .getByRole("button", { name: /เลือกแล้ว\s*TKT-2026-00001/ })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเข้าเรื่องเดิม" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ targetTicketId: ticket.id, expectedVersion: 1 }),
    ),
  );
});

it.each([
  {
    name: "NO_MATCH",
    run: {
      id: "ai-nomatch-fallback",
      reportId: report.id,
      reportVersion: 1,
      status: "COMPLETED" as const,
      isOutdated: false,
      suggestedCategoryId: "category",
      categoryConfidence: 90,
      categoryReason: null,
      alternativeCategoryId: null,
      suggestedSeverity: "HIGH" as const,
      severityRationale: null,
      severityDetails: {
        ...computeSeverity({ safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 }),
        confidence: 0.9,
      },
      recommendedDepartmentIds: [department.id],
      recommendedDepartments: [],
      keywords: [],
      matchDecision: "NO_MATCH" as const,
      candidateTicketId: null,
      candidateSimilarity: null,
      similarCandidates: [],
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
    expectedEmptyText: /ไม่พบเรื่องที่เปิดอยู่ที่คล้ายกันตามเกณฑ์ของ AI/,
  },
  {
    name: "FAILED",
    run: {
      id: "ai-failed-fallback",
      reportId: report.id,
      reportVersion: 1,
      status: "FAILED" as const,
      isOutdated: false,
      suggestedCategoryId: null,
      categoryConfidence: null,
      categoryReason: null,
      alternativeCategoryId: null,
      suggestedSeverity: null,
      severityRationale: null,
      severityDetails: null,
      recommendedDepartmentIds: [],
      recommendedDepartments: [],
      keywords: [],
      matchDecision: null,
      candidateTicketId: null,
      candidateSimilarity: null,
      similarCandidates: [],
      modelVersion: null,
      errorMessage: "upstream timeout",
      createdAt: stamp,
      updatedAt: stamp,
    },
    expectedEmptyText: /AI วิเคราะห์ไม่สำเร็จ — กรุณาค้นหาและเลือกเรื่องที่เปิดอยู่ด้านล่างด้วยตนเอง/,
  },
])(
  "defaults to new tab and falls back cleanly on existing tab for $name AI runs",
  async ({ run, expectedEmptyText }) => {
    installFetch((path) => {
      if (path.startsWith(workspace + "/queue"))
        return respondQueue({ ...report, latestAiRun: run });
      if (path.startsWith(workspace + "/tickets")) return respondPage([ticket]);
      return fail(404, "NOT_FOUND");
    });

    open(<ReviewerReportScreen reportNumber={report.reportNumber} />);

    const newTab = await screen.findByRole("tab", { name: "เปิดเรื่องใหม่" });
    expect(newTab.getAttribute("aria-selected")).toBe("true");

    activate("เพิ่มในเรื่องเดิม");
    const aiHeading = await screen.findByRole("heading", { name: "เรื่องที่ AI แนะนำ" });
    const aiSection = aiHeading.closest("section")!;
    expect(await within(aiSection).findByText(expectedEmptyText)).toBeTruthy();

    const allHeading = screen.getByRole("heading", { name: "เรื่องที่เปิดอยู่ทั้งหมด" });
    const allSection = allHeading.closest("section")!;
    expect(await within(allSection).findByText(ticket.title)).toBeTruthy();
  },
);

it("paginates active target tickets 5 per page directly with the API and shows selected ticket in footer", async () => {
  const tickets = Array.from({ length: 12 }, (_, index) => {
    const num = index + 1;
    return {
      ...ticket,
      id: `ticket-${num}`,
      ticketNumber: `TKT-2026-${String(num).padStart(5, "0")}`,
      title: `Active Campus Ticket #${num}`,
    };
  });

  const fetch = installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue();
    if (path.startsWith(workspace + "/tickets")) {
      const url = new URL(path, "http://localhost");
      const apiPage = Number(url.searchParams.get("page") ?? "1");
      const rawPageSize = url.searchParams.get("pageSize");
      if (rawPageSize && !["25", "50", "100"].includes(rawPageSize)) {
        return Response.json(
          { code: "INVALID_REQUEST", message: "Invalid pageSize" },
          { status: 400 },
        );
      }
      const pageSize = Number(rawPageSize ?? "25");
      const start = (apiPage - 1) * pageSize;
      return Response.json({
        items: tickets.slice(start, start + pageSize),
        pagination: {
          page: apiPage,
          pageSize,
          totalItems: tickets.length,
          totalPages: Math.ceil(tickets.length / pageSize),
        },
      });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);

  await screen.findByRole("tab", { name: "เปิดเรื่องใหม่" });
  activate("เพิ่มในเรื่องเดิม");

  const allSection = (await screen.findByRole("heading", { name: "เรื่องที่เปิดอยู่ทั้งหมด" })).closest(
    "section",
  )!;
  expect(await within(allSection).findByText("หน้า 1 / 3 · แสดง 1–5 จาก 12 เรื่อง")).toBeTruthy();
  expect(within(allSection).getAllByRole("listitem")).toHaveLength(5);
  expect(within(allSection).getByText("Active Campus Ticket #1")).toBeTruthy();
  expect(within(allSection).getByText("Active Campus Ticket #5")).toBeTruthy();
  expect(within(allSection).queryByText("Active Campus Ticket #6")).toBeNull();

  // Select first ticket and verify footer summary reflects selection
  expect(screen.getByText("ยังไม่ได้เลือกเรื่อง")).toBeTruthy();
  fireEvent.click(within(allSection).getByRole("button", { name: /เลือกเรื่องนี้.*TKT-2026-00001/ }));
  expect(screen.getByText(/เลือก:/).textContent).toContain("TKT-2026-00001");

  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining(`${workspace}/tickets?page=1&pageSize=25`),
    expect.anything(),
  );

  // Advance to sub-page 2 (5 items per visual page) within fetched 25 items
  fireEvent.click(within(allSection).getByRole("button", { name: "หน้าถัดไป" }));
  expect(await within(allSection).findByText("หน้า 2 / 3 · แสดง 6–10 จาก 12 เรื่อง")).toBeTruthy();
  expect(within(allSection).getByText("Active Campus Ticket #6")).toBeTruthy();
  expect(within(allSection).getByText("Active Campus Ticket #10")).toBeTruthy();
  expect(within(allSection).queryByText("Active Campus Ticket #1")).toBeNull();
});

it.each([false, true])(
  "reloads after applying a ticket AI reevaluation with a stale conflict=%s",
  async (stale) => {
    const apply = vi.fn();
    const pendingTicket: ReviewerTicketDetail = {
      ...ticket,
      reevaluationRevision: 2,
      pendingReevaluation: {
        id: "reeval-1",
        ticketId: ticket.id,
        triggeredByReportId: report.id,
        ticketRevision: 2,
        status: "COMPLETED",
        isOutdated: false,
        suggestedTitle: "Urgent exposed wiring at North gate",
        suggestedSummary: "Synthesized summary across 2 reports",
        suggestedSeverity: "CRITICAL",
        severityDetails: computeSeverity({
          safetyRisk: 3,
          operationalImpact: 2,
          affectedScope: 2,
          urgency: 2,
        }),
        recommendedDepartmentIds: [department.id],
        rationale: "พบสายไฟเปลือยเพิ่มเติม",
        modelVersion: "gemini-2.5-flash",
        errorMessage: null,
        isReviewed: false,
        createdAt: stamp,
      },
    };
    let current: ReviewerTicketDetail = pendingTicket;
    installFetch((path, options) => {
      if (path === ticketURL) return Response.json(current);
      if (path === workspace + "/tickets/" + ticket.id + "/reevaluations/reeval-1/apply") {
        apply(JSON.parse(String(options.body)));
        if (stale) {
          current = { ...ticket, title: "Updated on server", pendingReevaluation: null };
          return fail(409, "STALE_REEVALUATION");
        }
        current = {
          ...ticket,
          title: "Urgent exposed wiring at North gate",
          summary: "Synthesized summary across 2 reports",
          severity: "CRITICAL",
          status: "RESOLVED",
          resolvedAt: stamp,
          pendingReevaluation: null,
        };
        return Response.json({ ticketId: ticket.id, status: "RESOLVED", resolvedAt: stamp });
      }
      return fail(404, "NOT_FOUND");
    });

    open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);

    expect(await screen.findByText("ข้อเสนอแนะอัปเดตเรื่องจาก AI")).toBeTruthy();
    expect(screen.getByText("Urgent exposed wiring at North gate")).toBeTruthy();
    expect(screen.getByText(/พบสายไฟเปลือยเพิ่มเติม/)).toBeTruthy();

    // Apply recommends only completed department -> opens auto-resolve confirmation dialog
    fireEvent.click(screen.getByRole("button", { name: "นำข้อเสนอแนะไปใช้" }));
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "ยืนยันบันทึกและปิดเรื่อง" }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith({ action: "apply" }));
    if (stale) {
      expect(await screen.findByRole("heading", { name: "Updated on server" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "นำข้อเสนอแนะไปใช้" })).toBeNull();
    } else {
      expect(await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว")).toBeTruthy();
    }
  },
);

it("handles failed ticket AI reevaluation retry and dismiss", async () => {
  const apply = vi.fn();
  const reevaluate = vi.fn();
  const failedTicket: ReviewerTicketDetail = {
    ...ticket,
    reevaluationRevision: 1,
    pendingReevaluation: {
      id: "reeval-failed",
      ticketId: ticket.id,
      triggeredByReportId: report.id,
      ticketRevision: 1,
      status: "FAILED",
      isOutdated: false,
      suggestedTitle: null,
      suggestedSummary: null,
      suggestedSeverity: null,
      severityDetails: null,
      recommendedDepartmentIds: [],
      rationale: null,
      modelVersion: null,
      errorMessage: "upstream 503",
      isReviewed: false,
      createdAt: stamp,
    },
  };
  let current: ReviewerTicketDetail = failedTicket;
  installFetch((path, options) => {
    if (path === ticketURL) return Response.json(current);
    if (path === workspace + "/tickets/" + ticket.id + "/reevaluate") {
      reevaluate();
      current = {
        ...failedTicket,
        reevaluationRevision: 2,
        pendingReevaluation: {
          ...failedTicket.pendingReevaluation!,
          id: "reeval-pending",
          ticketRevision: 2,
          status: "PENDING",
          errorMessage: null,
        },
      };
      return Response.json(current.pendingReevaluation, { status: 202 });
    }
    if (path === workspace + "/tickets/" + ticket.id + "/reevaluations/reeval-failed/apply") {
      apply(JSON.parse(String(options.body)));
      return Response.json({ ticketId: ticket.id, status: ticket.status, resolvedAt: null });
    }
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);

  expect(await screen.findByText("AI ประเมินข้อมูลเรื่องใหม่ไม่สำเร็จ")).toBeTruthy();
  expect(screen.getByText("upstream 503")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "ปิดแจ้งเตือน" }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith({ action: "dismiss" }));

  fireEvent.click(await screen.findByRole("button", { name: "วิเคราะห์ใหม่" }));
  await waitFor(() => expect(reevaluate).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("AI กำลังประเมินข้อมูลเรื่องใหม่")).toBeTruthy();
});

it("loads master-data department names for eligible active ticket re-evaluation", async () => {
  const activeTicket: ReviewerTicketDetail = {
    ...ticket,
    departments: assignments.slice(0, 1),
    reevaluationRevision: 1,
    pendingReevaluation: completedReevaluation,
  };
  const fetch = installFetch((path) => {
    if (path === ticketURL) return Response.json(activeTicket);
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);

  expect(await screen.findByText("ข้อเสนอแนะอัปเดตเรื่องจาก AI")).toBeTruthy();
  expect(screen.getByText(`${department.name} · ${secondDepartment.name}`)).toBeTruthy();
  expect(screen.queryByText(secondDepartment.id)).toBeNull();
  expect(fetch).toHaveBeenCalledWith("/api/v1/campus/master-data", expect.anything());
  expect(
    (screen.getByRole("button", { name: "นำข้อเสนอแนะไปใช้" }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

it("treats reordered department IDs as unchanged and added/removed IDs as changed in AI re-evaluation", async () => {
  const reorderedTicket: ReviewerTicketDetail = {
    ...ticket,
    departments: assignments,
    reevaluationRevision: 1,
    pendingReevaluation: {
      ...completedReevaluation,
      suggestedTitle: ticket.title,
      suggestedSummary: ticket.summary,
      suggestedSeverity: ticket.severity,
      recommendedDepartmentIds: [secondDepartment.id, department.id],
    },
  };
  let current: ReviewerTicketDetail = reorderedTicket;
  installFetch((path) => {
    if (path === ticketURL) return Response.json(current);
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  const panel = within(await screen.findByRole("region", { name: "ข้อเสนอแนะอัปเดตเรื่องจาก AI" }));
  const deptTerm = panel.getByText("หน่วยงาน").closest("dt")!;
  expect(within(deptTerm).queryByText("เปลี่ยน")).toBeNull();
  expect(panel.getAllByText("คงเดิม")).toHaveLength(4);

  cleanup();
  current = {
    ...ticket,
    departments: assignments.slice(0, 1),
    reevaluationRevision: 1,
    pendingReevaluation: completedReevaluation,
  };
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  const updatedPanel = within(
    await screen.findByRole("region", { name: "ข้อเสนอแนะอัปเดตเรื่องจาก AI" }),
  );
  const updatedDeptTerm = updatedPanel.getByText("หน่วยงาน").closest("dt")!;
  expect(within(updatedDeptTerm).getByText("เปลี่ยน")).toBeTruthy();
});

it("shows changed re-evaluation factors when the severity level stays the same", async () => {
  const severityDetails = computeSeverity({
    safetyRisk: 2,
    operationalImpact: 3,
    affectedScope: 1,
    urgency: 1,
  });
  const activeTicket: ReviewerTicketDetail = {
    ...ticket,
    reevaluationRevision: 1,
    pendingReevaluation: {
      ...completedReevaluation,
      suggestedSeverity: severityDetails.level,
      severityDetails,
    },
  };
  installFetch((path) =>
    path === ticketURL ? Response.json(activeTicket) : fail(404, "NOT_FOUND"),
  );

  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);

  const panel = within(await screen.findByRole("region", { name: "ข้อเสนอแนะอัปเดตเรื่องจาก AI" }));
  const severityTerm = panel.getByText("ความรุนแรง").closest("dt")!;
  expect(severityDetails.level).toBe(ticket.severity);
  expect(within(severityTerm).getByText("เปลี่ยน")).toBeTruthy();
  expect(panel.getByText("คะแนนความเสี่ยง 2.00/3.00")).toBeTruthy();
  expect(panel.getByText("คะแนนความเสี่ยง 1.90/3.00")).toBeTruthy();
});

it("toggles ticket selection, skips pinning during search, and clears selection on leave or reload", async () => {
  const matchedHintReport: ReviewerQueueItem = {
    ...hintedReport,
    latestAiRun: {
      id: "ai-match-highlight",
      reportId: report.id,
      reportVersion: 1,
      status: "COMPLETED",
      isOutdated: false,
      suggestedCategoryId: "category",
      categoryConfidence: 90,
      categoryReason: null,
      alternativeCategoryId: null,
      suggestedSeverity: "HIGH",
      severityRationale: null,
      severityDetails: {
        ...computeSeverity({ safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 }),
        confidence: 0.9,
      },
      recommendedDepartmentIds: [department.id],
      recommendedDepartments: [],
      keywords: [],
      matchDecision: "MATCHED",
      candidateTicketId: ticket.id,
      candidateSimilarity: 88,
      similarCandidates: [{ ticketId: ticket.id, similarity: 88 }],
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
  installFetch((path) => {
    if (path.startsWith(workspace + "/queue")) return respondQueue(matchedHintReport);
    if (path === ticketURL) return Response.json(ticket);
    if (path.startsWith(workspace + "/tickets?")) {
      const params = new URLSearchParams(path.split("?")[1] ?? "");
      if (params.get("ids")) return respondPage([ticket]);
      if (params.get("q") === "Another") return respondPage([alternative]);
      return respondPage([ticket, alternative]);
    }
    return fail(404, "NOT_FOUND");
  });

  const view = open(<ReviewerReportScreen reportNumber={report.reportNumber} />);

  const aiSection = (await screen.findByRole("heading", { name: "เรื่องที่ AI แนะนำ" })).closest(
    "section",
  )!;
  const allSection = screen.getByRole("heading", { name: "เรื่องที่เปิดอยู่ทั้งหมด" }).closest("section")!;

  // Initial load / refresh has no pre-selected highlight
  const aiButton = await within(aiSection).findByRole("button", {
    name: /เลือกเรื่องนี้\s*TKT-2026-00001/,
  });
  expect(aiButton.getAttribute("aria-pressed")).toBe("false");

  // Selecting a ticket highlights it; clicking again clears the selection
  fireEvent.click(aiButton);
  const selectedAiButton = within(aiSection).getByRole("button", {
    name: /เลือกแล้ว\s*TKT-2026-00001/,
  });
  expect(selectedAiButton.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(selectedAiButton);
  expect(
    within(aiSection)
      .getByRole("button", { name: /เลือกเรื่องนี้\s*TKT-2026-00001/ })
      .getAttribute("aria-pressed"),
  ).toBe("false");

  // Re-select and search in bottom section: selected/hinted ticket must NOT be pinned when searching
  fireEvent.click(within(aiSection).getByRole("button", { name: /เลือกเรื่องนี้\s*TKT-2026-00001/ }));
  fireEvent.change(within(allSection).getByLabelText("ค้นหาเรื่องที่เปิดอยู่"), {
    target: { value: "Another" },
  });
  expect(await within(allSection).findByText(alternative.title)).toBeTruthy();
  expect(within(allSection).queryByText(ticket.title)).toBeNull();

  // Leaving the page (pagehide / unmount) clears selection
  fireEvent(window, new Event("pagehide"));
  expect(
    within(aiSection)
      .getByRole("button", { name: /เลือกเรื่องนี้\s*TKT-2026-00001/ })
      .getAttribute("aria-pressed"),
  ).toBe("false");

  fireEvent.click(within(aiSection).getByRole("button", { name: /เลือกเรื่องนี้\s*TKT-2026-00001/ }));
  expect(
    within(aiSection)
      .getByRole("button", { name: /เลือกแล้ว\s*TKT-2026-00001/ })
      .getAttribute("aria-pressed"),
  ).toBe("true");

  view.unmount();
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  const reopenedAiSection = (
    await screen.findByRole("heading", { name: "เรื่องที่ AI แนะนำ" })
  ).closest("section")!;
  expect(
    (
      await within(reopenedAiSection).findByRole("button", { name: /เลือกเรื่องนี้\s*TKT-2026-00001/ })
    ).getAttribute("aria-pressed"),
  ).toBe("false");
});

it("applies edited re-evaluation factors from the live result bar", async () => {
  const write = vi.fn();
  installFetch((path, options) => {
    if (path === ticketURL)
      return Response.json({ ...ticket, pendingReevaluation: completedReevaluation });
    if (path === workspace + "/tickets/" + ticket.id + "/reevaluations/reeval-completed/apply") {
      write(JSON.parse(String(options.body)));
      return Response.json({ ticketId: ticket.id, status: ticket.status, resolvedAt: null });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "แก้ไขก่อนบันทึก" }));
  fireEvent.click(screen.getByRole("radio", { name: "อันตรายร้ายแรงทันที" }));
  expect(screen.getByText(/2.40\/3.00/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกข้อมูลที่ทบทวน" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "apply",
        severityFactors: { safetyRisk: 3, operationalImpact: 2, affectedScope: 2, urgency: 2 },
      }),
    ),
  );
});

it.each([[["bkn"]], [["bkn", "src"]]])(
  "scopes the queue campus picker to assigned campuses %j",
  async (ids) => {
    const fetch = installFetch(
      () => respondQueue(report),
      ["REVIEWER"],
      {
        ...master,
        campuses: [bangkhen, sriracha],
      },
      ids,
    );
    open(<ReviewerQueueScreen />);
    const bar = within(await screen.findByRole("region", { name: "ตัวกรองค้นหารายงาน" }));
    if (ids.length < 2) {
      expect(bar.queryByRole("combobox", { name: "วิทยาเขตที่ตรวจสอบ" })).toBeNull();
      return;
    }
    fireEvent.change(await bar.findByRole("combobox", { name: "วิทยาเขตที่ตรวจสอบ" }), {
      target: { value: sriracha.id },
    });
    await waitFor(() =>
      expect(fetch.mock.calls.some(([path]) => path.includes("campusId=src"))).toBe(true),
    );
    fireEvent.click(bar.getByRole("button", { name: "ล้างตัวกรอง" }));
    await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).not.toContain("campusId"));
  },
);
