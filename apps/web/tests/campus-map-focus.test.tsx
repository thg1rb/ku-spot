// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import LeafletCanvas from "@/features/map/components/LeafletCanvas";
import { TicketLocationPanel } from "@/features/tickets/components/TicketLocationPanel";
import { ReportEvidenceDossier } from "@/features/reviewer/components/ReviewDecisionPrimitives";
import { sriracha } from "./campus-fixtures";

const layers = vi.hoisted(() => ({
  polygon: vi.fn(),
  rectangle: vi.fn(),
  canvas: vi.fn(),
  campus: vi.fn(),
}));
vi.mock("react-leaflet", () => ({
  MapContainer: (props: { children: ReactNode }) => {
    layers.canvas(props);
    return props.children;
  },
  Pane: ({ children }: { children: ReactNode }) => children,
  Polygon: (props: unknown) => {
    layers.polygon(props);
    return null;
  },
  Rectangle: (props: unknown) => {
    layers.rectangle(props);
    return null;
  },
  TileLayer: () => null,
  CircleMarker: () => null,
  Tooltip: () => null,
  useMap: () => ({ getContainer: () => document.createElement("div"), panTo: vi.fn() }),
  useMapEvents: vi.fn(),
}));
vi.mock("@/features/map/components/CampusMap", () => ({
  CampusMap: (props: unknown) => {
    layers.campus(props);
    return null;
  },
}));
vi.mock("@/lib/api/masterdata", () => ({
  getPublicMasterData: async () => ({ campuses: [{ ...sriracha, isActive: false }] }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const point = { lat: sriracha.centerLat, lng: sriracha.centerLng };

it("adds a non-interactive campus cutout and boundary using the selected campus", () => {
  render(<LeafletCanvas campus={sriracha} point={point} pins={[]} onOffline={vi.fn()} />);
  expect(layers.canvas).toHaveBeenCalledWith(expect.objectContaining({ maxBoundsViscosity: 0.9 }));
  expect(layers.polygon).toHaveBeenCalledWith(
    expect.objectContaining({
      interactive: false,
      positions: [
        [
          [-90, -180],
          [-90, 180],
          [90, 180],
          [90, -180],
        ],
        [
          [13.11, 100.91],
          [13.13, 100.91],
          [13.13, 100.93],
          [13.11, 100.93],
        ],
      ],
    }),
  );
  expect(layers.rectangle).toHaveBeenCalledWith(
    expect.objectContaining({
      interactive: false,
      bounds: [
        [13.11, 100.91],
        [13.13, 100.93],
      ],
    }),
  );
});

it("resolves the incident campus even when inactive for ticket and reviewer evidence maps", async () => {
  render(
    <>
      <TicketLocationPanel
        campusId={sriracha.id}
        position={point}
        locationText="Gate"
        summary="Issue"
      />
      <ReportEvidenceDossier
        campusId={sriracha.id}
        title="Issue"
        description="Gate"
        images={[]}
        location={{ ...point, locationName: "Gate" }}
      />
    </>,
  );
  expect(screen.getAllByRole("status")).toHaveLength(2);
  await vi.waitFor(() => expect(layers.campus).toHaveBeenCalledTimes(2));
  for (const [props] of layers.campus.mock.calls) {
    expect(props).toMatchObject({ campus: { id: sriracha.id, isActive: false }, point });
  }
});
