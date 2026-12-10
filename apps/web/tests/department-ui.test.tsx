// @vitest-environment jsdom

import { computeSeverity } from "@/lib/domain/severity";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import DepartmentDashboardScreen from "@/features/department/screens/DepartmentDashboardScreen";
import DepartmentTicketScreen from "@/features/department/screens/DepartmentTicketScreen";
import type { DepartmentTicket } from "@/lib/api/department";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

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
  severityAssessment: computeSeverity({
    safetyRisk: 2,
    operationalImpact: 2,
    affectedScope: 2,
    urgency: 2,
  }),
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
      return (function signedInResponse() {
        if (typeof auth === "function" ? auth() : auth)
          return Response.json({
            id: "staff",
            roles: ["DEPARTMENT_STAFF"],
            isActive: true,
            departmentId: department.departmentId,
          });
        return new Response(null, { status: 401 });
      })();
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
      summary: {
        departmentId: "dep",
        departmentName: "Repairs",
        activeCount: 1,
        pendingCount: 1,
        waitingOthersCount: 0,
        resolvedCount: 2,
      },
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
      summary: {
        departmentId: "dep",
        departmentName: "Repairs",
        activeCount: 1,
        pendingCount: 1,
        waitingOthersCount: 0,
        resolvedCount: 2,
      },
      pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 1 },
    }),
  );
  await screen.findByText("ไม่พบงานที่ตรงกับเงื่อนไข");
  expect(screen.queryByText("—")).toBeNull();
});

it("shows the saved severity assessment to assigned Department Staff", async () => {
  fetchWith(() => Response.json(ticket));
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  const assessment = await screen.findByRole("region", { name: "การประเมินความรุนแรง" });
  expect(within(assessment).getByText("เสี่ยงบาดเจ็บ / เสียหาย")).toBeTruthy();
  expect(within(assessment).getByText(/2.00\/3.00/)).toBeTruthy();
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

it("switches Active completion segments, clears the filter, and hides stale rows", async () => {
  const pending = Promise.withResolvers<Response>();
  const completedLabel = "หน่วยงานเราเสร็จสิ้นแล้ว (รอหน่วยงานอื่น)";
  const payload = (title: string, done: boolean, status = "IN_PROGRESS") =>
    Response.json({
      items: [{ ...ticket, title, status, myDepartmentCompleted: done }],
      summary: {
        departmentId: "dep",
        departmentName: "Repairs",
        activeCount: 7,
        pendingCount: 4,
        waitingOthersCount: 3,
        resolvedCount: 2,
      },
      pagination: { page: 1, pageSize: 25, totalItems: 1, totalPages: 1 },
    });
  const fetch = fetchWith((path) => {
    if (path.includes("myCompletion=pending")) return pending.promise;
    if (path.includes("myCompletion=completed")) return payload("Completed assignment", true);
    if (path.includes("group=resolved")) return payload("Resolved ticket", true, "RESOLVED");
    return payload("All assignments", false);
  });
  open(<DepartmentDashboardScreen />);
  await screen.findByText("All assignments");
  const segments = within(screen.getByRole("group", { name: "สถานะงานของหน่วยงาน" }));
  expect(segments.getByRole("button", { name: "ทั้งหมด 7" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(screen.getByText("กำลังดำเนินการ (หน่วยงานเรา)").getAttribute("data-tone")).toBe("teal");
  fireEvent.click(segments.getByRole("button", { name: "รอหน่วยงานเราทำ 4" }));
  expect(screen.queryByText("All assignments")).toBeNull();
  pending.resolve(payload("Pending assignment", false));
  await screen.findByText("Pending assignment");
  fireEvent.click(segments.getByRole("button", { name: completedLabel + " 3" }));
  await screen.findByText("Completed assignment");
  expect(
    within(screen.getByRole("listitem")).getByText(completedLabel).getAttribute("data-tone"),
  ).toBe("success");
  fireEvent.click(screen.getByRole("button", { name: "ล้างตัวกรอง" }));
  await screen.findByText("All assignments");
  expect(segments.getByRole("button", { name: "ทั้งหมด 7" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: /แก้ไขเสร็จแล้ว/ }), {
    button: 0,
    ctrlKey: false,
  });
  await screen.findByText("Resolved ticket");
  expect(screen.queryByRole("group", { name: "สถานะงานของหน่วยงาน" })).toBeNull();
  expect(screen.queryByText(completedLabel)).toBeNull();
  const paths = fetch.mock.calls.map(([path]) => path);
  expect(
    paths.filter((path) => path.includes("group=active") && !path.includes("myCompletion")),
  ).toHaveLength(2);
  expect(paths.find((path) => path.includes("group=resolved"))).not.toContain("myCompletion");
});

it.each([
  ["IN_PROGRESS", "ย้อนสถานะเป็นกำลังดำเนินการ"],
  ["WAITING_INFORMATION", "ยกเลิกการยืนยันเสร็จสิ้น"],
] as const)("undoes Department completion in %s", async (status, label) => {
  const completed = { ...department, isCompleted: true, completedAt: stamp };
  const fetch = fetchWith((path) =>
    path === detail
      ? Response.json({ ...ticket, status, myAssignment: completed })
      : Response.json({ ...ticket, status }),
  );
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: label }));
  const dialog = within(await screen.findByRole("dialog"));
  const input = dialog.getByLabelText("เหตุผลในการยกเลิกการยืนยันเสร็จสิ้น");
  const submit = dialog.getByRole<HTMLButtonElement>("button", { name: "ยืนยันการยกเลิก" });
  expect(Boolean(dialog.queryByText(/สถานะรวมของเรื่องยังคงเป็นรอข้อมูลเพิ่มเติม/))).toBe(
    status === "WAITING_INFORMATION",
  );
  expect(submit.disabled).toBe(true);
  fireEvent.change(input, { target: { value: " \n " } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "🔧".repeat(2001) } });
  expect(dialog.getByRole("alert").textContent).toContain("2,000");
  expect(submit.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "Inspect\0again" } });
  expect(dialog.getByRole("alert").textContent).toBe("เหตุผลมีอักขระที่ไม่สามารถบันทึกได้");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(submit.disabled).toBe(true);

  const reason = "🔧".repeat(2000);
  fireEvent.change(input, { target: { value: `  ${reason} \n ` } });
  expect(dialog.getByText("2000 / 2000")).toBeTruthy();
  expect(dialog.queryByRole("alert")).toBeNull();
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(fetch).toHaveBeenCalledWith(
    command + "/departments/undo-complete",
    expect.objectContaining({ body: JSON.stringify({ reason }) }),
  );
  expect(screen.queryByRole("button", { name: label })).toBeNull();
  if (status === "IN_PROGRESS") {
    expect(screen.getByRole("button", { name: "บันทึกการดำเนินงาน" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "ยืนยันเสร็จสิ้นในส่วนของหน่วยงาน" })).toBeTruthy();
  }
});

