"use client";

import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import type { Campus } from "@/types/domain";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Choice, ErrorNotice } from "./Controls";

export function CampusChoice({
  campuses,
  value,
  onChange,
  label = "วิทยาเขต",
  allLabel = "ทุกวิทยาเขต",
}: {
  campuses: Campus[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  allLabel?: string | false;
}) {
  if (!campuses.length) return null;
  return (
    <Choice
      label={label}
      value={value || (allLabel ? "all" : "")}
      onChange={(id) => onChange(id === "all" ? "" : id)}
      options={[
        ...(allLabel ? [{ value: "all", label: allLabel }] : []),
        ...campuses.map(({ id, nameTh }) => ({ value: id, label: nameTh })),
      ]}
    />
  );
}

export function CampusHistoryChoice({
  value,
  onChange,
  assignedIds,
}: {
  value: string;
  onChange: (value: string) => void;
  assignedIds?: string[];
}) {
  const enabled = !assignedIds || assignedIds.length >= 2;
  const { result, reload } = useApiResource(getPublicMasterData, enabled);
  if (!enabled) return null;
  if (result.status === "loading") return <Skeleton className="h-11 w-full" />;
  if (result.status === "error") {
    return (
      <div className="grid gap-2">
        <ErrorNotice message="โหลดรายชื่อวิทยาเขตไม่ได้" />
        <Button type="button" variant="outline" onClick={reload}>
          ลองอีกครั้ง
        </Button>
      </div>
    );
  }
  if (result.status !== "ready") return null;
  const campuses = (result.value.campuses ?? []).filter(
    ({ id }) => !assignedIds || assignedIds.includes(id),
  );
  return (
    <CampusChoice
      campuses={campuses}
      value={value}
      onChange={onChange}
      label={assignedIds ? "วิทยาเขตที่ตรวจสอบ" : undefined}
      allLabel={assignedIds ? "ทุกวิทยาเขตที่ได้รับมอบหมาย" : undefined}
    />
  );
}
