import { describe, expect, it } from "vitest";
import {
  groupMapMarkers,
  multiIncompletePinPalette,
  resolveLocationPinPalette,
  ticketPinPalettes,
} from "@/features/map/mapMarkers";
import type { PublicMapMarker } from "@/lib/api/publicTickets";
import type { TicketStatus } from "@/types/domain";

function makeMarker(
  overrides: Partial<PublicMapMarker> & { status: TicketStatus },
): PublicMapMarker {
  return {
    id: overrides.id ?? "id-1",
    ticketNumber: overrides.ticketNumber ?? "TKT-2026-00001",
    title: overrides.title ?? "Issue",
    severity: "MEDIUM",
    categoryId: "cat-1",
    categoryName: "Electrical",
    reportCount: 1,
    affectedCount: 0,
    thumbnailUrl: null,
    confirmedAt: "2026-11-29T08:00:00Z",
    lat: 13.847,
    lng: 100.571,
    locationName: "Building 1",
    ...overrides,
  };
}

describe("resolveLocationPinPalette", () => {
  it("maps each single-ticket status to its status color", () => {
    expect(resolveLocationPinPalette([{ status: "CONFIRMED" }])).toEqual(
      ticketPinPalettes.CONFIRMED,
    );
    expect(resolveLocationPinPalette([{ status: "IN_PROGRESS" }])).toEqual(
      ticketPinPalettes.IN_PROGRESS,
    );
    expect(resolveLocationPinPalette([{ status: "WAITING_INFORMATION" }])).toEqual(
      ticketPinPalettes.IN_PROGRESS,
    );
    expect(resolveLocationPinPalette([{ status: "RESOLVED" }])).toEqual(ticketPinPalettes.RESOLVED);
  });

  it("uses the shared status color when every ticket matches, and yellow when statuses are mixed", () => {
    expect(resolveLocationPinPalette([{ status: "RESOLVED" }, { status: "RESOLVED" }])).toEqual(
      ticketPinPalettes.RESOLVED,
    );

    expect(resolveLocationPinPalette([{ status: "CONFIRMED" }, { status: "CONFIRMED" }])).toEqual(
      ticketPinPalettes.CONFIRMED,
    );

    expect(
      resolveLocationPinPalette([
        { status: "WAITING_INFORMATION" },
        { status: "WAITING_INFORMATION" },
      ]),
    ).toEqual(ticketPinPalettes.IN_PROGRESS);

    expect(resolveLocationPinPalette([{ status: "RESOLVED" }, { status: "CONFIRMED" }])).toEqual(
      multiIncompletePinPalette,
    );

    expect(
      resolveLocationPinPalette([{ status: "CONFIRMED" }, { status: "WAITING_INFORMATION" }]),
    ).toEqual(multiIncompletePinPalette);

    expect(
      resolveLocationPinPalette([{ status: "WAITING_INFORMATION" }, { status: "RESOLVED" }]),
    ).toEqual(multiIncompletePinPalette);
  });
});

describe("groupMapMarkers", () => {
  it("groups markers at the same coordinates and keeps separate coordinates distinct", () => {
    const groups = groupMapMarkers([
      makeMarker({
        id: "1",
        ticketNumber: "TKT-2026-00001",
        status: "CONFIRMED",
        lat: 13.847187,
        lng: 100.571153,
        locationName: "ศร.1",
      }),
      makeMarker({
        id: "2",
        ticketNumber: "TKT-2026-00002",
        status: "RESOLVED",
        lat: 13.847187,
        lng: 100.571153,
        locationName: "ศร.1",
      }),
      makeMarker({
        id: "3",
        ticketNumber: "TKT-2026-00003",
        status: "RESOLVED",
        lat: 13.847654,
        lng: 100.571816,
        locationName: "หอสมุด",
      }),
      makeMarker({
        id: "4",
        ticketNumber: "TKT-2026-00004",
        status: "RESOLVED",
        lat: 13.847654,
        lng: 100.571816,
        locationName: "หอสมุด",
      }),
      makeMarker({
        id: "5",
        ticketNumber: "TKT-2026-00005",
        title: "Lamp",
        status: "WAITING_INFORMATION",
        lat: 13.848,
        lng: 100.572,
        locationName: "Gate",
      }),
    ]);

    expect(groups).toHaveLength(3);
    expect(groups[0].label).toBe("ศร.1 (2 เรื่อง)");
    expect(groups[0].palette).toEqual(multiIncompletePinPalette);
    expect(groups[1].label).toBe("หอสมุด (2 เรื่อง)");
    expect(groups[1].palette).toEqual(ticketPinPalettes.RESOLVED);
    expect(groups[2].label).toBe("Lamp");
    expect(groups[2].palette).toEqual(ticketPinPalettes.WAITING_INFORMATION);
  });
});

function relativeLuminance(hex: string): number {
  const channels = hex
    .replace("#", "")
    .match(/.{2}/g)!
    .map((part) => {
      const value = Number.parseInt(part, 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (lighter + 0.05) / (darker + 0.05);
}

describe("pin palette contrast", () => {
  it("meets WCAG AA normal-text contrast (>= 4.5:1) for every pin palette", () => {
    for (const palette of [...Object.values(ticketPinPalettes), multiIncompletePinPalette]) {
      expect(contrastRatio(palette.textColor, palette.color)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
