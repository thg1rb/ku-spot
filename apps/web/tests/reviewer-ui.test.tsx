// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Option } from "@/components/shared/Controls";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import { AIRecommendationStrip } from "@/features/reviewer/components/AIRecommendationStrip";
import ReviewerQueueScreen from "@/features/reviewer/screens/ReviewerQueueScreen";
import ReviewerReportScreen from "@/features/reviewer/screens/ReviewerReportScreen";
import ReviewerTicketScreen from "@/features/reviewer/screens/ReviewerTicketScreen";
import type { ReviewerQueueItem, ReviewerTicketDetail } from "@/lib/api/reviewer";
import type { AIAnalysisRun, Role } from "@/types/domain";

const { push, prototype } = vi.hoisted(() => ({
  push: vi.fn(),
  prototype: {
    state: null as object | null,
    user: null as object | null,
    demoAvailable: false,
    dispatch: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/store/PrototypeStore", () => ({ usePrototype: () => prototype }));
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
  categories: [{ id: "category", name: "สถานที่", description: "", isActive: true }],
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
const workspace = "/api/v1/reviewer";
const reportURL = workspace + "/reports/" + report.id;
const ticketURL = workspace + "/tickets/" + ticket.ticketNumber;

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
    pendingCount: 1,
    reviewableCount: Number(!item.isSelfReported),
    activeTicketCount: 2,
  });
const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
  Response.json({ error: { code, message: code, details, requestId: "test" } }, { status });

function installFetch(
  handle: (path: string, options: RequestInit) => Response,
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

function activate(label: string | RegExp) {
  fireEvent.mouseDown(screen.getByRole("tab", { name: label }), { button: 0, ctrlKey: false });
}

async function fillVerifiedFields() {
  fireEvent.change(screen.getByLabelText("ประเภทปัญหา"), { target: { value: "category" } });
  fireEvent.change(screen.getByLabelText("ความรุนแรง"), { target: { value: "HIGH" } });
  const trigger = screen.getByRole("button", { name: /หน่วยงานที่รับผิดชอบ/ });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("checkbox", { name: "ซ่อมบำรุง" }));
  fireEvent.click(trigger);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockReset();
  prototype.state = null;
  prototype.user = null;
  prototype.demoAvailable = false;
  prototype.dispatch.mockClear();
});

it("uses the live queue, debounced search, and ticket tab with SoD indicators", async () => {
  const fetch = installFetch((path) => {
    if (path.startsWith(workspace + "/queue"))
      return respondQueue({
        ...report,
        isSelfReported: true,
        requestedTargetTicketNumber: ticket.ticketNumber,
      });
    if (path.startsWith(workspace + "/tickets"))
      return respondPage([{ ...ticket, isSelfReported: true }]);
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerQueueScreen />);
  expect((await screen.findByRole("link", { name: /เปิดรายงาน/ })).getAttribute("href")).toBe(
    "/reviewer/reports/" + report.reportNumber,
  );
  expect(within(screen.getByRole("tabpanel")).getByText("รายงานของคุณ")).toBeTruthy();
  expect(screen.getByText(/ผู้แจ้งระบุ/).textContent).toContain(ticket.ticketNumber);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "student" } });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("q=student"), expect.anything()),
  );
  const queueRequests = () =>
    fetch.mock.calls.filter(([path]) => path.startsWith(workspace + "/queue"));
  const baseline = queueRequests().length;
  activate(/^เรื่อง/);
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  expect((await screen.findByRole("link", { name: /เปิดเรื่อง/ })).getAttribute("href")).toBe(
    "/reviewer/tickets/" + ticket.ticketNumber,
  );
  expect(screen.getByText("เรื่องที่คุณแจ้ง")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("สถานะเรื่อง"), { target: { value: "RESOLVED" } });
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
  expect(prototype.dispatch).not.toHaveBeenCalled();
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

