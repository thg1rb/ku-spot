// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DetachRejectReportDialog } from "@/features/reviewer/components/DetachRejectReportDialog";
import { ApiError } from "@/lib/api/client";
import type { ReviewerTicketDetail } from "@/lib/api/reviewer";

const { detach, replace, success } = vi.hoisted(() => ({
  detach: vi.fn(),
  replace: vi.fn(),
  success: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("sonner", () => ({ toast: { success, error: vi.fn() } }));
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
    .mockRejectedValueOnce(
      new ApiError(409, {
        code: "CONFIRM_VOID_REQUIRED",
        message: "",
        details: {},
        requestId: null,
      }),
    )
    .mockResolvedValueOnce({ ticketVoided: true });
  const { reason } = open("CONFIRMED", 2);
  fireEvent.change(reason, { target: { value: "เหตุผลเดิม" } });
  fireEvent.click(button(detachLabel));
  await screen.findByText(/รายงานอื่นถูกนำออกแล้ว/);
  expect(reason.value).toBe("เหตุผลเดิม");
  expect(button(voidLabel).disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button(voidLabel));
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/reviewer"));
  expect(detach).toHaveBeenNthCalledWith(2, "ticket-id", report.id, {
    reason: "เหตุผลเดิม",
    confirmVoidTicket: true,
  });
});