it("shows reason-specific validation when the server rejects undo", async () => {
  fetchWith((path) =>
    path === detail
      ? Response.json({
          ...ticket,
          status: "IN_PROGRESS",
          myAssignment: { ...department, isCompleted: true },
        })
      : Response.json({ error: { code: "VALIDATION_ERROR", requestId: "test" } }, { status: 422 }),
  );
  open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
  fireEvent.click(await screen.findByRole("button", { name: "ย้อนสถานะเป็นกำลังดำเนินการ" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("เหตุผลในการยกเลิกการยืนยันเสร็จสิ้น"), {
    target: { value: "Inspect again" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "ยืนยันการยกเลิก" }));
  expect(
    await dialog.findByText("กรุณาระบุเหตุผลไม่เกิน 2,000 ตัวอักษร และไม่มีอักขระที่ไม่สามารถบันทึกได้"),
  ).toBeTruthy();
  expect(dialog.queryByText(/รูปแนบ|หมดอายุ/)).toBeNull();
});

it.each(["CONFIRMED", "RESOLVED"])(
  "hides undo on a %s ticket with a completed assignment",
  async (status) => {
    fetchWith(() =>
      Response.json({ ...ticket, status, myAssignment: { ...department, isCompleted: true } }),
    );
    open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
    await screen.findByText(ticket.title);
    expect(
      screen.queryByRole("button", { name: /ย้อนสถานะเป็นกำลังดำเนินการ|ยกเลิกการยืนยันเสร็จสิ้น/ }),
    ).toBeNull();
  },
);

it.each(["TICKET_IS_FINAL", "NOT_COMPLETED"])(
  "reloads the workspace after undo returns %s",
  async (code) => {
    let conflicted = false;
    const fetch = fetchWith((path) => {
      if (path === detail) {
        return Response.json({
          ...ticket,
          status: conflicted && code === "TICKET_IS_FINAL" ? "RESOLVED" : "IN_PROGRESS",
          myAssignment: { ...department, isCompleted: !conflicted },
        });
      }
      conflicted = true;
      return Response.json({ error: { code, requestId: "test" } }, { status: 409 });
    });
    open(<DepartmentTicketScreen ticketNumber={ticket.ticketNumber} />);
    const label = "ย้อนสถานะเป็นกำลังดำเนินการ";
    fireEvent.click(await screen.findByRole("button", { name: label }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("เหตุผลในการยกเลิกการยืนยันเสร็จสิ้น"), {
      target: { value: "Reason" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "ยืนยันการยกเลิก" }));
    await waitFor(() =>
      expect(fetch.mock.calls.filter(([path]) => path === detail)).toHaveLength(2),
    );
    await screen.findByText(ticket.title);
    expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  },
);
