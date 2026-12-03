import type { PublicMapMarker } from "@/lib/api/publicTickets";
import type { TicketStatus } from "@/types/domain";

export type PinPalette = {
  color: string;
  stroke: string;
  textColor: string;
};

const yellowPinPalette: PinPalette = {
  color: "#eab308",
  stroke: "#a16207",
  textColor: "#161b18",
};

export const ticketPinPalettes: Record<TicketStatus, PinPalette> = {
  CONFIRMED: { color: "#0284c7", stroke: "#0369a1", textColor: "#ffffff" },
  IN_PROGRESS: yellowPinPalette,
  WAITING_INFORMATION: yellowPinPalette,
  RESOLVED: { color: "#10b981", stroke: "#047857", textColor: "#ffffff" },
};

export const multiIncompletePinPalette: PinPalette = yellowPinPalette;

export type MapLocationGroup = {
  key: string;
  lat: number;
  lng: number;
  locationName: string;
  label: string;
  tickets: PublicMapMarker[];
  palette: PinPalette;
};

export function locationPinKey(lat: number, lng: number): string {
  return `${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function resolveLocationPinPalette(
  tickets: readonly { status: TicketStatus }[],
): PinPalette {
  if (tickets.length === 0) {
    return multiIncompletePinPalette;
  }
  const firstStatus = tickets[0].status;
  if (tickets.every((item) => item.status === firstStatus)) {
    return ticketPinPalettes[firstStatus];
  }
  return multiIncompletePinPalette;
}

export function groupMapMarkers(markers: readonly PublicMapMarker[]): MapLocationGroup[] {
  const groups = new Map<string, PublicMapMarker[]>();
  for (const marker of markers) {
    const key = locationPinKey(marker.lat, marker.lng);
    const list = groups.get(key);
    if (list) {
      list.push(marker);
    } else {
      groups.set(key, [marker]);
    }
  }
  return Array.from(groups, ([key, tickets]) => {
    const first = tickets[0];
    return {
      key,
      lat: first.lat,
      lng: first.lng,
      locationName: first.locationName,
      label: tickets.length === 1 ? first.title : `${first.locationName} (${tickets.length} เรื่อง)`,
      tickets,
      palette: resolveLocationPinPalette(tickets),
    };
  });
}
