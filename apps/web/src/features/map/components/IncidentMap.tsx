"use client";

import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import { ErrorNotice } from "@/components/shared/Controls";
import { Skeleton } from "@/components/ui/skeleton";
import { inCampus } from "@/lib/domain/validation";
import { CampusMap } from "./CampusMap";

export function IncidentMap({
  campusId,
  point,
}: {
  campusId?: string;
  point: { lat: number; lng: number };
}) {
  const { result, reload } = useApiResource(getPublicMasterData, Boolean(campusId));
  if (!campusId) {
    if (inCampus(point)) return <CampusMap point={point} />;
    return <ErrorNotice message="ไม่พบขอบเขตวิทยาเขตสำหรับพิกัดนี้" />;
  }
  if (result.status === "loading")
    return (
      <div role="status">
        <span className="sr-only">กำลังโหลดแผนที่วิทยาเขต…</span>
        <Skeleton className="h-64 sm:h-80" />
      </div>
    );
  if (result.status === "error") {
    return (
      <div className="grid justify-items-start gap-2">
        <ErrorNotice message="โหลดขอบเขตวิทยาเขตไม่ได้" />
        <button type="button" className="min-h-11 text-sm text-primary underline" onClick={reload}>
          ลองโหลดแผนที่อีกครั้ง
        </button>
      </div>
    );
  }
  const campus =
    result.status === "ready"
      ? result.value.campuses?.find((item) => item.id === campusId)
      : undefined;
  return campus ? (
    <CampusMap campus={campus} point={point} />
  ) : (
    <ErrorNotice message="ไม่พบขอบเขตวิทยาเขตสำหรับพิกัดนี้" />
  );
}
