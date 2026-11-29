"use client";

import { MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useState } from "react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Choice, namedOptions } from "@/components/shared/Controls";
import { CampusMap } from "./CampusMap";
import { inCampus } from "@/lib/domain/validation";
import type { CampusLocation, ReportLocation } from "@/types/domain";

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
  locations,
  value,
  onChange,
  error,
}: {
  locations: CampusLocation[];
  value: ReportLocation | null;
  onChange: (value: ReportLocation) => void;
  error?: string;
}) {
  const [query, setQuery] = useState("");
  const options = locations.filter(
    (item) => (item.isActive && item.name.includes(query.trim())) || item.id === value?.locationId,
  );
  const label = value?.locationName ?? "";
  function pick(point: { lat: number; lng: number }) {
    const nearest = nearestActiveLocation(point, locations);
    onChange({
      locationId: nearest ? nearest.id : null,
      locationName: nearest ? nearest.name : PIN_PLACEHOLDER_NAME,
      detailNote: value?.detailNote,
      lat: point.lat,
      lng: point.lng,
    });
  }
  return (
    <div className="grid gap-3">
      <Field>
        <FieldLabel htmlFor="campus-search">ค้นหาสถานที่ในวิทยาเขต</FieldLabel>
        <Input
          type="search"
          id="campus-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>
      <Choice
        label="สถานที่เกิดเหตุ"
        options={namedOptions(options)}
        value={value?.locationId ?? ""}
        onChange={(id) => {
          const item = locations.find((location) => location.id === id);
          if (item)
            onChange({
              locationId: id,
              locationName: item.name,
              lat: item.lat,
              lng: item.lng,
              detailNote: value?.detailNote,
            });
        }}
        error={error}
      />
      <CampusMap point={value && inCampus(value) ? value : undefined} onPoint={pick} />
      <Field>
        <FieldLabel htmlFor="place-note">จุดสังเกต ห้อง หรือชั้น (ถ้ามี)</FieldLabel>
        <Input
          id="place-note"
          value={value?.detailNote ?? ""}
          onChange={(event) =>
            onChange({
              locationId: value?.locationId ?? null,
              locationName: label,
              lat: value?.lat ?? 0,
              lng: value?.lng ?? 0,
              detailNote: event.target.value,
            })
          }
        />
        <FieldDescription aria-live="polite">
          {value && inCampus(value) ? (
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
        </FieldDescription>
      </Field>
    </div>
  );
}
