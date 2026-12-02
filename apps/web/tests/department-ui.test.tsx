// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import DepartmentDashboardScreen from "@/features/department/screens/DepartmentDashboardScreen";
import DepartmentTicketScreen from "@/features/department/screens/DepartmentTicketScreen";
import type { DepartmentTicket } from "@/lib/api/department";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/store/PrototypeStore", () => ({
  usePrototype: () => ({ state: null, user: null }),
}));

const stamp = "2026-11-29T08:00:00Z";
const department = {
  departmentId: "dep",
  departmentName: "Repairs",
  isCompleted: false,
  completionNote: null,
  completedAt: null,
};
const ticket: DepartmentTicket = {
  id: "ticket-id",
  ticketNumber: "TKT-2026-00001",
  title: "Gate lighting",
  summary: "Lighting issue",
  status: "CONFIRMED",
  severity: "HIGH",
  categoryId: "cat",
  categoryName: "Electrical",
  location: { locationId: null, locationName: "Gate", lat: 13.85, lng: 100.56, detailNote: null },
  departments: [department],
  reportCount: 1,
  confirmedReportCount: 1,
  affectedCount: 0,
  thumbnailUrl: null,
  confirmedAt: stamp,
  resolvedAt: null,
  resolutionSummary: null,
  publicActivities: [],
  myAssignment: department,
  isSelfReported: false,
  isLastIncompleteDepartment: true,
};
const workspace = "/api/v1/department/tickets";
const detail = workspace + "/" + ticket.ticketNumber;
const command = "/api/v1/tickets/" + ticket.id;
function fetchWith(
  handler: (path: string, options: RequestInit) => Response | Promise<Response>,
  auth: boolean | (() => boolean) = true,
) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return (typeof auth === "function" ? auth() : auth)
        ? Response.json({
            id: "staff",
            roles: ["DEPARTMENT_STAFF"],
            isActive: true,
            departmentId: department.departmentId,
          })
        : new Response(null, { status: 401 });
    if (path === "/api/v1/public/master-data")
      return Response.json({ categories: [], departments: [], locations: [] });
    if (path === command + "/thread")
      return Response.json({
        ticketStatus: "IN_PROGRESS",
        canView: false,
        canPost: false,
        messages: [],
      });
    return handler(path, options);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
function open(node: ReactNode) {
  return render(<LiveSessionProvider>{node}</LiveSessionProvider>);
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("uses caller-eligible items and summary counts in both tabs", async () => {
  const resolvedRequest = Promise.withResolvers<Response>();
  const fetch = fetchWith((path) => {
    if (path.includes("group=resolved")) return resolvedRequest.promise;
    return Response.json({
      items: [{ ...ticket, myDepartmentCompleted: false }],
      summary: { departmentId: "dep", departmentName: "Repairs", activeCount: 1, resolvedCount: 2 },
      pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
    });
  });
  open(<DepartmentDashboardScreen />);
  await screen.findByText(ticket.title);
  const dashboard = within(screen.getByRole("banner"));
  expect(dashboard.getAllByRole("definition").map((value) => value.textContent)).toEqual([
    "1",
    "2",
    "1",
  ]);
  expect(screen.getByRole("tab", { name: /เรื่องที่เปิดอยู่.*1/ })).toBeTruthy();
  expect(screen.getByRole("tab", { name: /แก้ไขเสร็จแล้ว.*2/ })).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole("tab", { name: /แก้ไขเสร็จแล้ว/ }), {
    button: 0,
    ctrlKey: false,
  });
  await waitFor(() =>
    expect(fetch.mock.calls.some(([path]) => path.startsWith(workspace + "?group=resolved"))).toBe(
      true,
    ),
  );
  expect(screen.queryByText(ticket.title)).toBeNull();
  expect(screen.getByText("—")).toBeTruthy();
  resolvedRequest.resolve(
    Response.json({
      items: [],
      summary: { departmentId: "dep", departmentName: "Repairs", activeCount: 1, resolvedCount: 2 },
      pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 1 },
    }),
  );
  await screen.findByText("ไม่พบงานที่ตรงกับเงื่อนไข");
  expect(screen.queryByText("—")).toBeNull();
});

it("denies a self-reported workspace ticket and links to its public detail", async () => {
  const fetch = fetchWith(() =>
    Response.json(
      { error: { code: "SEPARATION_OF_DUTIES_VIOLATION", requestId: "test" } },
      { status: 403 },
    ),
  );
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  await screen.findByText("คุณไม่สามารถเข้าดูหรือดำเนินงานในเรื่องที่คุณเป็นผู้แจ้งได้");
  expect(screen.queryByText(ticket.title)).toBeNull();
  expect(screen.queryByRole("button", { name: "เริ่มดำเนินการ" })).toBeNull();
  expect(screen.queryByRole("button", { name: "บันทึกการดำเนินงาน" })).toBeNull();
  expect(screen.queryByRole("button", { name: "ลองอีกครั้ง" })).toBeNull();
  expect(screen.getByRole("link", { name: "กลับรายการงานของหน่วยงาน" }).getAttribute("href")).toBe(
    "/department",
  );
  expect(screen.getByRole("link", { name: "เปิดรายละเอียดสาธารณะ" }).getAttribute("href")).toBe(
    "/tickets/" + ticket.ticketNumber,
  );
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/v1/me", detail]);
});

