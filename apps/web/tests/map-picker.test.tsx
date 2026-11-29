// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CampusMapPicker } from "@/features/map/components/CampusMapPicker";
import type { CampusLocation, ReportLocation } from "@/types/domain";

vi.mock("@/features/map/components/CampusMap", () => ({
  CampusMap: ({ onPoint }: { onPoint: (point: { lat: number; lng: number }) => void }) => (
    <div>
      <button type="button" onClick={() => onPoint({ lat: 13.8477, lng: 100.5696 })}>
        ขยับหมุดใกล้เคียงอาคารเดิม
      </button>
      <button type="button" onClick={() => onPoint({ lat: 13.8484, lng: 100.5696 })}>
        ปักหมุดใหม่ไกลจากอาคารเดิม
      </button>
    </div>
  ),
}));

afterEach(() => cleanup());

const locations: CampusLocation[] = [
  {
    id: "loc-1",
    name: "อาคารศูนย์เรียนรวม 3 (ศร.3)",
    type: "BUILDING",
    lat: 13.8476,
    lng: 100.5696,
    isActive: true,
  },
];

const current: ReportLocation = {
  locationId: "loc-1",
  locationName: "อาคารศูนย์เรียนรวม 3 (ศร.3)",
  detailNote: "หน้าลิฟต์",
  lat: 13.8476,
  lng: 100.5696,
};

it("preserves/snaps the nearest active campus location when pinning within 35m", () => {
  const onChange = vi.fn();

  render(<CampusMapPicker locations={locations} value={current} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "ขยับหมุดใกล้เคียงอาคารเดิม" }));

  expect(onChange).toHaveBeenCalledWith({
    locationId: "loc-1",
    locationName: "อาคารศูนย์เรียนรวม 3 (ศร.3)",
    detailNote: "หน้าลิฟต์",
    lat: 13.8477,
    lng: 100.5696,
  });
});

it("clears the selected dropdown location when pinning more than 35m away", () => {
  const onChange = vi.fn();

  render(<CampusMapPicker locations={locations} value={current} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "ปักหมุดใหม่ไกลจากอาคารเดิม" }));

  expect(onChange).toHaveBeenCalledWith({
    locationId: null,
    locationName: "จุดที่ปักหมุดในวิทยาเขตบางเขน",
    detailNote: "หน้าลิฟต์",
    lat: 13.8484,
    lng: 100.5696,
  });
});
