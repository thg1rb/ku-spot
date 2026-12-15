import { Choice } from "@/components/shared/Controls";
import type { Campus } from "@/types/domain";

export function MasterCampusFilter({
  global,
  campuses,
  campusId,
  setCampusId,
}: {
  global: boolean;
  campuses: Campus[];
  campusId: string;
  setCampusId: (id: string) => void;
}) {
  if (!global || !campuses.length) return null;
  return (
    <Choice
      label="วิทยาเขต"
      value={campusId || "all"}
      onChange={(id) => setCampusId(id === "all" ? "" : id)}
      options={[
        { value: "all", label: "ทุกวิทยาเขต" },
        ...campuses.map((campus) => ({ value: campus.id, label: campus.nameTh })),
      ]}
    />
  );
}
