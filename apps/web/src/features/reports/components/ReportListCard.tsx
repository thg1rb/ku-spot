import type { ReactNode } from "react";
import Image from "next/image";
import { Clock, ImageIcon, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { ReportStatusBadge } from "@/components/shared/Badges";
import { formatThaiDateTime } from "@/lib/format";
import type { AIAnalysisRun, Report } from "@/types/domain";

export function AnalysisBadge({
  run,
  candidateNumber,
}: {
  run?: AIAnalysisRun;
  candidateNumber?: string;
}) {
  if (!run || run.status === "PENDING")
    return (
      <Badge variant="outline" data-tone="neutral">
        รอผลวิเคราะห์
      </Badge>
    );
  if (run.status === "FAILED")
    return (
      <Badge variant="outline" data-tone="warning">
        AI จำลองวิเคราะห์ไม่สำเร็จ
      </Badge>
    );
  return (
    <Badge variant="outline" data-tone="info" className="max-w-full whitespace-normal">
      AI {run.categoryConfidence !== null && `${run.categoryConfidence}% · `}
      {candidateNumber ?? (run.matchDecision === "MATCHED" ? "พบเรื่องที่คล้ายกัน" : "เสนอเปิดเรื่องใหม่")}
    </Badge>
  );
}

type ListReport = Pick<
  Report,
  | "reportNumber"
  | "status"
  | "images"
  | "version"
  | "location"
  | "submittedAt"
  | "updatedAt"
  | "title"
  | "aiGeneratedTitle"
  | "description"
>;

const statusBorderAccent: Record<Report["status"], string> = {
  CONFIRMED: "border-l-4 border-l-[var(--color-success)]",
  PENDING_REVIEW: "border-l-4 border-l-[var(--color-warning)]",
  DRAFT: "border-l-4 border-l-[var(--color-border-strong)]",
  REJECTED: "border-l-4 border-l-[var(--color-danger)]",
  CANCELLED: "border-l-4 border-l-border opacity-85",
};

export function ReportListCard({
  report,
  username,
  submitted = false,
  statusAccent = false,
  badges,
  aside,
  children,
}: {
  report: ListReport;
  username?: string;
  submitted?: boolean;
  statusAccent?: boolean;
  badges?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const photo = report.images[0];
  const showVersion = report.status === "PENDING_REVIEW";
  const displayTitle = reportListTitle(report, submitted);
  const previewDescription =
    report.description && report.description !== displayTitle ? report.description : null;
  return (
    <li
      className={cn(
        "campus-panel campus-result grid min-w-0 gap-4 p-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-4 lg:grid-cols-[11rem_minmax(0,1fr)]",
        aside && "lg:grid-cols-[10rem_minmax(0,1fr)_auto] lg:items-center",
        statusAccent && statusBorderAccent[report.status],
      )}
    >
      <div className="relative grid aspect-[16/9] w-full place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground sm:aspect-[4/3]">
        {photo ? (
          <Image
            unoptimized
            src={photo.url}
            alt={photo.alt}
            fill
            sizes="(min-width: 1024px) 176px, (min-width: 640px) 144px, 100vw"
            className="object-cover"
          />
        ) : (
          <ImageIcon size={22} className="text-muted-foreground/40" aria-hidden="true" />
        )}
      </div>
      <div className="grid min-w-0 content-start gap-2 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground tabular-nums">
            {report.reportNumber || "ฉบับร่าง"}
          </span>
          {username && (
            <span className="text-xs font-medium text-muted-foreground" translate="no">
              @{username}
            </span>
          )}
          <ReportStatusBadge status={report.status} />
        </div>
        <h2 className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground">
          {displayTitle}
        </h2>
        {previewDescription && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{previewDescription}</p>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {report.location && (
            <span className="inline-flex items-start gap-1.5">
              <MapPin className="mt-0.5 shrink-0" size={14} aria-hidden="true" />
              {report.location.locationName}
            </span>
          )}
          <span className="inline-flex items-start gap-1.5">
            <Clock className="mt-0.5 shrink-0" size={14} aria-hidden="true" />
            <span>
              {submitted ? "ส่งเมื่อ" : "อัปเดต"}{" "}
              {formatThaiDateTime(submitted ? report.submittedAt : report.updatedAt)}
              {showVersion && ` · เวอร์ชัน ${report.version}`}
            </span>
          </span>
        </div>
        {badges && <div className="flex min-w-0 flex-wrap gap-2">{badges}</div>}
        {children}
      </div>
      {aside && <div className="flex shrink-0 items-center lg:justify-end">{aside}</div>}
    </li>
  );
}

export function reportListTitle(report: ListReport, reviewer = false) {
  return (
    ((reviewer || report.status === "CONFIRMED") && report.aiGeneratedTitle) ||
    report.title ||
    report.description ||
    "รายงานยังไม่มีหัวข้อหรือรายละเอียด"
  );
}
