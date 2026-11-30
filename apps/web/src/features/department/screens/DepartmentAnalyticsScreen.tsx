"use client";

import Link from "next/link";
import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { BarChart3 } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AccessNotice, PageFrame } from "@/components/shared/Controls";
import { MetricGrid } from "@/components/shared/Metrics";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { aggregateFeedback, summarize } from "@/lib/domain/analytics";
import { isExclusiveAdmin } from "@/lib/domain/permissions";
import { formatDuration, formatThaiDateTime } from "@/lib/format";
import { usePrototype } from "@/lib/store/PrototypeStore";

import { useLiveSession } from "@/features/auth/LiveSession";
import { useApiResource } from "@/lib/api/useApiResource";
import { getDepartmentAnalytics, type DepartmentAnalytics } from "@/lib/api/analytics";
import { FeedbackScores } from "@/features/tickets/components/TicketPanels";
import { ReportLoadError, ReportLoading } from "@/features/reports/components/ReporterAccess";
import { DepartmentAccess } from "../liveDepartment";

export default function DepartmentAnalyticsScreen() {
  const { session } = useLiveSession();
  const { demoAvailable } = usePrototype();
  if (session.status === "guest" && demoAvailable) return <PrototypeDepartmentAnalytics />;
  return (
    <DepartmentAccess path="/department/analytics">
      <LiveDepartmentAnalytics />
    </DepartmentAccess>
  );
}

function LiveDepartmentAnalytics() {
  const { result, reload } = useApiResource(getDepartmentAnalytics);
  if (result.status === "loading") return <ReportLoading />;
  if (result.status === "error") return <ReportLoadError error={result.error} reload={reload} />;
  return <DepartmentOverview data={result.value} />;
}

function PrototypeDepartmentAnalytics() {
  const { state, user } = usePrototype();
  if (
    !state ||
    !user?.roles.includes("DEPARTMENT_STAFF") ||
    !user.departmentId ||
    isExclusiveAdmin(user)
  )
    return <AccessNotice loggedIn={!!user} path="/department/analytics" />;
  const name = state.departments.find((item) => item.id === user.departmentId)?.name;
  const tickets = state.tickets.filter((item) =>
    item.departments.some((dept) => dept.departmentId === user.departmentId),
  );
  const ids = new Set(tickets.map((item) => item.id));
  const stats = summarize(
    tickets,
    state.reports.filter((item) => item.ticketId && ids.has(item.ticketId)),
    state.affected,
  );
  const feedback = aggregateFeedback(state.feedbacks.filter((item) => ids.has(item.ticketId)));
  return (
    <DepartmentOverview
      data={{
        departmentId: user.departmentId,
        departmentName: name ?? "",
        summary: { ...stats, avgResolutionTimeMs: stats.resolutionTime },
        satisfaction: {
          ...feedback,
          dimensions: Object.fromEntries(
            feedback.dimensions.map(({ key, average }) => [key, average]),
          ) as DepartmentAnalytics["satisfaction"]["dimensions"],
        },
        tickets: tickets.map((ticket) => ({
          ...ticket,
          confirmedReportCount: state.reports.filter(
            (item) => item.ticketId === ticket.id && item.status === "CONFIRMED",
          ).length,
        })),
      }}
    />
  );
}

function DepartmentOverview({ data }: { data: DepartmentAnalytics }) {
  const { departmentName, summary: stats, satisfaction, tickets } = data;
  return (
    <PageFrame>
      <BackButton
        href="/department"
        label="กลับรายการงานของหน่วยงาน"
        breadcrumb={{ parent: "งานหน่วยงาน", current: "สถิติผลการดำเนินงาน" }}
      />
      <CampusHeading title="สถิติผลการดำเนินงานหน่วยงาน" context={departmentName} icon={BarChart3} />
      <MetricGrid
        metrics={[
          { label: "เรื่องที่รับผิดชอบ", value: stats.ticketCount },
          { label: "เรื่องที่เปิดอยู่", value: stats.activeCount },
          { label: "แก้ไขเสร็จแล้ว", value: stats.resolvedCount },
          { label: "รายงานที่ยืนยันแล้ว", value: stats.reportCount },
          { label: "ผู้ได้รับผลกระทบ", value: stats.affectedUserCount },
          { label: "เวลาแก้ไขเฉลี่ย", value: formatDuration(stats.avgResolutionTimeMs) },
          { label: "ความพึงพอใจเฉลี่ย", value: satisfaction.average?.toFixed(1) ?? "—" },
        ]}
      />
      <section className="grid gap-3 rounded-lg border bg-card p-4">
        <h2>คะแนนประเมินแยกตามด้าน</h2>
        <FeedbackScores summary={satisfaction} />
      </section>
      <section className="min-w-0 rounded-lg border bg-card p-4">
        <h2 className="mb-2">รายการเรื่องที่รับผิดชอบ</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>เรื่อง</TableHead>
              <TableHead>สถานะ</TableHead>
              <TableHead>ความรุนแรง</TableHead>
              <TableHead>รายงานที่ยืนยัน</TableHead>
              <TableHead>ยืนยันเมื่อ</TableHead>
              <TableHead>แก้ไขเสร็จเมื่อ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tickets.length === 0 && (
              <TableRow>
                <TableCell colSpan={6}>ยังไม่มีเรื่องที่รับผิดชอบ</TableCell>
              </TableRow>
            )}
            {tickets.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link
                    className="inline-flex min-h-11 items-center hover:underline"
                    href={`/department/tickets/${item.ticketNumber}`}
                  >
                    {item.ticketNumber} · {item.title}
                  </Link>
                </TableCell>
                <TableCell>
                  <StatusBadge status={item.status} />
                </TableCell>
                <TableCell>
                  <SeverityBadge level={item.severity} />
                </TableCell>
                <TableCell>{item.confirmedReportCount}</TableCell>
                <TableCell>{formatThaiDateTime(item.confirmedAt)}</TableCell>
                <TableCell>{item.resolvedAt ? formatThaiDateTime(item.resolvedAt) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </PageFrame>
  );
}