it.each([
  ["CONFIRMED", "เริ่มดำเนินการ", "start"],
  ["WAITING_INFORMATION", "กลับมาดำเนินการ", "resume"],
] as const)(
  "moves %s to work in progress through the live command",
  async (status, label, action) => {
    const fetch = fetchWith((path) =>
      Response.json({ ...ticket, status: path === detail ? status : "IN_PROGRESS" }),
    );
    open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
    fireEvent.click(await screen.findByRole("button", { name: label }));
    await screen.findByRole("button", { name: "บันทึกการดำเนินงาน" });
    expect(fetch).toHaveBeenCalledWith(
      command + "/" + action,
      expect.objectContaining({ method: "POST" }),
    );
  },
);

it("uses staged activity evidence and displays auto-resolution from the server response", async () => {
  const inProgress = { ...ticket, status: "IN_PROGRESS" };
  const fetch = fetchWith((path) => {
    if (path === detail) return Response.json(inProgress);
    if (path === "/api/v1/media/activity-images")
      return Response.json(
        {
          imageId: "evidence",
          fileName: "photo.png",
          mimeType: "image/png",
          sizeBytes: 10,
          previewUrl: "/api/v1/media/activity-images/evidence",
        },
        { status: 201 },
      );
    if (path.endsWith("/actions")) return Response.json({ ticket: inProgress }, { status: 201 });
    return Response.json({
      ...ticket,
      status: "RESOLVED",
      autoResolved: true,
      resolutionSummary: "Repairs complete",
    });
  });
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "บันทึกการดำเนินงาน" }));
  let dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("รายละเอียดการดำเนินงาน"), {
    target: { value: "Inspected" },
  });
  fireEvent.change(dialog.getByLabelText(/รูปภาพประกอบ/), {
    target: { files: [new File(["png"], "photo.png", { type: "image/png" })] },
  });
  await dialog.findByAltText("photo.png");
  fireEvent.click(dialog.getByRole("button", { name: "บันทึกการดำเนินงาน" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(fetch).toHaveBeenCalledWith(
    command + "/actions",
    expect.objectContaining({
      body: '{"summary":"Inspected","evidenceImageIds":["evidence"]}',
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "ยืนยันเสร็จสิ้นในส่วนของหน่วยงาน" }));
  dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/ระบบจะเปลี่ยนสถานะ/)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "ยืนยันเสร็จสิ้น" }));
  await screen.findByText("Repairs complete");
  expect(screen.queryByRole("button", { name: "บันทึกการดำเนินงาน" })).toBeNull();
});

it("counts Unicode characters, validates the limit, and keeps the dialog open during upload", async () => {
  const staged = Promise.withResolvers<Response>();
  fetchWith((path) => {
    if (path === detail) return Response.json({ ...ticket, status: "IN_PROGRESS" });
    return staged.promise;
  });
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "บันทึกการดำเนินงาน" }));
  const dialog = within(await screen.findByRole("dialog"));
  const notes = dialog.getByLabelText("รายละเอียดการดำเนินงาน");
  const save = dialog.getByRole<HTMLButtonElement>("button", { name: "บันทึกการดำเนินงาน" });
  expect(dialog.getByText("0 / 2000")).toBeTruthy();
  fireEvent.change(notes, { target: { value: "🙂".repeat(2001) } });
  expect(dialog.getByText("2001 / 2000")).toBeTruthy();
  expect(dialog.getByRole("alert").textContent).toContain("2,000");
  expect(notes.getAttribute("aria-invalid")).toBe("true");
  expect(save.disabled).toBe(true);
  fireEvent.change(notes, { target: { value: "🙂".repeat(2000) } });
  expect(dialog.getByText("2000 / 2000")).toBeTruthy();
  expect(save.disabled).toBe(false);
  fireEvent.change(dialog.getByLabelText(/รูปภาพประกอบ/), {
    target: { files: [new File(["png"], "photo.png", { type: "image/png" })] },
  });
  expect(save.disabled).toBe(true);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeTruthy();
  staged.resolve(
    Response.json({
      imageId: "evidence",
      fileName: "photo.png",
      mimeType: "image/png",
      sizeBytes: 10,
      previewUrl: "/api/v1/media/activity-images/evidence",
    }),
  );
  await dialog.findByAltText("photo.png");
  expect(save.disabled).toBe(false);
});

it("refreshes the live session when start work reports an expired session", async () => {
  let expired = false;
  const fetch = fetchWith(
    (path) => {
      if (path === detail) return Response.json(ticket);
      expired = true;
      return Response.json(
        { error: { code: "UNAUTHENTICATED", message: "Expired", details: {}, requestId: "test" } },
        { status: 401 },
      );
    },
    () => !expired,
  );
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "เริ่มดำเนินการ" }));
  await waitFor(() =>
    expect(fetch.mock.calls.filter(([path]) => path === "/api/v1/me")).toHaveLength(2),
  );
  expect(await screen.findByRole("link", { name: /เข้าสู่ระบบ/ })).toBeTruthy();
});
