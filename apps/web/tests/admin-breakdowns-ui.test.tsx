// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AdminBreakdowns } from "@/features/admin/components/AdminBreakdowns";

afterEach(cleanup);

const breakdowns = {
  statuses: [{ id: "CONFIRMED", label: "ยืนยันแล้ว", count: 3 }],
  categories: [{ id: "lighting", label: "ไฟส่องสว่าง", count: 3, reports: 6 }],
  severities: [{ id: "HIGH", label: "สูง", count: 3 }],
  locations: [{ id: "gate", label: "ประตูหลัก", count: 6 }],
};

function selectView(name: "กราฟ" | "ตาราง") {
  const tab = screen.getByRole("tab", { name });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  expect(tab.getAttribute("aria-selected")).toBe("true");
}

it("switches between charts and accessible, compact breakdown tables", async () => {
  const { container } = render(<AdminBreakdowns {...breakdowns} />);
  const categoryTitle = "เรื่องและรายงานแยกตามประเภท";
  const categoryChartLabel = "เปรียบเทียบจำนวนเรื่องและจำนวนรายงานตามประเภท";
  expect(await screen.findByRole("application", { name: categoryChartLabel })).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();

  selectView("ตาราง");
  const scrollRegion = screen.getByRole("region", { name: `เลื่อนตาราง${categoryTitle}` });
  expect(scrollRegion.tabIndex).toBe(0);
  scrollRegion.focus();
  expect(document.activeElement).toBe(scrollRegion);
  expect(scrollRegion.parentElement?.tagName).toBe("SECTION");

  const table = within(within(scrollRegion).getByRole("table", { name: categoryTitle }));
  const [group, tickets, reports] = table.getAllByRole("cell");
  expect([group, tickets, reports].map((cell) => cell.dataset.label)).toEqual([
    "กลุ่ม",
    "จำนวนเรื่อง",
    "จำนวนรายงาน",
  ]);
  expect(group.textContent).toBe("ไฟส่องสว่าง");
  expect(group.classList.contains("md:text-right")).toBe(false);
  for (const [cell, count] of [
    [tickets, "3"],
    [reports, "6"],
  ] as const) {
    expect(cell.textContent).toBe(count);
    expect(cell.classList.contains("md:text-right")).toBe(true);
    expect(cell.classList.contains("tabular-nums")).toBe(true);
  }
  expect(container.querySelector('[data-slot="chart"]')).toBeNull();

  selectView("กราฟ");
  expect(await screen.findByRole("application", { name: categoryChartLabel })).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});

it("shows the top-seven subtitle only when chart mode omits active locations", () => {
  const locations = Array.from({ length: 9 }, (_, index) => ({
    id: `location-${index + 1}`,
    label: `สถานที่ ${index + 1}`,
    count: Math.max(7 - index, 0),
  }));
  const { rerender } = render(<AdminBreakdowns {...breakdowns} locations={locations} />);
  expect(screen.queryByText("7 อันดับสูงสุด")).toBeNull();

  const withEightActive = locations.map((row, index) => (index === 7 ? { ...row, count: 1 } : row));
  rerender(<AdminBreakdowns {...breakdowns} locations={withEightActive} />);
  expect(screen.getByText("7 อันดับสูงสุด")).toBeTruthy();

  selectView("ตาราง");
  expect(screen.queryByText("7 อันดับสูงสุด")).toBeNull();
  const table = within(screen.getByRole("table", { name: "รายงานแยกตามสถานที่" }));
  expect(table.getAllByRole("row")).toHaveLength(locations.length + 1);
  expect(table.getByRole("cell", { name: "สถานที่ 8" })).toBeTruthy();
  expect(table.getByRole("cell", { name: "สถานที่ 9" })).toBeTruthy();
});

it("renders empty states in both views when all counts are zero", () => {
  const zero = [{ id: "zero", label: "ไม่มีรายการ", count: 0, reports: 0 }];
  render(<AdminBreakdowns statuses={zero} categories={zero} severities={zero} locations={zero} />);
  expect(screen.getAllByText("ไม่มีข้อมูลในช่วงเวลานี้")).toHaveLength(4);
  expect(screen.queryByRole("application")).toBeNull();
  selectView("ตาราง");
  expect(screen.getAllByText("ไม่มีข้อมูลในช่วงเวลานี้")).toHaveLength(4);
  expect(screen.queryByRole("table")).toBeNull();
});
