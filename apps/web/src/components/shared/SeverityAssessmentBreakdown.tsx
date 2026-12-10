import { Badge } from "@/components/ui/badge";
import { severityDimensions, type SeverityDetails } from "@/lib/domain/severity";
import type { Severity } from "@/types/domain";
import { SeverityBadge } from "./Badges";

export function SeverityResult({ level, details }: { level: Severity; details: SeverityDetails }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SeverityBadge level={level} />
      <span className="text-xs text-muted-foreground tabular-nums">
        คะแนนความเสี่ยง {details.riskScore.toFixed(2)}/3.00
      </span>
      {details.safetyOverrideTriggered && (
        <Badge variant="outline" data-tone="warning" className="h-auto whitespace-normal">
          ยกระดับเป็นวิกฤตอัตโนมัติจากความเสี่ยงด้านความปลอดภัยสูงสุด
        </Badge>
      )}
    </div>
  );
}

export function SeverityAssessmentBreakdown({
  level,
  details,
}: {
  level: Severity;
  details: SeverityDetails;
}) {
  return (
    <div className="grid min-w-0 gap-2 text-sm">
      <SeverityResult level={level} details={details} />
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {severityDimensions.map(({ key, title, labels }) => (
          <div key={key} className="rounded-md bg-muted/45 px-2.5 py-1.5">
            <dt className="text-xs text-muted-foreground">{title}</dt>
            <dd className="font-medium">{labels[details.factors[key]]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
