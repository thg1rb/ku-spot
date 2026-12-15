"use client";

import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";

export function CampusHistoryFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { result } = useApiResource(getPublicMasterData);
  const campuses = result.status === "ready" ? result.value.campuses : undefined;
  if (!campuses?.length) return null;
  return (
    <label className="grid max-w-sm gap-1 text-sm font-medium">
      วิทยาเขต
      <select
        className="min-h-11 rounded-md border bg-background px-3"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">ทุกวิทยาเขต</option>
        {campuses.map((campus) => (
          <option key={campus.id} value={campus.id}>
            {campus.nameTh}
          </option>
        ))}
      </select>
    </label>
  );
}
