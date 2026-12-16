// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DepartmentAnalyticsScreen from "@/features/department/screens/DepartmentAnalyticsScreen";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import type { DepartmentAnalytics } from "@/lib/api/analytics";

vi.mock("@/components/shared/AnalyticsCharts", () => ({
  ComparisonChart: ({ label }: { label?: string }) => <div aria-label={label ?? "กราฟประเภท"} />,
  RankingChart: ({ rows }: { rows: unknown[] }) => (
    <div aria-label={`กราฟสถานที่ ${rows.length} อันดับ`} />
  ),
  StatusChart: () => <div aria-label="กราฟสถานะ" />,
}));

// jsdom has no layout. Browser verification exercises the real charts.
vi.mock("recharts", async (load) => ({
  ...(await load<typeof import("recharts")>()),
  ResponsiveContainer: () => <div />,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ticket = {
  id: "one",
  ticketNumber: "TKT-2026-00001",
  title: "ไฟทางเดินดับ",
  status: "RESOLVED" as const,
  severity: "HIGH" as const,
  categoryName: "ไฟฟ้า",
  locationName: "อาคารเรียน",
  myDepartmentCompleted: true,
  confirmedReportCount: 3,
  affectedUserCount: 5,
  confirmedAt: "2026-11-25T10:00:00Z",
  resolvedAt: "2026-11-25T11:00:00Z",
  agingMs: null,
  resolutionTimeMs: 3600000,
};
const satisfied = { satisfiedCount: 1, dissatisfiedCount: 0, satisfactionRate: 100 };
const emptyDimension = { satisfiedCount: 0, dissatisfiedCount: 0, satisfactionRate: null };

const snapshot: DepartmentAnalytics = {
  departmentId: "facilities",
  departmentName: "กองกายภาพ",
  period: "all",
  summary: {
    ticketCount: 4,
    activeCount: 3,
    resolvedCount: 1,
    reportCount: 7,
    affectedUserCount: 12,
    pendingMyDepartmentCount: 2,
    waitingOtherDepartmentsCount: 1,
    avgResolutionTimeMs: 3600000,
  },
  timeMetrics: {
    avgResolutionTimeMs: 3600000,
    avgAgingMs: 7200000,
    avgTotalLeadTimeMs: 10800000,
    avgDepartmentCompletionTimeMs: 1800000,
  },
  satisfaction: {
    count: 1,
    satisfiedCount: 1,
    satisfactionRate: 100,
    dimensions: {
      speed: { satisfiedCount: 0, dissatisfiedCount: 1, satisfactionRate: 0 },
      overall: satisfied,
      communication: satisfied,
      quality: satisfied,
    },
    dissatisfactionReasons: [{ dimension: "speed", reasonCode: "SLOW_REVIEW", count: 1 }],
  },
  breakdowns: {
    statuses: [{ status: "RESOLVED", count: 1 }],
    severities: [{ severity: "HIGH", count: 2, activeCount: 1, resolvedCount: 1 }],
    categories: [{ id: "electric", name: "ไฟฟ้า", ticketCount: 2, reportCount: 4 }],
    locations: Array.from({ length: 8 }, (_, index) => ({
      id: String(index),
      name: `จุดที่ ${index + 1}`,
      reportCount: 8 - index,
    })),
  },
  trend: [{ bucketStart: "2026-11-01", confirmedCount: 4, resolvedCount: 1 }],
  tickets: [
    {
      ...ticket,
      id: "two",
      ticketNumber: "TKT-2026-00002",
      title: "ท่อน้ำแตก",
      status: "IN_PROGRESS",
      severity: "CRITICAL",
      categoryName: "ประปา",
      locationName: "โรงอาหาร",
      myDepartmentCompleted: true,
      confirmedReportCount: 1,
      affectedUserCount: 4,
      confirmedAt: "2026-11-28T10:00:00Z",
      resolvedAt: null,
      agingMs: 86400000,
      resolutionTimeMs: null,
    },
    {
      ...ticket,
      id: "three",
      ticketNumber: "TKT-2026-00003",
      title: "สายไฟตก",
      status: "CONFIRMED",
      myDepartmentCompleted: false,
      confirmedReportCount: 2,
      affectedUserCount: 2,
      confirmedAt: "2026-11-23T10:00:00Z",
      resolvedAt: null,
      agingMs: 432000000,
      resolutionTimeMs: null,
    },
    {
      ...ticket,
      id: "four",
      ticketNumber: "TKT-2026-00004",
      title: "พื้นชำรุด",
      status: "CONFIRMED",
      severity: "LOW",
      categoryName: "อาคาร",
      locationName: "ห้องสมุด",
      myDepartmentCompleted: false,
      confirmedReportCount: 1,
      affectedUserCount: 1,
      confirmedAt: "2026-11-26T10:00:00Z",
      resolvedAt: null,
      agingMs: 172800000,
      resolutionTimeMs: null,
    },
    ticket,
  ],
};

const empty: DepartmentAnalytics = {
  ...snapshot,
  period: "7d",
  tickets: [],
  trend: [],
  summary: {
    ticketCount: 0,
    activeCount: 0,
    resolvedCount: 0,
    reportCount: 0,
    affectedUserCount: 0,
    pendingMyDepartmentCount: 0,
    waitingOtherDepartmentsCount: 0,
    avgResolutionTimeMs: null,
  },
  timeMetrics: {
    avgResolutionTimeMs: null,
    avgAgingMs: null,
    avgTotalLeadTimeMs: null,
    avgDepartmentCompletionTimeMs: null,
  },
  satisfaction: {
    count: 0,
    satisfiedCount: 0,
    satisfactionRate: null,
    dimensions: {
      overall: emptyDimension,
      speed: emptyDimension,
      quality: emptyDimension,
      communication: emptyDimension,
    },
    dissatisfactionReasons: [],
  },
  breakdowns: { statuses: [], severities: [], categories: [], locations: [] },
};

function showAnalytics(
  load: (path: string) => Response | Promise<Response> = () => Response.json(snapshot),
) {
  const fetch = vi.fn(async (path: string) => {
    if (path.endsWith("/me")) {
      return Response.json({
        id: "staff",
        roles: ["DEPARTMENT_STAFF"],
        isActive: true,
        departmentId: "facilities",
      });
    }
    return load(path);
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <LiveSessionProvider>
      <DepartmentAnalyticsScreen />
    </LiveSessionProvider>,
  );
  return fetch;
}

it("keeps the counts distinct and displays timings, sample sizes and ranked reasons", async () => {
  showAnalytics();
  expect(await screen.findByText("กองกายภาพ")).toBeTruthy();
  const workload = within(screen.getByRole("region", { name: "ปริมาณงาน" }));
  const drilldownHint = workload.getByText("กรองและเลื่อนไปยังตารางรายการเรื่องที่รับผิดชอบด้านล่าง");
  expect(drilldownHint.id).toBe("department-workload-drilldown-hint");
  for (const label of ["เรื่องที่รับผิดชอบ", "รอหน่วยงานดำเนินการ", "รอหน่วยงานร่วม", "แก้ไขเสร็จแล้ว"]) {
    const button = workload.getByRole("button", { name: new RegExp(label) });
    expect(button.getAttribute("aria-describedby")).toBe("department-workload-drilldown-hint");
    expect(button.getAttribute("title")).toBe("กรองและไปยังตารางรายการเรื่องที่รับผิดชอบ");
  }
  for (const [label, value] of [
    ["เรื่องที่รับผิดชอบ", "4"],
    ["รอหน่วยงานดำเนินการ", "2"],
    ["รอหน่วยงานร่วม", "1"],
    ["แก้ไขเสร็จแล้ว", "1"],
    ["รายงานที่ยืนยัน", "7"],
    ["ผู้ได้รับผลกระทบ", "12"],
  ]) {
    expect(workload.getByText(label).nextElementSibling?.textContent).toBe(value);
  }
  expect(screen.getByText("อัตราปิดงานหน่วยงาน").nextElementSibling?.textContent).toContain("50%");
  expect(screen.getByText("อัตราแก้ไขเสร็จสิ้น").nextElementSibling?.textContent).toContain("25%");
  expect(screen.getByText("อายุเรื่องที่เปิดอยู่เฉลี่ย").nextElementSibling?.textContent).toContain("2 ชม.");
  expect(screen.getByText("เวลารวมตั้งแต่แจ้งถึงแก้ไข").nextElementSibling?.textContent).toContain(
    "3 ชม.",
  );
  expect(screen.getByText("เวลาปิดงานของหน่วยงานเฉลี่ย").nextElementSibling?.textContent).toContain(
    "30 นาที",
  );
  const quality = within(screen.getByRole("region", { name: "คุณภาพบริการ" }));
  expect(quality.getByText("ผู้ประเมิน 1 คน")).toBeTruthy();
  expect(quality.getAllByText("พอใจ 1 จาก 1 ผู้ประเมิน")).toHaveLength(3);
  expect(quality.getByText("พอใจ 0 จาก 1 ผู้ประเมิน")).toBeTruthy();
  expect(quality.getByText("รอตรวจสอบเรื่องนาน")).toBeTruthy();
  expect(quality.getByText("1 ครั้ง")).toBeTruthy();
});

it("switches from charts to accessible tables with all ranked locations", async () => {
  showAnalytics();
  expect(await screen.findByLabelText("กราฟสถานที่ 7 อันดับ")).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "ตาราง" }), { button: 0, ctrlKey: false });
  const locations = within(await screen.findByRole("table", { name: "สถานที่ที่พบปัญหาบ่อย" }));
  expect(locations.getAllByRole("row")).toHaveLength(9);
  expect(locations.getByText("จุดที่ 8")).toBeTruthy();
  expect(screen.getByRole("table", { name: "แนวโน้มเรื่องใหม่และการแก้ไข" })).toBeTruthy();
  expect(screen.getByRole("table", { name: "งานค้างตามความรุนแรง" })).toBeTruthy();
  expect(screen.queryByLabelText("กราฟสถานะ")).toBeNull();
});

it("drills down from workload, then combines severity, category, location, search and sorting", async () => {
  showAnalytics();
  const table = within(await screen.findByRole("table", { name: "รายการเรื่องที่รับผิดชอบ" }));
  fireEvent.click(screen.getByRole("button", { name: /รอหน่วยงานร่วม/ }));
  expect(document.activeElement?.id).toBe("department-ticket-table");
  expect(table.getAllByRole("row")).toHaveLength(2);
  expect(table.getByText("ท่อน้ำแตก")).toBeTruthy();
  expect(table.getByText("หน่วยงานปิดงานแล้ว")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("ขอบเขตงาน"), { target: { value: "all" } });
  fireEvent.change(screen.getByLabelText("ความรุนแรง"), { target: { value: "HIGH" } });
  fireEvent.change(screen.getByLabelText("ประเภท"), { target: { value: "ไฟฟ้า" } });
  fireEvent.change(screen.getByLabelText("สถานที่"), { target: { value: "อาคารเรียน" } });
  fireEvent.change(screen.getByLabelText("เรียงตาม"), { target: { value: "duration" } });
  expect(table.getAllByRole("row")).toHaveLength(3);
  expect(within(table.getAllByRole("row")[1]).getByText("สายไฟตก")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("เรียงตาม"), { target: { value: "reports" } });
  expect(within(table.getAllByRole("row")[1]).getByText("ไฟทางเดินดับ")).toBeTruthy();

  const search = screen.getByRole("searchbox", { name: "ค้นหาเรื่องในตาราง" });
  fireEvent.change(search, { target: { value: "อาคารเรียน" } });
  expect(table.getAllByRole("row")).toHaveLength(3);
  fireEvent.change(search, { target: { value: "00001" } });
  expect(table.getAllByRole("row")).toHaveLength(2);
  const row = within(table.getAllByRole("row")[1]);
  expect(row.getByRole("link", { name: "TKT-2026-00001 ไฟทางเดินดับ" }).getAttribute("href")).toBe(
    "/department/tickets/TKT-2026-00001",
  );
  expect(row.getByRole("cell", { name: "3" })).toBeTruthy();
  expect(row.getByRole("cell", { name: "5" })).toBeTruthy();
  fireEvent.change(search, { target: { value: "ไม่พบ" } });
  expect(screen.getByText("ไม่พบเรื่องที่ตรงกับตัวกรอง")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ล้างตัวกรอง" }));
  expect(screen.getByRole("link", { name: "TKT-2026-00004 พื้นชำรุด" })).toBeTruthy();
});

it("shows the initial skeleton, preserves the previous snapshot during refresh and offers an empty-state action", async () => {
  const initial = Promise.withResolvers<void>();
  const refresh = Promise.withResolvers<Response>();
  const fetch = showAnalytics((path) =>
    path.endsWith("period=7d")
      ? refresh.promise
      : initial.promise.then(() => Response.json(snapshot)),
  );
  expect(await screen.findByText("กำลังโหลดสถิติผลการดำเนินงาน…")).toBeTruthy();
  await act(async () => initial.resolve());
  const period = screen.getByLabelText("ช่วงเวลาที่ยืนยันเรื่อง");
  fireEvent.change(period, { target: { value: "7d" } });
  expect(fetch.mock.calls.at(-1)?.[0]).toBe("/api/v1/department/analytics?period=7d");
  expect(
    screen
      .getByRole("region", { name: "ปริมาณงาน" })
      .closest("[aria-busy]")
      ?.getAttribute("aria-busy"),
  ).toBe("true");
  expect(screen.getByText("ไฟทางเดินดับ")).toBeTruthy();
  await act(async () => refresh.resolve(Response.json(empty)));
  expect(await screen.findByText("ยังไม่มีการประเมิน")).toBeTruthy();
  expect(screen.getAllByText("ไม่มีข้อมูลในช่วงเวลานี้")).toHaveLength(6);
  fireEvent.click(screen.getByRole("button", { name: "ดูข้อมูลทั้งหมด" }));
  expect(await screen.findByText("ไฟทางเดินดับ")).toBeTruthy();
});

it("retries a failed request for the selected period", async () => {
  let attempts = 0;
  const fetch = showAnalytics(() =>
    attempts++ === 0
      ? Response.json(
          { error: { code: "INTERNAL_ERROR", message: "Unavailable", requestId: "dept-retry" } },
          { status: 500 },
        )
      : Response.json(snapshot),
  );
  expect(await screen.findByText("dept-retry")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
  expect(await screen.findByText("กองกายภาพ")).toBeTruthy();
  expect(fetch.mock.calls.slice(1).map(([path]) => path)).toEqual([
    "/api/v1/department/analytics?period=all",
    "/api/v1/department/analytics?period=all",
  ]);
});
