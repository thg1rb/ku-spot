"use client";

import { MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Choice, namedOptions } from "@/components/shared/Controls";
import { CampusMap } from "./CampusMap";
import { inCampus } from "@/lib/domain/validation";
import type { Campus, CampusLocation, ReportLocation } from "@/types/domain";

const PIN_PLACEHOLDER_NAME = "จุดที่ปักหมุดในวิทยาเขตบางเขน";
const EXACT_LOCATION_RADIUS_METERS = 35;

function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const earthRadius = 6_371_000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((aLat * Math.PI) / 180) *
      Math.cos((bLat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * earthRadius * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function nearestActiveLocation(
  point: { lat: number; lng: number },
  locations: CampusLocation[],
): CampusLocation | null {
  let best: CampusLocation | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const item of locations) {
    if (!item.isActive) continue;
    const distance = haversineMeters(point.lat, point.lng, item.lat, item.lng);
    if (distance <= EXACT_LOCATION_RADIUS_METERS && distance < bestDistance) {
      best = item;
      bestDistance = distance;
    }
  }
  return best;
}

export function CampusMapPicker({
  campus,
  locations,
  value,
  onChange,
  error,
}: {
  campus?: Campus;
  locations: CampusLocation[];
  value: ReportLocation | null;
  onChange: (value: ReportLocation) => void;
  error?: string;
}) {
  const options = namedOptions(
    locations.filter((item) => item.isActive || item.id === value?.locationId),
  );
  if (value?.locationId && !options.some((option) => option.value === value.locationId)) {
    options.push({ value: value.locationId, label: value.locationName });
  }

  function pick(point: { lat: number; lng: number }) {
    const nearest = nearestActiveLocation(point, locations);
    onChange({
      locationId: nearest ? nearest.id : null,
      locationName: nearest?.name ?? (campus ? `จุดที่ปักหมุดใน${campus.nameTh}` : PIN_PLACEHOLDER_NAME),
      lat: point.lat,
      lng: point.lng,
    });
  }
  return (
    <div className="grid gap-3">
      <Choice
        label="สถานที่เกิดเหตุ"
        searchable
        searchPlaceholder="ค้นหาชื่ออาคารหรือสถานที่ในวิทยาเขต…"
        options={options}
        value={value?.locationId ?? ""}
        onChange={(id) => {
          const item = locations.find((location) => location.id === id);
          if (item)
            onChange({
              locationId: id,
              locationName: item.name,
              lat: item.lat,
              lng: item.lng,
            });
        }}
        error={error}
      />
      <CampusMap
        campus={campus}
        point={value && inCampus(value, campus) ? value : undefined}
        onPoint={pick}
      />
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {value && inCampus(value, campus) ? (
          <Badge
            variant="outline"
            data-tone="success"
            className="max-w-full whitespace-normal tabular-nums"
          >
            <MapPin aria-hidden="true" /> พิกัด {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
          </Badge>
        ) : (
          "เลือกสถานที่หรือปักหมุดในแผนที่"
        )}
      </p>
    </div>
  );
}
