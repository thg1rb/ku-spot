"use client";

import { useCallback, useState } from "react";
import { BarChart3 } from "lucide-react";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { ResultFilters } from "@/components/shared/ResultFilters";
import { AdminTable } from "../components/AdminTable";
import { AdminBreakdowns } from "../components/AdminBreakdowns";
import { LiveAuditLogTable } from "../components/LiveAuditLogTable";
import { useLiveSession } from "@/features/auth/LiveSession";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableCell, TableRow } from "@/components/ui/table";
import { Choice } from "@/components/shared/Controls";
import { MetricGrid } from "@/components/shared/Metrics";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { DissatisfactionReasons } from "@/components/shared/DissatisfactionReasons";
import { formatSatisfactionRate, formatSatisfactionSample } from "@/lib/domain/analytics";
import { formatDuration } from "@/lib/format";
import { getAdminAnalytics, type AnalyticsPeriod } from "@/lib/api/analytics";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useApiResource } from "@/lib/api/useApiResource";
import { FeedbackScores } from "@/features/tickets/components/TicketPanels";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";
import { isExclusiveAdmin } from "@/lib/domain/permissions";

export default function AdminAnalyticsScreen() {
  const { session } = useLiveSession();
  if (session.status === "authenticated") {
    return isExclusiveAdmin(session.user) ? <LiveAnalytics key={session.user.id} /> : null;
  }
  return null;
}

function LiveAnalytics() {
  return (
    <>
      <CampusHeading
        icon={BarChart3}
        title="ภาพรวมระบบ"
        context="การจัดการระบบ · มหาวิทยาลัยเกษตรศาสตร์ วิทยาเขตบางเขน"
      />
      <Tabs defaultValue="overview">
        <TabsList aria-label="มุมมองผู้ดูแลระบบ">
          <TabsTrigger value="overview">ภาพรวม</TabsTrigger>
          <TabsTrigger value="audit">ประวัติการเปลี่ยนแปลง</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="grid min-w-0 gap-4">
          <LiveOverview />
        </TabsContent>
        <TabsContent value="audit" className="min-w-0">
          <LiveAuditLogTable />
        </TabsContent>
      </Tabs>
    </>
  );
}

const periods: { value: AnalyticsPeriod; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "7d", label: "7 วันที่ผ่านมา" },
  { value: "30d", label: "30 วันที่ผ่านมา" },
];

function LiveOverview() {
  const [period, setPeriod] = useState<AnalyticsPeriod>("all");
  const [departmentQ, setDepartmentQ] = useState("");
  const query = useDebouncedValue(departmentQ.trim());
  const load = useCallback(
    (signal: AbortSignal) => getAdminAnalytics({ period, departmentQ: query }, signal),
    [period, query],
  );
  const { result, reload, previousValue } = useApiResource(load);
  const data = result.status === "ready" ? result.value : previousValue;
  return (
    <>
      <div className="campus-panel min-w-0 p-3 sm:max-w-sm sm:p-4">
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
      {result.status === "error" && (
        <LoadErrorState resource="analytics" error={result.error} reload={reload} />
      )}
      {!data && result.status === "loading" && <ReportLoading />}
      {data && (
        <>
          <MetricGrid
            metrics={[
              { label: "จำนวนเรื่องทั้งหมด", value: data.summary.ticketCount },
              { label: "เรื่องที่เปิดอยู่", value: data.summary.activeCount },
              { label: "แก้ไขเสร็จแล้ว", value: data.summary.resolvedCount },
              { label: "จำนวนรายงานที่ยืนยัน", value: data.summary.reportCount },
              { label: "จำนวนผู้ได้รับผลกระทบ", value: data.summary.affectedUserCount },
              { label: "ความพึงพอใจโดยรวม", value: formatSatisfactionSample(data.satisfaction) },
            ]}
          />
          <section className="grid gap-3">
            <h2>ระยะเวลาเฉลี่ย</h2>
            <MetricGrid
              metrics={[
                {
                  label: "เวลาตรวจสอบรายงาน",
                  value: formatDuration(data.timeMetrics.avgReviewTimeMs),
                },
                {
                  label: "เวลาแก้ไขหลังยืนยัน",
                  value: formatDuration(data.timeMetrics.avgResolutionTimeMs),
                },
                {
                  label: "เวลารวมตั้งแต่แจ้งถึงแก้ไข",
                  value: formatDuration(data.timeMetrics.avgTotalLeadTimeMs),
                },
                { label: "อายุเรื่องที่เปิดอยู่", value: formatDuration(data.timeMetrics.avgAgingMs) },
              ]}
            />
          </section>
          <section className="campus-panel grid gap-3 p-4">
            <h2>ความพึงพอใจ</h2>
            <FeedbackScores summary={data.satisfaction} />
          </section>
          <DissatisfactionReasons reasons={data.satisfaction.dissatisfactionReasons} />
          <AdminBreakdowns
            statuses={data.breakdowns.statuses.map(({ status, count }) => ({
              id: status,
              label: ticketStatusLabels[status],
              count,
            }))}
            categories={data.breakdowns.categories.map(
              ({ id, name, ticketCount, reportCount }) => ({
                id,
                label: name,
                count: ticketCount,
                reports: reportCount,
              }),
            )}
            severities={data.breakdowns.severities.map(({ severity, count }) => ({
              id: severity,
              label: severityLabels[severity],
              count,
            }))}
            locations={data.breakdowns.locations.map(({ id, name, reportCount }) => ({
              id,
              label: name,
              count: reportCount,
            }))}
          />
          <section className="grid min-w-0 gap-3" aria-busy={result.status === "loading"}>
            <h2>ผลการดำเนินงานแยกตามหน่วยงาน</h2>
            <ResultFilters
              label="ค้นหาหน่วยงาน"
              placeholder="ค้นหาชื่อหรือขอบเขตงาน…"
              query={departmentQ}
              onQuery={setDepartmentQ}
              onClear={() => setDepartmentQ("")}
            >
              {null}
            </ResultFilters>
            <AdminTable
              label="ผลการดำเนินงานแยกตามหน่วยงาน"
              headings={[
                "หน่วยงาน",
                "เรื่อง",
                "เสร็จแล้ว",
                "เปิดอยู่",
                "เวลาแก้ไขเฉลี่ย",
                "ความพึงพอใจ",
                "รายงาน",
              ]}
              empty={!data.departmentPerformance.length ? "ไม่พบหน่วยงานที่ตรงกับตัวกรอง" : undefined}
            >
              {data.departmentPerformance.map((row) => (
                <TableRow key={row.departmentId}>
                  <TableCell>{row.departmentName}</TableCell>
                  <TableCell>{row.ticketCount}</TableCell>
                  <TableCell>{row.resolvedCount}</TableCell>
                  <TableCell>{row.activeCount}</TableCell>
                  <TableCell>{formatDuration(row.avgResolutionTimeMs)}</TableCell>
                  <TableCell>
                    {row.feedbackCount
                      ? `${formatSatisfactionRate(row.satisfactionRate)} (${row.feedbackCount})`
                      : "—"}
                  </TableCell>
                  <TableCell>{row.reportCount}</TableCell>
                </TableRow>
              ))}
            </AdminTable>
          </section>
          <section className="grid gap-3">
            <h2>รายงานที่เก็บครบ 30 วัน</h2>
            <MetricGrid
              metrics={[
                { label: "ฉบับร่างที่ครบกำหนด", value: data.retention.expiredDraftCount },
                { label: "รายงานที่ยกเลิกและครบกำหนด", value: data.retention.expiredCancelledCount },
              ]}
            />
          </section>
        </>
      )}
    </>
  );
}
