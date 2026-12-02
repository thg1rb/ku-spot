// @vitest-environment jsdom

import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Option } from "@/components/shared/Controls";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import ReviewerMergeScreen from "@/features/reviewer/screens/ReviewerMergeScreen";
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
