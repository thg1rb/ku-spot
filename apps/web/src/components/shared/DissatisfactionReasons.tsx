import { Badge } from "@/components/ui/badge";
import { feedbackDimensions, feedbackReasonCatalog } from "@/lib/domain/analytics";
import type { DissatisfactionReasonCount } from "@/types/domain";

export function DissatisfactionReasons({
  reasons,
  embedded = false,
}: {
  reasons: DissatisfactionReasonCount[];
  embedded?: boolean;
}) {
  const Heading = embedded ? "h3" : "h2";
  const max = Math.max(1, ...reasons.map(({ count }) => count));
  return (
    <section
      className={
        embedded
          ? "grid min-w-0 content-start"
          : "campus-panel grid min-w-0 content-start overflow-hidden"
      }
    >
      <header className="border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <Heading className="text-base leading-relaxed font-semibold">สาเหตุความไม่พอใจที่พบบ่อย</Heading>
      </header>
      <div className="min-w-0 p-4 sm:p-5">
        {reasons.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            ยังไม่มีการระบุสาเหตุความไม่พอใจ
          </p>
        ) : (
          <ul className="divide-y">
            {reasons.map((row) => (
              <li
                key={`${row.dimension}:${row.reasonCode}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-2.5 text-sm leading-relaxed"
              >
                <div className="grid min-w-0 gap-1">
                  <Badge
                    variant="outline"
                    className="w-fit max-w-full justify-self-start whitespace-normal"
                  >
                    {feedbackDimensions[row.dimension]}
                  </Badge>
                  <span>{reasonLabel(row)}</span>
                </div>
                <span className="shrink-0 font-mono tabular-nums">{row.count} ครั้ง</span>
                <div
                  aria-hidden="true"
                  className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${(row.count / max) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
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
