import { type ReactNode } from "react";
import {
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Search,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { AdminCell, AdminTable } from "../components/AdminTable";
import { AdminBreakdowns } from "../components/AdminBreakdowns";
import { TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { DissatisfactionReasons } from "@/components/shared/DissatisfactionReasons";
import { formatSatisfactionRate } from "@/lib/domain/analytics";
import { formatDuration } from "@/lib/format";
import { type AdminAnalytics } from "@/lib/api/analytics";
import { FeedbackScores } from "@/features/tickets/components/TicketFeedbackPanel";
import { cn } from "@/lib/utils";

const panelHeader = "border-b border-border bg-muted/35 px-4 py-3 sm:px-5";

export const volumeGrid =
  "grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border max-sm:[&>:last-child]:col-span-2 sm:grid-cols-6 sm:max-lg:[&>*]:col-span-2 sm:max-lg:[&>:nth-last-child(-n+2)]:col-span-3 lg:grid-cols-5";

function Metric({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="grid min-w-0 content-between gap-1.5 bg-card px-4 py-3.5">
      <dt className="flex items-start gap-1.5 text-xs leading-relaxed font-medium text-muted-foreground">
        {Icon && <Icon size={14} className="mt-0.5 shrink-0" aria-hidden="true" />}
        {label}
      </dt>
      <dd
        className={cn("leading-relaxed font-semibold tabular-nums", Icon ? "text-2xl" : "text-xl")}
      >
        {value}
      </dd>
    </div>
  );
}

export function AnalyticsOverview({
  data,
  departmentQ,
  onDepartmentQ,
}: {
  data: AdminAnalytics;
  departmentQ: string;
  onDepartmentQ: (value: string) => void;
}) {
  const { summary, timeMetrics, satisfaction, retention, breakdowns } = data;
  return (
    <div className="grid min-w-0 gap-5">
      <dl className={volumeGrid}>
        <Metric label="จำนวนเรื่องทั้งหมด" value={summary.ticketCount} icon={Layers} />
        <Metric label="เรื่องที่เปิดอยู่" value={summary.activeCount} icon={Clock} />
        <Metric label="แก้ไขเสร็จแล้ว" value={summary.resolvedCount} icon={CheckCircle2} />
        <Metric label="จำนวนรายงานที่ยืนยัน" value={summary.reportCount} icon={FileText} />
        <Metric label="จำนวนผู้ได้รับผลกระทบ" value={summary.affectedUserCount} icon={Users} />
      </dl>
      <section className="campus-panel min-w-0 overflow-hidden">
        <h2 className={`${panelHeader} text-base font-semibold`}>ระยะเวลาเฉลี่ย</h2>
        <dl className="grid min-w-0 grid-cols-1 gap-px bg-border sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="เวลาตรวจสอบรายงาน" value={formatDuration(timeMetrics.avgReviewTimeMs)} />
          <Metric label="เวลาแก้ไขหลังยืนยัน" value={formatDuration(timeMetrics.avgResolutionTimeMs)} />
          <Metric
            label="เวลารวมตั้งแต่แจ้งถึงแก้ไข"
            value={formatDuration(timeMetrics.avgTotalLeadTimeMs)}
          />
          <Metric label="อายุเรื่องที่เปิดอยู่" value={formatDuration(timeMetrics.avgAgingMs)} />
        </dl>
      </section>
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section className="campus-panel grid min-w-0 content-start overflow-hidden">
          <header className={`${panelHeader} flex flex-wrap items-center justify-between gap-2`}>
            <h2 className="text-base font-semibold">ความพึงพอใจ</h2>
            <Badge variant="outline" data-tone="neutral" className="tabular-nums">
              {satisfaction.count} ผู้ประเมิน
            </Badge>
          </header>
          <div className="grid min-w-0 gap-3 p-4 sm:p-5">
            <FeedbackScores summary={satisfaction} />
          </div>
        </section>
        <DissatisfactionReasons reasons={satisfaction.dissatisfactionReasons} />
      </div>
      <AdminBreakdowns
        statuses={breakdowns.statuses.map(({ status, count }) => ({
          id: status,
          label: ticketStatusLabels[status],
          count,
        }))}
        categories={breakdowns.categories.map(({ id, name, ticketCount, reportCount }) => ({
          id,
          label: name,
          count: ticketCount,
          reports: reportCount,
        }))}
        severities={breakdowns.severities.map(({ severity, count }) => ({
          id: severity,
          label: severityLabels[severity],
          count,
        }))}
        locations={breakdowns.locations.map(({ id, name, reportCount }) => ({
          id,
          label: name,
          count: reportCount,
        }))}
      />
      <DepartmentPerformance
        rows={data.departmentPerformance}
        query={departmentQ}
        onQuery={onDepartmentQ}
      />
      <section className="campus-panel min-w-0 overflow-hidden">
        <h2 className={`${panelHeader} text-base font-semibold`}>รายงานที่เก็บครบ 30 วัน</h2>
        <dl className="grid min-w-0 grid-cols-1 gap-px bg-border sm:grid-cols-2">
          <Metric label="ฉบับร่างที่ครบกำหนด" value={retention.expiredDraftCount} />
          <Metric label="รายงานที่ยกเลิกและครบกำหนด" value={retention.expiredCancelledCount} />
        </dl>
      </section>
    </div>
  );
}

function DepartmentPerformance({
  rows,
  query,
  onQuery,
}: {
  rows: AdminAnalytics["departmentPerformance"];
  query: string;
  onQuery: (value: string) => void;
}) {
  const title = "ผลการดำเนินงานแยกตามหน่วยงาน";
  const numeric = ["เรื่อง", "เสร็จแล้ว", "เปิดอยู่", "เวลาแก้ไขเฉลี่ย", "ความพึงพอใจ", "รายงาน"];
  return (
    <AdminTable
      label={title}
      headings={["หน่วยงาน", ...numeric]}
      numeric={numeric}
      className="md:min-w-[52rem]"
      empty={rows.length === 0 ? "ไม่พบหน่วยงานที่ตรงกับตัวกรอง" : undefined}
      header={
        <header
          className={`${panelHeader} flex min-w-0 flex-wrap items-center justify-between gap-3`}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-base leading-relaxed font-semibold">{title}</h2>
            <Badge variant="outline" data-tone="neutral" className="tabular-nums">
              {rows.length} หน่วยงาน
            </Badge>
          </div>
          <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-72">
            <div className="relative min-w-0 flex-1">
              <Search
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                aria-label="ค้นหาหน่วยงาน"
                placeholder="ค้นหาชื่อหรือขอบเขตงาน…"
                value={query}
                onChange={(event) => onQuery(event.target.value)}
                className="pl-9 [&::-webkit-search-cancel-button]:appearance-none"
              />
            </div>
            {query && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="ล้างการค้นหาหน่วยงาน"
                onClick={() => onQuery("")}
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
        </header>
      }
    >
      {rows.map((row) => (
        <TableRow key={row.departmentId} role="row">
          <AdminCell label="หน่วยงาน" className="font-medium">
            {row.departmentName}
          </AdminCell>
          <AdminCell label="เรื่อง" numeric>
            {row.ticketCount}
          </AdminCell>
          <AdminCell label="เสร็จแล้ว" numeric>
            {row.resolvedCount}
          </AdminCell>
          <AdminCell label="เปิดอยู่" numeric>
            {row.activeCount}
          </AdminCell>
          <AdminCell label="เวลาแก้ไขเฉลี่ย" numeric>
            {formatDuration(row.avgResolutionTimeMs)}
          </AdminCell>
          <AdminCell label="ความพึงพอใจ" numeric>
            {row.feedbackCount
              ? `${formatSatisfactionRate(row.satisfactionRate)} (${row.feedbackCount})`
              : "—"}
          </AdminCell>
          <AdminCell label="รายงาน" numeric>
            {row.reportCount}
          </AdminCell>
        </TableRow>
      ))}
    </AdminTable>
  );
}
