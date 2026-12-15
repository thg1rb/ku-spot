import Link from "next/link";
import Image from "next/image";
import { Card, CardContent } from "@/components/ui/card";
import { formatThaiDateTime } from "@/lib/format";
import type { ReportPreview as Preview } from "@/lib/api/publicTickets";

export function ReportPreview({ report, username }: { report: Preview; username?: string }) {
  const image = report.thumbnailUrl;
  return (
    <Card className="min-w-0 gap-0 border border-border py-0 transition-colors hover:border-[var(--color-border-strong)]">
      <CardContent className="flex items-center gap-3 p-3">
        {image && (
          <Image
            unoptimized
            src={image}
            alt=""
            width={80}
            height={64}
            className="h-16 w-20 shrink-0 rounded-md border border-border object-cover"
          />
        )}
        <div className="min-w-0">
          <Link
            href={`/reports/${report.reportNumber}`}
            className="inline-flex min-h-11 items-center text-[15px] font-semibold leading-snug text-foreground hover:text-primary"
          >
            <span className="line-clamp-2">
              {report.aiGeneratedTitle || report.title || report.reportNumber}
            </span>
          </Link>
          {report.campusName && (
            <p className="text-xs font-medium text-muted-foreground">{report.campusName}</p>
          )}
          <p className="text-xs text-muted-foreground tabular-nums">
            {username ? `@${username} · ` : ""}
            {formatThaiDateTime(report.submittedAt)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
