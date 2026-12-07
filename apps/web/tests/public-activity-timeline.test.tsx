// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PublicActivityTimeline } from "@/features/tickets/components/PublicActivityTimeline";
import type { PublicActivity } from "@/lib/api/publicTickets";

afterEach(cleanup);

const waiting: PublicActivity = {
  id: "waiting",
  type: "STATUS_CHANGED",
  actorRole: "DEPARTMENT_STAFF",
  departmentId: "facilities",
  departmentName: "หน่วยงานอาคารสถานที่",
  oldStatus: "IN_PROGRESS",
  newStatus: "WAITING_INFORMATION",
  summary: "ขอภาพเพิ่มเติม",
  evidenceImages: [],
  createdAt: "2026-11-30T10:00:00Z",
};

it("shows the default empty state", () => {
  render(<PublicActivityTimeline events={[]} />);
  expect(screen.getByText("ยังไม่มีประวัติการดำเนินงาน")).toBeTruthy();
  expect(screen.queryByRole("list")).toBeNull();
});

it.each([
  ["AUTO_RESOLVED", "RESOLVED", "แก้ไขเสร็จสิ้นอัตโนมัติ", "success"],
  ["STATUS_CHANGED", "RESOLVED", "เปลี่ยนสถานะ", "success"],
  ["STATUS_CHANGED", "WAITING_INFORMATION", "ขอข้อมูลเพิ่มเติม", "waiting"],
  ["STATUS_CHANGED", "IN_PROGRESS", "เริ่ม/กลับมาดำเนินการ", "warning"],
] as const)("matches icon and event badge tones for %s → %s", (type, newStatus, label, tone) => {
  render(
    <PublicActivityTimeline events={[{ ...waiting, oldStatus: "CONFIRMED", type, newStatus }]} />,
  );
  const event = screen.getByRole("listitem");
  expect(within(event).getByText(label).dataset.tone).toBe(tone);
  expect(event.querySelector("span[data-tone] > svg")?.parentElement?.dataset.tone).toBe(tone);
  const transition = within(event).getByRole("group", { name: "การเปลี่ยนสถานะ" });
  expect(within(transition).getByText("→").getAttribute("aria-hidden")).toBe("true");
});

it("renders an undo activity with the public reason and warning icon", () => {
  render(
    <PublicActivityTimeline
      events={[
        {
          id: "undo",
          type: "DEPARTMENT_COMPLETION_REVERTED",
          actorRole: "DEPARTMENT_STAFF",
          departmentId: "repairs",
          departmentName: "Repairs",
          oldStatus: null,
          newStatus: null,
          summary: "Inspect again",
          evidenceImages: [],
          createdAt: "2026-12-05T08:00:00Z",
        },
      ]}
    />,
  );
  const event = screen.getByRole("listitem");
  expect(within(event).getByText("Inspect again")).toBeTruthy();
  expect(within(event).getByText("Repairs")).toBeTruthy();
  expect(within(event).getByText("ยกเลิกการยืนยันเสร็จสิ้น").dataset.tone).toBe("warning");
  expect(event.querySelector("svg.lucide-rotate-ccw")).toBeTruthy();
});

it("shows department attribution and adds the actor role when requested", () => {
  const system: PublicActivity = {
    ...waiting,
    id: "resolved",
    type: "AUTO_RESOLVED",
    newStatus: "RESOLVED",
    actorRole: "SYSTEM",
    departmentId: null,
    departmentName: null,
  };
  const events = [waiting, system];
  const { rerender } = render(<PublicActivityTimeline events={events} />);
  const [staffEvent, systemEvent] = screen.getAllByRole("listitem");
  expect(within(staffEvent).getByText(waiting.departmentName!)).toBeTruthy();
  expect(within(staffEvent).queryByText("เจ้าหน้าที่หน่วยงาน")).toBeNull();
  expect(within(systemEvent).getByText("ระบบ")).toBeTruthy();

  rerender(<PublicActivityTimeline events={events} showRoleWithDepartment />);
  expect(within(staffEvent).getByText(waiting.departmentName!)).toBeTruthy();
  expect(within(staffEvent).getByText("เจ้าหน้าที่หน่วยงาน")).toBeTruthy();
  expect(within(systemEvent).getByText("ระบบ")).toBeTruthy();
});
