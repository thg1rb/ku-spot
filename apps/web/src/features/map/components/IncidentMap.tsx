"use client";

import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import { CampusMap } from "./CampusMap";

export function IncidentMap({
  campusId,
  point,
}: {
  campusId?: string;
  point: { lat: number; lng: number };
}) {
  const { result, reload } = useApiResource(getPublicMasterData, Boolean(campusId));
  if (!campusId) return <CampusMap point={point} />;
  if (result.status === "loading") return <p role="status">กำลังโหลดแผนที่วิทยาเขต…</p>;
  if (result.status === "error") {
    return (
      <button className="min-h-11 text-sm text-primary underline" onClick={reload}>
        ลองโหลดแผนที่อีกครั้ง
      </button>
    );
  }
  const campus =
    result.status === "ready"
      ? result.value.campuses?.find((item) => item.id === campusId)
      : undefined;
  return campus ? <CampusMap campus={campus} point={point} /> : null;
}
