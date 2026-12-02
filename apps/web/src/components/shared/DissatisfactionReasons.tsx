import { Badge } from "@/components/ui/badge";
import { feedbackDimensions, feedbackReasonCatalog } from "@/lib/domain/analytics";
import type { DissatisfactionReasonCount } from "@/types/domain";

export function DissatisfactionReasons({ reasons }: { reasons: DissatisfactionReasonCount[] }) {
  return (
    <section className="campus-panel grid min-w-0 gap-3 p-4 sm:p-5">
      <h2>สาเหตุความไม่พอใจที่พบบ่อย</h2>
      {reasons.length === 0 ? (
        <p className="text-sm text-muted-foreground">ยังไม่มีการระบุสาเหตุความไม่พอใจ</p>
      ) : (
        <ul className="divide-y">
          {reasons.map((row) => (
            <li
              key={`${row.dimension}:${row.reasonCode}`}
              className="flex items-start justify-between gap-3 py-2 text-sm"
            >
              <div className="grid gap-1">
                <Badge variant="outline" className="whitespace-normal">
                  {feedbackDimensions[row.dimension]}
                </Badge>
                <span>{reasonLabel(row)}</span>
              </div>
              <span className="shrink-0 tabular-nums">{row.count} ครั้ง</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function reasonLabel(row: DissatisfactionReasonCount) {
  switch (row.dimension) {
    case "speed":
      return feedbackReasonCatalog.speed[row.reasonCode];
    case "quality":
      return feedbackReasonCatalog.quality[row.reasonCode];
    case "communication":
      return feedbackReasonCatalog.communication[row.reasonCode];
  }
}
