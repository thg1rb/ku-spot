// @vitest-environment jsdom

import { bangkhen, sriracha } from "./campus-fixtures";
import { selectOption } from "./select-option";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AdminAnalyticsScreen from "@/features/admin/screens/AdminAnalyticsScreen";
import DepartmentAnalyticsScreen from "@/features/department/screens/DepartmentAnalyticsScreen";
import { LiveSessionProvider } from "@/features/auth/LiveSession";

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
  const periodRefresh = Promise.withResolvers<void>();
  const fetch = vi.fn(async (path: string) => {
    if (path.endsWith("/me"))
      return Response.json({
        id: "admin",
        roles: ["ADMINISTRATOR"],
        isActive: true,
        departmentId: null,
      });
    if (path.endsWith("/master-data")) return Response.json({ campuses: [bangkhen, sriracha] });
    if (path.includes("/audit-logs"))
      return Response.json({
        items: [],
        pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 0 },
      });
    const url = new URL(path, "http://localhost");
    expect(url.pathname).toBe("/api/v1/admin/analytics");
    const period = url.searchParams.get("period");
    if (period === "7d") await periodRefresh.promise;
    const counts =
      period === "7d"
        ? { ticketCount: 0, activeCount: 0, resolvedCount: 0, reportCount: 0, affectedUserCount: 0 }
        : summary;
    return Response.json({
      period,
      summary: counts,
      satisfaction,
      timeMetrics: {
        avgReviewTimeMs: 60000,
        avgResolutionTimeMs: 120000,
        avgTotalLeadTimeMs: 180000,
        avgAgingMs: 240000,
      },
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
  const { container } = render(
    <LiveSessionProvider>
      <AdminAnalyticsScreen />
    </LiveSessionProvider>,
  );
  expect(await screen.findByText("Breakdown charts")).toBeTruthy();
  for (const list of container.querySelectorAll("dl")) {
    const children = [...list.children];
    const groups = children.every((child) => child.tagName === "DIV")
      ? children.map((group) => [...group.children])
      : [children];
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.map((element) => element.tagName)).toEqual(["DT", "DD"]);
    }
  }
  const resolutionRate = screen.getByText("อัตราแก้ไขเสร็จสิ้น", { selector: "dt" });
  const summaryPanel = resolutionRate.closest("[aria-busy]");
  expect(summaryPanel?.getAttribute("aria-busy")).toBe("false");
  for (const [label, value] of [
    ["จำนวนเรื่องทั้งหมด", "4"],
    ["เรื่องที่เปิดอยู่", "3"],
    ["แก้ไขเสร็จแล้ว", "1"],
    ["จำนวนรายงานที่ยืนยัน", "5"],
    ["จำนวนผู้ได้รับผลกระทบ", "8"],
    ["อัตราแก้ไขเสร็จสิ้น", "25%"],
    ["เวลาตรวจสอบรายงาน", "1 นาที"],
    ["เวลาแก้ไขหลังยืนยัน", "2 นาที"],
    ["เวลารวมตั้งแต่แจ้งถึงแก้ไข", "3 นาที"],
    ["อายุเรื่องที่เปิดอยู่", "4 นาที"],
    ["ฉบับร่างที่ครบกำหนด", "2"],
    ["รายงานที่ยกเลิกและครบกำหนด", "3"],
  ]) {
    expect(screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent).toBe(value);
  }
  expect(screen.getByText("1 จาก 4 เรื่อง")).toBeTruthy();
  expect(screen.getByText("100% (1/1 ผู้ประเมิน)")).toBeTruthy();
  const performance = within(screen.getByRole("table", { name: "ผลการดำเนินงานแยกตามหน่วยงาน" }));
  expect(performance.getByText("100% (1)").dataset.label).toBe("ความพึงพอใจ");
  expect(screen.getByText("รอตรวจสอบเรื่องนาน")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("ค้นหาหน่วยงาน"), { target: { value: "Gate & Road" } });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/admin/analytics?period=all&departmentQ=Gate+%26+Road",
      expect.anything(),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "ล้างการค้นหาหน่วยงาน" }));
  await waitFor(() =>
    expect(fetch.mock.calls.at(-1)?.[0]).toBe("/api/v1/admin/analytics?period=all"),
  );
  const scrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "ช่วงเวลาที่ยืนยันเรื่อง" }), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("option", { name: "7 วันที่ผ่านมา" }));
    await waitFor(() =>
      expect(fetch.mock.calls.at(-1)?.[0]).toBe("/api/v1/admin/analytics?period=7d"),
    );
    expect(summaryPanel?.getAttribute("aria-busy")).toBe("true");
    expect(resolutionRate.nextElementSibling?.textContent).toBe("25%");
    await act(async () => periodRefresh.resolve());
    expect(await screen.findByText("0 จาก 0 เรื่อง")).toBeTruthy();
    expect(resolutionRate.nextElementSibling?.textContent).toBe("0%");
    expect(summaryPanel?.getAttribute("aria-busy")).toBe("false");
  } finally {
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
  }
  const header = within(screen.getByRole("heading", { name: "ภาพรวมระบบ" }).closest("header")!);
  await selectOption(await header.findByRole("combobox", { name: "วิทยาเขต" }), sriracha.nameTh);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "ประวัติการเปลี่ยนแปลง" }), {
    button: 0,
    ctrlKey: false,
  });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/v1\/admin\/audit-logs\?.*campusId=src/),
      expect.anything(),
    ),
  );
});
