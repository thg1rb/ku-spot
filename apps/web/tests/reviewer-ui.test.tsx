// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Option } from "@/components/shared/Controls";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import ReviewerQueueScreen from "@/features/reviewer/screens/ReviewerQueueScreen";
import ReviewerReportScreen from "@/features/reviewer/screens/ReviewerReportScreen";
import ReviewerTicketScreen from "@/features/reviewer/screens/ReviewerTicketScreen";
import type { ReviewerQueueItem, ReviewerTicketDetail } from "@/lib/api/reviewer";
import type { Role } from "@/types/domain";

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
const fail = (status: number, code: string) =>
  Response.json({ error: { code, message: code, details: {}, requestId: "test" } }, { status });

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
      return respondQueue({ ...report, isSelfReported: true });
    if (path.startsWith(workspace + "/tickets"))
      return respondPage([{ ...ticket, isSelfReported: true }]);
    return fail(404, "NOT_FOUND");
  });
  open(<ReviewerQueueScreen />);
  expect((await screen.findByRole("link", { name: /เปิดรายงาน/ })).getAttribute("href")).toBe(
    "/reviewer/reports/" + report.reportNumber,
  );
  expect(within(screen.getByRole("tabpanel")).getByText("รายงานของคุณ")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "student" } });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("q=student"), expect.anything()),
  );
  activate(/เรื่องที่เปิดอยู่/);
  expect((await screen.findByRole("link", { name: /เปิดเรื่อง/ })).getAttribute("href")).toBe(
    "/reviewer/tickets/" + ticket.ticketNumber,
  );
  expect(screen.getByText("เรื่องที่คุณแจ้ง")).toBeTruthy();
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
        return fail(409, "STALE_REPORT_VERSION");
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
  expect(screen.getByRole("alert").textContent).toContain("รายงานนี้ถูกผู้แจ้งแก้ไข");
  expect(
    (screen.getByRole("button", { name: "ยืนยันเปิดเรื่องใหม่" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(reload);
  await screen.findByText("กำลังตรวจสอบเวอร์ชัน v2");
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
    reportTitle: report.title,
    description: "Updated concrete location",
    location: report.location,
  });
});
