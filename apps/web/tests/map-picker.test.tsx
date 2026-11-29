// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CampusMapPicker } from "@/features/map/components/CampusMapPicker";
import type { CampusLocation, ReportLocation } from "@/types/domain";

vi.mock("@/features/map/components/CampusMap", () => ({
  CampusMap: ({ onPoint }: { onPoint: (point: { lat: number; lng: number }) => void }) => (
    <button type="button" onClick={() => onPoint({ lat: 13.8484, lng: 100.5696 })}>
      ปักหมุดใหม่บนแผนที่
    </button>
  ),
}));

afterEach(() => cleanup());

it("clears the selected dropdown location when the user pins another spot on the map", () => {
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
  const onChange = vi.fn();

  render(<CampusMapPicker locations={locations} value={current} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "ปักหมุดใหม่บนแผนที่" }));

  expect(onChange).toHaveBeenCalledWith({
    locationId: null,
    locationName: "จุดที่ปักหมุดในวิทยาเขตบางเขน",
    detailNote: "หน้าลิฟต์",
    lat: 13.8484,
    lng: 100.5696,
  });
});
