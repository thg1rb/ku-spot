"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import {
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Search,
  ThumbsUp,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { AdminCell, AdminTable } from "../components/AdminTable";
import { AdminBreakdowns } from "../components/AdminBreakdowns";
import { LiveAuditLogTable } from "../components/LiveAuditLogTable";
import { AdminHeading, adminHeaderClass } from "../components/AdminPageHeader";
import { useLiveSession } from "@/features/auth/LiveSession";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableRow } from "@/components/ui/table";
import { Choice } from "@/components/shared/Controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { DissatisfactionReasons } from "@/components/shared/DissatisfactionReasons";
import { formatSatisfactionRate, formatSatisfactionSample } from "@/lib/domain/analytics";
import { formatDuration } from "@/lib/format";
import { getAdminAnalytics, type AdminAnalytics, type AnalyticsPeriod } from "@/lib/api/analytics";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useApiResource } from "@/lib/api/useApiResource";
import { FeedbackScores } from "@/features/tickets/components/TicketFeedbackPanel";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { isExclusiveAdmin } from "@/lib/domain/permissions";
import { cn } from "@/lib/utils";

export default function AdminAnalyticsScreen() {
  const { session } = useLiveSession();
  if (session.status === "authenticated" && isExclusiveAdmin(session.user)) {
    return <LiveAnalytics key={session.user.id} />;
  }
  return null;
}

const periods: { value: AnalyticsPeriod; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "7d", label: "7 วันที่ผ่านมา" },
  { value: "30d", label: "30 วันที่ผ่านมา" },
];

const panelHeader = "border-b border-border bg-muted/35 px-4 py-3 sm:px-5";
const volumeGrid =
  "grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border max-sm:[&>:last-child]:col-span-2 sm:grid-cols-6 sm:max-lg:[&>*]:col-span-2 sm:max-lg:[&>:nth-last-child(-n+2)]:col-span-3 lg:grid-cols-5";

function LiveAnalytics() {
  const [tab, setTab] = useState("overview");
  const [visit, setVisit] = useState(0);
  const [period, setPeriod] = useState<AnalyticsPeriod>("all");
  const [departmentQ, setDepartmentQ] = useState("");
  const search = useMemo(() => ({ visit, query: departmentQ.trim() }), [visit, departmentQ]);
  const settledSearch = useDebouncedValue(search);
  const query = settledSearch.visit === visit ? settledSearch.query : "";
  const overview = tab === "overview";
  const load = useCallback(
    async (signal: AbortSignal) => ({
      visit,
      data: await getAdminAnalytics({ period, departmentQ: query }, signal),
    }),
    [period, query, visit],
  );
  const { result, reload, previousValue } = useApiResource(load, overview);
  const snapshot = result.status === "ready" ? result.value : previousValue;
  const data = snapshot?.visit === visit ? snapshot.data : undefined;

  return (
    <Tabs
      className="min-w-0 gap-5"
      value={tab}
      onValueChange={(value) => {
        setTab(value);
        if (value === "audit") {
          setVisit((current) => current + 1);
          setPeriod("all");
          setDepartmentQ("");
        }
      }}
    >
      <header className={adminHeaderClass}>
        <div
          className={overview ? "grid min-w-0 lg:grid-cols-[minmax(0,1fr)_22rem]" : "grid min-w-0"}
        >
          <div className="grid min-w-0 content-between gap-4 p-5 sm:p-6">
            <AdminHeading
              title="ภาพรวมระบบ"
              description="ติดตามปริมาณปัญหา ประสิทธิภาพการแก้ไข ความพึงพอใจ และประวัติการเปลี่ยนแปลงทั้งวิทยาเขต"
            />
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
              <TabsList aria-label="มุมมองผู้ดูแลระบบ">
                <TabsTrigger value="overview">ภาพรวม</TabsTrigger>
                <TabsTrigger value="audit">ประวัติการเปลี่ยนแปลง</TabsTrigger>
              </TabsList>
              {overview && (
                <div className="w-full min-w-0 sm:w-48">
                  <Choice
                    label="ช่วงเวลาที่ยืนยันเรื่อง"
                    value={period}
                    onChange={(value) => {
                      const option = periods.find((item) => item.value === value);
                      if (option) setPeriod(option.value);
                    }}
                    options={periods}
                  />
                </div>
              )}
            </div>
          </div>
          {overview && <AnalyticsSummary data={data} loading={result.status === "loading"} />}
        </div>
      </header>
      <TabsContent
        value="overview"
        className="min-w-0 space-y-5"
        aria-busy={result.status === "loading"}
      >
        {result.status === "error" && (
          <LoadErrorState resource="analytics" error={result.error} reload={reload} />
        )}
        {!data && result.status === "loading" && <AdminAnalyticsLoading />}
        {data && (
          <AnalyticsOverview data={data} departmentQ={departmentQ} onDepartmentQ={setDepartmentQ} />
        )}
      </TabsContent>
      <TabsContent value="audit" className="min-w-0 space-y-4">
        <LiveAuditLogTable />
      </TabsContent>
    </Tabs>
  );
}

