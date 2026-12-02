// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AdminAnalyticsScreen from "@/features/admin/screens/AdminAnalyticsScreen";
import DepartmentAnalyticsScreen from "@/features/department/screens/DepartmentAnalyticsScreen";
import { LiveSessionProvider } from "@/features/auth/LiveSession";

vi.mock("@/lib/store/PrototypeStore", () => ({ usePrototype: () => ({ demoAvailable: false }) }));
vi.mock("@/features/admin/components/AdminBreakdowns", () => ({
  AdminBreakdowns: () => <p>Breakdown charts</p>,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const summary = {
  ticketCount: 4,
  activeCount: 3,
  resolvedCount: 1,
  reportCount: 5,
  affectedUserCount: 8,
};
const satisfied = { satisfiedCount: 1, dissatisfiedCount: 0, satisfactionRate: 100 };
const satisfaction = {
  count: 1,
  satisfiedCount: 1,
  satisfactionRate: 100,
  dimensions: {
    speed: { satisfiedCount: 0, dissatisfiedCount: 1, satisfactionRate: 0 },
    quality: satisfied,
    communication: satisfied,
    overall: satisfied,
  },
  dissatisfactionReasons: [{ dimension: "speed", reasonCode: "SLOW_REVIEW", count: 1 }],
};

it("loads assigned ticket metrics for a department session", async () => {
  const fetch = vi.fn(async (path: string) => {
    if (path.endsWith("/me"))
      return Response.json({
        id: "staff",
        roles: ["DEPARTMENT_STAFF"],
        isActive: true,
        departmentId: "department",
      });
    expect(path).toBe("/api/v1/department/analytics");
    return Response.json({
      departmentId: "department",
      departmentName: "Facilities",
      summary: { ...summary, avgResolutionTimeMs: 3600000 },
      satisfaction,
      tickets: [
        {
          id: "ticket",
          ticketNumber: "TKT-2026-00001",
          title: "Lighting",
          status: "RESOLVED",
          severity: "HIGH",
          confirmedReportCount: 2,
          confirmedAt: "2026-11-30T10:00:00Z",
          resolvedAt: "2026-11-30T11:00:00Z",
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <LiveSessionProvider>
      <DepartmentAnalyticsScreen />
    </LiveSessionProvider>,
  );
  expect(await screen.findByText("Facilities")).toBeTruthy();
  expect(screen.getByRole("link", { name: "TKT-2026-00001 · Lighting" }).getAttribute("href")).toBe(
    "/department/tickets/TKT-2026-00001",
  );
  expect(screen.getByText("100% พอใจ")).toBeTruthy();
  expect(screen.getByText("ผลการประเมินแยกตามด้าน")).toBeTruthy();
  expect(screen.getByText("พอใจ 1 จาก 1 ผู้ประเมิน")).toBeTruthy();
  expect(screen.getByText("รอตรวจสอบเรื่องนาน")).toBeTruthy();
});

it("filters live admin analytics and opens the live audit history tab", async () => {
  const fetch = vi.fn(async (path: string) => {
    if (path.endsWith("/me"))
      return Response.json({
        id: "admin",
        roles: ["ADMINISTRATOR"],
        isActive: true,
        departmentId: null,
      });
    if (path.includes("/audit-logs"))
      return Response.json({
        items: [],
        pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 0 },
      });
    expect(path).toContain("/api/v1/admin/analytics?period=all");
    return Response.json({
      period: "all",
      summary,
      satisfaction,
      timeMetrics: {},
      breakdowns: { statuses: [], categories: [], severities: [], locations: [] },
      departmentPerformance: [
        {
          departmentId: "facilities",
          departmentName: "Facilities",
          ticketCount: 1,
          resolvedCount: 1,
          activeCount: 0,
          reportCount: 1,
          avgResolutionTimeMs: null,
          satisfactionRate: 100,
          feedbackCount: 1,
        },
      ],
      retention: { expiredDraftCount: 2, expiredCancelledCount: 3 },
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <LiveSessionProvider>
      <AdminAnalyticsScreen />
    </LiveSessionProvider>,
  );
  expect(await screen.findByText("Breakdown charts")).toBeTruthy();
  expect(screen.getByText("รายงานที่เก็บครบ 30 วัน")).toBeTruthy();
  expect(screen.getByText("100% (1)")).toBeTruthy();
  expect(screen.getByText("รอตรวจสอบเรื่องนาน")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("ค้นหาหน่วยงาน"), { target: { value: "Gate & Road" } });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/admin/analytics?period=all&departmentQ=Gate+%26+Road",
      expect.anything(),
    ),
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "ประวัติการเปลี่ยนแปลง" }), {
    button: 0,
    ctrlKey: false,
  });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/admin/audit-logs?page=1&pageSize=25",
      expect.anything(),
    ),
  );
});
