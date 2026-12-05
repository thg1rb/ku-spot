// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PublicActivityTimeline } from "@/features/tickets/components/TicketPanels";

afterEach(cleanup);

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
  expect(screen.getByText("Inspect again")).toBeTruthy();
  expect(screen.getByText("Repairs")).toBeTruthy();
  expect(screen.getByText("ยกเลิกการยืนยันเสร็จสิ้น").getAttribute("data-tone")).toBe("warning");
  expect(screen.getByRole("listitem").querySelector("svg.lucide-rotate-ccw")).toBeTruthy();
});