function AnalyticsSummary({ data, loading }: { data?: AdminAnalytics; loading: boolean }) {
  const { ticketCount = 0, resolvedCount = 0 } = data?.summary ?? {};
  const rate = ticketCount > 0 ? Math.round((resolvedCount / ticketCount) * 100) : 0;
  const placeholder = loading ? <Skeleton className="h-5 w-16 rounded-md" /> : "—";
  return (
    <div
      aria-busy={loading}
      className="grid min-w-0 grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l"
    >
      <div className="grid gap-1.5 px-4 py-3.5">
        <dl className="flex flex-wrap items-baseline justify-between gap-2">
          <dt className="text-xs leading-relaxed text-muted-foreground">อัตราแก้ไขเสร็จสิ้น</dt>
          <dd className="text-2xl font-semibold tabular-nums">{data ? `${rate}%` : placeholder}</dd>
        </dl>
        {data && (
          <>
            <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-md bg-border">
              <div
                className="campus-meter h-full rounded-md bg-[var(--color-success)]"
                style={{ width: `${rate}%` }}
              />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground tabular-nums">
              {resolvedCount} จาก {ticketCount} เรื่อง
            </p>
          </>
        )}
      </div>
      <dl className="grid min-w-0 grid-cols-2 divide-x divide-border border-t border-border">
        {[
          {
            label: "เวลาแก้ไขเฉลี่ย",
            icon: Clock,
            value: data ? formatDuration(data.timeMetrics.avgResolutionTimeMs) : placeholder,
          },
          {
            label: "ความพึงพอใจโดยรวม",
            icon: ThumbsUp,
            value: data ? formatSatisfactionSample(data.satisfaction) : placeholder,
          },
        ].map(({ label, icon: Icon, value }) => (
          <div key={label} className="grid min-w-0 content-center gap-1 px-4 py-3">
            <dt className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <Icon size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              {label}
            </dt>
            <dd className="text-base leading-relaxed font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AdminAnalyticsLoading() {
  return (
    <div role="status" className="grid min-w-0 gap-5">
      <span className="sr-only">กำลังโหลดสถิติภาพรวมระบบ…</span>
      <div className={volumeGrid} aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="grid gap-2 bg-card px-4 py-3.5">
            <Skeleton className="h-4 w-3/4 rounded-md" />
            <Skeleton className="h-7 w-12 rounded-md" />
          </div>
        ))}
      </div>
      <Skeleton className="h-28 w-full rounded-lg" />
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <Skeleton className="h-60 w-full rounded-lg" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </div>
      <Skeleton className="h-52 w-full rounded-lg" />
    </div>
  );
}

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

function AnalyticsOverview({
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