it("retains the Reviewer prototype for development guests", async () => {
  prototype.demoAvailable = true;
  prototype.user = { id: "guest-reviewer", roles: ["REVIEWER"] };
  prototype.state = { reports: [], tickets: [], users: [], categories: [], aiRuns: [] };
  const fetch = installFetch(() => fail(404, "NOT_FOUND"), null);
  open(<ReviewerQueueScreen />);
  expect(await screen.findByRole("heading", { name: "คิวตรวจสอบรายงาน" })).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("blocks self-reported decisions and hides the prototype simulation control", async () => {
  const fetch = installFetch(() => respondQueue({ ...report, isSelfReported: true }));
  open(<ReviewerReportScreen reportNumber={report.reportNumber} />);
  expect(await screen.findByText("จำกัดสิทธิ์ดำเนินการ")).toBeTruthy();
  expect(
    ((await screen.findByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" })) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.queryByText("จำลองผู้แจ้งแก้ไขรายงานตอนนี้")).toBeNull();
  expect(fetch.mock.calls.every(([, options]) => !options.method)).toBe(true);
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
  fireEvent.click(await screen.findByRole("checkbox", { name: secondDepartment.name }));
  fireEvent.click(screen.getByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "ยืนยันการเปลี่ยนหน่วยงาน" }));
  await screen.findByText(/แก้ไขเสร็จเมื่อ/);
  expect(write).toHaveBeenCalledWith({ departmentIds: [department.id] });
  expect(screen.queryByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" })).toBeNull();
});

it("submits confirmed-report corrections and refreshes the updated ticket", async () => {
  let latest = ticket;
  const write = vi.fn();
  installFetch((path, options) => {
    if (path === ticketURL) return Response.json(latest);
    if (path === reportURL + "/correction") {
      write(JSON.parse(String(options.body)));
      latest = {
        ...ticket,
        reports: [{ ...report, version: 2, description: "Updated concrete location" }],
      };
      return Response.json({ reportId: report.id, status: "CONFIRMED", version: 2 });
    }
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "แก้ไข " + report.reportNumber }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("รายละเอียดปัญหา"), {
    target: { value: "Updated concrete location" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "บันทึกรายงานที่แก้ไข" }));
  await screen.findByText("Updated concrete location");
  expect(write).toHaveBeenCalledWith({
    description: "Updated concrete location",
    location: report.location,
  });
});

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

it("renders historical category, mapped location text and enriched activities with controls locked for a self-reported ticket", async () => {
  const fetch = installFetch(() =>
    Response.json({
      ...ticket,
      isSelfReported: true,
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
          summary: "เพิ่มหน่วยงาน",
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
  expect(screen.getByText(/ผู้ตรวจสอบ · หน่วยงานเดิม/)).toBeTruthy();
  expect(screen.getByText(/ยืนยันแล้ว → กำลังดำเนินการ/)).toBeTruthy();
  expect(screen.getByText(/^ระบบ ·/)).toBeTruthy();
  expect(screen.getByAltText("ภาพประกอบ").getAttribute("src")).toBe(
    "/api/v1/media/activity-images/evidence",
  );
  expect(screen.getByText("จำกัดสิทธิ์ดำเนินการ")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "แก้ไข " + report.reportNumber }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(fetch.mock.calls.some(([path]) => path.includes("master-data"))).toBe(false);
});

it("shows an explicit final lock and skips master data for resolved tickets", async () => {
  const fetch = installFetch(() =>
    Response.json({ ...ticket, status: "RESOLVED", resolvedAt: stamp }),
  );
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  expect(await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว")).toBeTruthy();
  expect(screen.getByText("ยังไม่มีประวัติการดำเนินงาน")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "บันทึกหน่วยงานที่รับผิดชอบ" })).toBeNull();
  expect(fetch.mock.calls.some(([path]) => path.includes("master-data"))).toBe(false);
});

it("resets unsaved correction edits and errors when reopened", async () => {
  installFetch((path) =>
    path === ticketURL ? Response.json(ticket) : fail(422, "LOCATION_UNAVAILABLE"),
  );
  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
  const edit = await screen.findByRole("button", { name: "แก้ไข " + report.reportNumber });
  fireEvent.click(edit);
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("ชื่อรายงาน"), { target: { value: "Uncommitted title" } });
  fireEvent.change(dialog.getByLabelText("รายละเอียดปัญหา"), {
    target: { value: "Uncommitted detail" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "บันทึกรายงานที่แก้ไข" }));
  expect(await dialog.findByText(/สถานที่ที่เลือกไม่พร้อมใช้งาน/)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "ปิด" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(edit);
  const reopened = within(await screen.findByRole("dialog"));
  expect((reopened.getByLabelText("ชื่อรายงาน") as HTMLInputElement).value).toBe(report.title);
  expect((reopened.getByLabelText("รายละเอียดปัญหา") as HTMLTextAreaElement).value).toBe(
    report.description,
  );
  expect(reopened.queryByRole("alert")).toBeNull();
});

it.each(["departments", "correction"] as const)(
  "reloads after a final Ticket conflict from %s",
  async (action) => {
    let status = ticket.status;
    const fetch = installFetch((path) => {
      if (path === ticketURL) return Response.json({ ...ticket, status });
      status = "RESOLVED";
      return fail(409, "TICKET_IS_FINAL");
    });
    open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);
    const save = (await screen.findByRole("button", {
      name: "บันทึกหน่วยงานที่รับผิดชอบ",
    })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    if (action === "departments") {
      fireEvent.click(screen.getByRole("checkbox", { name: secondDepartment.name }));
      expect(save.disabled).toBe(false);
      fireEvent.click(save);
      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", {
          name: "ยืนยันการเปลี่ยนหน่วยงาน",
        }),
      );
    } else {
      fireEvent.click(screen.getByRole("button", { name: "แก้ไข " + report.reportNumber }));
      fireEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "บันทึกรายงานที่แก้ไข" }),
      );
    }
    await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว");
    expect(fetch.mock.calls.filter(([path]) => path === ticketURL)).toHaveLength(2);
  },
);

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
        severity: ticket.severity,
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
  expect((screen.getByLabelText("ความรุนแรง") as HTMLSelectElement).value).toBe("HIGH");
  fireEvent.click(screen.getByRole("button", { name: /ดูเหตุผล AI/ }));
  expect(screen.getByText(/พื้นทางเดินแตกร้าวชัดเจน/)).toBeTruthy();
  expect(screen.getByText(/รับผิดชอบซ่อมพื้นทางเดิน/)).toBeTruthy();
  expect(screen.getByText("ยกระดับด้านความปลอดภัย")).toBeTruthy();
  expect(screen.getByText("ทางเดิน")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 1,
        categoryId: "category",
        severity: "HIGH",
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
      severityDetails: null,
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
  fireEvent.change(screen.getByLabelText("ความรุนแรง"), { target: { value: "LOW" } });
  fireEvent.click(await screen.findByRole("button", { name: /คืนค่าตามที่ AI แนะนำ/ }));
  expect((screen.getByLabelText("ความรุนแรง") as HTMLSelectElement).value).toBe("HIGH");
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
  fireEvent.change(screen.getByLabelText("ความรุนแรง"), { target: { value: "CRITICAL" } });
  fireEvent.click(screen.getByRole("button", { name: "รีเฟรชผล AI" }));
  await screen.findByRole("button", { name: /นำค่าไปกรอกเปิดเรื่องใหม่/ });
  expect((screen.getByLabelText("ชื่อเรื่องใหม่") as HTMLInputElement).value).toBe(
    "หัวข้อที่ผู้ตรวจสอบพิมพ์ค้างไว้",
  );
  expect((screen.getByLabelText("ความรุนแรง") as HTMLSelectElement).value).toBe("CRITICAL");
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
      severityDetails: null,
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
      severityDetails: null,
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

it("renders pending ticket AI reevaluation, confirms auto-resolution on apply, and supports retry/dismiss", async () => {
  const apply = vi.fn();
  const reevaluate = vi.fn();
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
    if (path === workspace + "/tickets/" + ticket.id + "/reevaluate") {
      reevaluate();
      return Response.json(
        { ...pendingTicket.pendingReevaluation, status: "PENDING" },
        { status: 202 },
      );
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
  expect(await screen.findByText("เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว")).toBeTruthy();
});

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

it("loads department names for read-only AI reevaluation suggestions on self-reported tickets", async () => {
  const selfTicket: ReviewerTicketDetail = {
    ...ticket,
    isSelfReported: true,
    reevaluationRevision: 1,
    pendingReevaluation: {
      id: "reeval-sod",
      ticketId: ticket.id,
      triggeredByReportId: report.id,
      ticketRevision: 1,
      status: "COMPLETED",
      isOutdated: false,
      suggestedTitle: "Updated title",
      suggestedSummary: "Updated summary",
      suggestedSeverity: "HIGH",
      recommendedDepartmentIds: [department.id, secondDepartment.id],
      rationale: "ต้องประสานงานเพิ่ม",
      modelVersion: "gemini-2.5-flash",
      errorMessage: null,
      isReviewed: false,
      createdAt: stamp,
    },
  };
  const fetch = installFetch((path) => {
    if (path === ticketURL) return Response.json(selfTicket);
    return fail(404, "NOT_FOUND");
  });

  open(<ReviewerTicketScreen ticketNumber={ticket.ticketNumber} />);

  expect(await screen.findByText("ข้อเสนอแนะอัปเดตเรื่องจาก AI")).toBeTruthy();
  expect(
    screen.getByText(`หน่วยงานที่แนะนำ: ${department.name} · ${secondDepartment.name}`),
  ).toBeTruthy();
  expect(screen.queryByText(secondDepartment.id)).toBeNull();
  expect(fetch.mock.calls.some(([path]) => path.includes("master-data"))).toBe(true);
  expect(
    (screen.getByRole("button", { name: "นำข้อเสนอแนะไปใช้" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect((screen.getByRole("button", { name: "แก้ไขก่อนบันทึก" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByRole("button", { name: "วิเคราะห์ใหม่" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByRole("button", { name: "คงข้อมูลเดิมไว้" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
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
      severityDetails: null,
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
