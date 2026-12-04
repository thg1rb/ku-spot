// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DetachRejectReportDialog } from "@/features/reviewer/components/DetachRejectReportDialog";
import { ApiError } from "@/lib/api/client";
import type { ReviewerTicketDetail } from "@/lib/api/reviewer";

const { detach, replace, success, error } = vi.hoisted(() => ({
  detach: vi.fn(),
  replace: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("sonner", () => ({ toast: { success, error } }));
vi.mock("@/lib/api/reviewer", () => ({ detachAndRejectReviewerReport: detach }));

const report = { id: "report-id", reportNumber: "RPT-2026-00001" };
const detachLabel = "ยืนยันถอนและปฏิเสธรายงาน";
const voidLabel = "ยืนยันลบเรื่องและปฏิเสธรายงาน";

function open(status: ReviewerTicketDetail["status"], count: 1 | 2) {
  const reload = vi.fn();
  const reports = Array.from({ length: count }, () => report) as ReviewerTicketDetail["reports"];
  render(
    <DetachRejectReportDialog
      ticket={{ id: "ticket-id", ticketNumber: "TKT-2026-00001", status, reports }}
      report={report}
      onDetached={reload}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "ถอนและปฏิเสธ RPT-2026-00001" }));
  return {
    reload,
    reason: screen.getByLabelText("เหตุผลที่ปฏิเสธ") as HTMLTextAreaElement,
  };
}

function button(label: string) {
  return screen.getByRole("button", { name: label }) as HTMLButtonElement;
}

function apiError(status: number, code: string) {
  return new ApiError(status, { code, message: "", details: {}, requestId: null });
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it("validates Unicode length, fills an editable reason, and reloads the surviving Ticket", async () => {
  detach.mockResolvedValue({ ticketVoided: false });
  const { reload, reason } = open("CONFIRMED", 2);
  expect(button(detachLabel).disabled).toBe(true);
  fireEvent.change(reason, { target: { value: "   " } });
  expect(button(detachLabel).disabled).toBe(true);
  fireEvent.change(reason, { target: { value: "\u{10000}".repeat(1001) } });
  expect(button(detachLabel).disabled).toBe(true);
  fireEvent.change(reason, { target: { value: "\u{10000}".repeat(1000) } });
  expect(button(detachLabel).disabled).toBe(false);
  fireEvent.click(button("ข้อมูลหรือภาพไม่ชัดเจนเพียงพอ"));
  expect(reason.value).toBe("ข้อมูลหรือภาพไม่ชัดเจนเพียงพอ");
  fireEvent.change(reason, { target: { value: "  ข้อมูลไม่ชัดเจน  " } });
  fireEvent.click(button(detachLabel));
  expect(detach).toHaveBeenCalledWith("ticket-id", report.id, {
    reason: "ข้อมูลไม่ชัดเจน",
    confirmVoidTicket: false,
  });
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(success).toHaveBeenCalledWith("ถอนและปฏิเสธรายงานแล้ว");
  expect(replace).not.toHaveBeenCalled();
});

it.each(["CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION"] as const)(
  "requires explicit void confirmation for %s",
  async (status) => {
    detach.mockResolvedValue({ ticketVoided: true });
    const { reload, reason } = open(status, 1);
    expect(screen.getByText(/รายงานนี้เป็นใบเดียวของเรื่อง/)).toBeTruthy();
    expect(Boolean(screen.queryByText(/ข้อมูลการดำเนินงานจะถูกลบถาวร/))).toBe(status !== "CONFIRMED");
    fireEvent.change(reason, { target: { value: "มีข้อมูลส่วนบุคคล" } });
    expect(button(voidLabel).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /ฉันเข้าใจว่าเรื่องนี้จะถูกลบ/ }));
    expect(button(voidLabel).disabled).toBe(false);
    fireEvent.click(button(voidLabel));
    expect(detach).toHaveBeenCalledWith("ticket-id", report.id, {
      reason: "มีข้อมูลส่วนบุคคล",
      confirmVoidTicket: true,
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/reviewer"));
    expect(success).toHaveBeenCalledWith("ลบเรื่องและปฏิเสธรายงานแล้ว");
    expect(reload).not.toHaveBeenCalled();
  },
);

it("preserves the reason when a concurrent change makes this the last Report", async () => {
  detach
    .mockRejectedValueOnce(apiError(409, "CONFIRM_VOID_REQUIRED"))
    .mockResolvedValueOnce({ ticketVoided: true });
  const { reload, reason } = open("CONFIRMED", 2);
  fireEvent.change(reason, { target: { value: "เหตุผลเดิม" } });
  fireEvent.click(button(detachLabel));
  await screen.findByText(/รายงานอื่นถูกนำออกแล้ว/);
  expect(reason.value).toBe("เหตุผลเดิม");
  expect(button(voidLabel).disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button(voidLabel));
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/reviewer"));
  expect(reload).not.toHaveBeenCalled();
  expect(detach).toHaveBeenNthCalledWith(2, "ticket-id", report.id, {
    reason: "เหตุผลเดิม",
    confirmVoidTicket: true,
  });
});

it.each(["ยกเลิก", "ปิด"])(
  "refreshes the Ticket when dismissed with %s after escalation",
  async (label) => {
    detach.mockRejectedValueOnce(apiError(409, "CONFIRM_VOID_REQUIRED"));
    const { reload, reason } = open("CONFIRMED", 2);
    fireEvent.change(reason, { target: { value: "ข้อมูลไม่ชัดเจน" } });
    fireEvent.click(button(detachLabel));
    await screen.findByText(/รายงานอื่นถูกนำออกแล้ว/);
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(button(label));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
  },
);

it.each([
  [404, "NOT_FOUND", "ไม่พบรายงานหรือเรื่องที่ระบุ"],
  [409, "TICKET_IS_FINAL", "เรื่องนี้แก้ไขเสร็จแล้ว กรุณาตรวจสอบสถานะล่าสุด"],
  [403, "SEPARATION_OF_DUTIES_VIOLATION", "คุณไม่สามารถตรวจสอบรายงานหรือเรื่องที่คุณเป็นผู้แจ้งได้"],
])("closes and refreshes the Ticket on %i %s", async (status, code, message) => {
  detach.mockRejectedValueOnce(apiError(status, code));
  const { reload, reason } = open("CONFIRMED", 2);
  fireEvent.change(reason, { target: { value: "ข้อมูลไม่ชัดเจน" } });
  fireEvent.click(button(detachLabel));

  await waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith(message));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(reload).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
});

it("keeps the dialog open with retry guidance on service unavailability", async () => {
  detach.mockRejectedValueOnce(apiError(503, "SERVICE_UNAVAILABLE"));
  const { reload, reason } = open("CONFIRMED", 2);
  fireEvent.change(reason, { target: { value: "ข้อมูลไม่ชัดเจน" } });
  fireEvent.click(button(detachLabel));

  expect(await screen.findByText("ระบบไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง")).toBeTruthy();
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(reason.value).toBe("ข้อมูลไม่ชัดเจน");
  expect(button(detachLabel).disabled).toBe(false);
  expect(error).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});
