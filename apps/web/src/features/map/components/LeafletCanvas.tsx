"use client";

import { useEffect } from "react";
import {
  CircleMarker,
  MapContainer,
  Pane,
  Polygon,
  Rectangle,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { boundsForCampus } from "@/lib/domain/validation";
import type { CanvasProps } from "./CampusMap";

function Interaction({ point, onPoint }: Pick<CanvasProps, "point" | "onPoint">) {
  const map = useMap();
  useEffect(() => {
    if (point) map.panTo(point, { animate: false });
  }, [map, point]);
  useEffect(() => {
    const controls = map.getContainer();
    for (const [selector, label] of [
      [".leaflet-control-zoom-in", "ขยายแผนที่"],
      [".leaflet-control-zoom-out", "ย่อแผนที่"],
    ]) {
      const button = controls.querySelector(selector);
      button?.setAttribute("aria-label", label);
      button?.setAttribute("title", label);
    }
  }, [map]);
  useMapEvents({ click: (event) => onPoint?.(event.latlng) });
  return null;
}

export default function LeafletCanvas({
  campus,
  pins,
  point,
  onPoint,
  onSelect,
  onOffline,
}: CanvasProps) {
  const { south, north, west, east } = boundsForCampus(campus);
  const bounds: [[number, number], [number, number]] = [
    [south, west],
    [north, east],
  ];
  const center = { lat: campus?.centerLat ?? 13.8476, lng: campus?.centerLng ?? 100.5696 };
  const zoom = campus?.defaultZoom ?? 16;
  return (
    <MapContainer
      center={point ?? center}
      zoom={zoom}
      minZoom={Math.max(1, zoom - 2)}
      maxBounds={bounds}
      maxBoundsViscosity={0.9}
      maxZoom={22}
      scrollWheelZoom={false}
      attributionControl={false}
      className="h-full w-full"
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxNativeZoom={19}
        maxZoom={22}
        eventHandlers={{ tileerror: onOffline }}
      />
      <Pane name="campus-focus" style={{ zIndex: 350, pointerEvents: "none" }}>
        <Polygon
          positions={[
            [
              [-90, -180],
              [-90, 180],
              [90, 180],
              [90, -180],
            ],
            [
              [south, west],
              [north, west],
              [north, east],
              [south, east],
            ],
          ]}
          interactive={false}
          pathOptions={{
            stroke: false,
            fillColor: "#334155",
            fillOpacity: 0.42,
            fillRule: "evenodd",
          }}
        />
        <Rectangle
          bounds={bounds}
          interactive={false}
          pathOptions={{ color: "var(--color-brand)", weight: 2, fill: false }}
        />
      </Pane>
      <Interaction point={point} onPoint={onPoint} />
      {pins.map((pin) => (
        <CircleMarker
          key={pin.id}
          center={pin}
          radius={(pin.count ?? 1) > 1 ? 10 : 8}
          pathOptions={{
            color: pin.stroke ?? pin.color ?? "var(--color-brand)",
            weight: pin.selected ? 3 : 2,
            fillColor: pin.color ?? "var(--color-brand)",
            fillOpacity: 0.9,
          }}
          eventHandlers={{ click: () => onSelect?.(pin.id) }}
        >
          <Tooltip>{pin.label}</Tooltip>
        </CircleMarker>
      ))}
      {point && (
        <CircleMarker
          center={point}
          radius={9}
          pathOptions={{
            color: "var(--color-brand)",
            fillColor: "var(--color-brand)",
            fillOpacity: 0.85,
          }}
        />
      )}
    </MapContainer>
  );
}
