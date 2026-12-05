import { CheckCircle2, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { TicketStatus } from "@/types/domain";

export const completedWorkLabel = "หน่วยงานเราเสร็จสิ้นแล้ว (รอหน่วยงานอื่น)";

export function DepartmentWorkBadge({
  status,
  completed,
}: {
  status: TicketStatus;
  completed: boolean;
}) {
  if (status === "RESOLVED" || (!completed && status !== "IN_PROGRESS")) return null;

  const Icon = completed ? CheckCircle2 : Wrench;
  return (
    <Badge
      variant="outline"
      data-tone={completed ? "success" : "teal"}
      className="h-auto max-w-full whitespace-normal"
    >
      <Icon className="shrink-0" aria-hidden="true" />
      {completed ? completedWorkLabel : "กำลังดำเนินการ (หน่วยงานเรา)"}
    </Badge>
  );
}
