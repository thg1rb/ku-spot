"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Search,
  Star,
  Users,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import {
  SeverityBadge,
  StatusBadge,
  severityLabels,
  ticketStatusLabels,
} from "@/components/shared/Badges";
import { AccessNotice, PageFrame } from "@/components/shared/Controls";
import { matchesSearch } from "@/components/shared/ResultFilters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLiveSession } from "@/features/auth/LiveSession";
import { ReportLoadError } from "@/features/reports/components/ReporterAccess";
import { FeedbackScores } from "@/features/tickets/components/TicketPanels";
import { getDepartmentAnalytics, type DepartmentAnalytics } from "@/lib/api/analytics";
import { useApiResource } from "@/lib/api/useApiResource";
import { aggregateFeedback, summarize } from "@/lib/domain/analytics";
import { isActiveTicket, isExclusiveAdmin } from "@/lib/domain/permissions";
import { formatDuration, formatThaiDateTime } from "@/lib/format";
import { usePrototype } from "@/lib/store/PrototypeStore";
import { cn } from "@/lib/utils";
import { DepartmentAccess } from "../liveDepartment";

function DepartmentAnalyticsLoading() {
  return (
    <PageFrame wide>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดสถิติผลการดำเนินงาน…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-36 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-72 w-full rounded-lg" />
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    </PageFrame>
  );
}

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
  if (result.status === "loading") return <DepartmentAnalyticsLoading />;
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

const statusOrder = [
  { key: "CONFIRMED", label: ticketStatusLabels.CONFIRMED, bar: "bg-[var(--chart-confirmed)]" },
  {
    key: "IN_PROGRESS",
    label: ticketStatusLabels.IN_PROGRESS,
    bar: "bg-[var(--chart-in-progress)]",
  },
  {
    key: "WAITING_INFORMATION",
    label: ticketStatusLabels.WAITING_INFORMATION,
    bar: "bg-[var(--chart-waiting)]",
  },
  { key: "RESOLVED", label: ticketStatusLabels.RESOLVED, bar: "bg-[var(--chart-resolved)]" },
] as const;

const severityOrder = [
  { key: "CRITICAL", label: severityLabels.CRITICAL, bar: "bg-[var(--chart-danger)]" },
  { key: "HIGH", label: severityLabels.HIGH, bar: "bg-[var(--chart-waiting)]" },
  { key: "MEDIUM", label: severityLabels.MEDIUM, bar: "bg-[var(--chart-medium)]" },
  { key: "LOW", label: severityLabels.LOW, bar: "bg-[var(--chart-low)]" },
] as const;

function DepartmentOverview({ data }: { data: DepartmentAnalytics }) {
  const { departmentName, summary: stats, satisfaction, tickets } = data;
  const [scope, setScope] = useState<"all" | "active" | "resolved">("all");
  const [query, setQuery] = useState("");

  const resolvedRate =
    stats.ticketCount > 0 ? Math.round((stats.resolvedCount / stats.ticketCount) * 100) : 0;

  const filteredTickets = tickets.filter((item) => {
    const scopeMatch =
      scope === "all"
        ? true
        : scope === "active"
          ? isActiveTicket(item.status)
          : item.status === "RESOLVED";
    return scopeMatch && matchesSearch(query, item.ticketNumber, item.title);
  });

  const kpis = [
    { label: "เรื่องที่รับผิดชอบ", value: stats.ticketCount, icon: Layers },
    { label: "เรื่องที่เปิดอยู่", value: stats.activeCount, icon: Clock },
    { label: "แก้ไขเสร็จแล้ว", value: stats.resolvedCount, icon: CheckCircle2 },
    { label: "รายงานที่ยืนยันแล้ว", value: stats.reportCount, icon: FileText },
    { label: "ผู้ได้รับผลกระทบ", value: stats.affectedUserCount, icon: Users },
  ];

  const ticketTotal = Math.max(1, tickets.length);

  return (
    <PageFrame wide>
      <BackButton
        href="/department"
        label="กลับรายการงานของหน่วยงาน"
        breadcrumb={{ parent: "งานหน่วยงาน", current: "สถิติผลการดำเนินงาน" }}
      />

      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid content-between gap-3 p-5 sm:p-6">
            <div className="grid gap-1.5">
              {departmentName && (
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Building2 size={14} className="shrink-0" aria-hidden="true" />
                  <span>{departmentName}</span>
                </p>
              )}
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
                สถิติผลการดำเนินงานหน่วยงาน
              </h1>
              <p className="text-sm text-muted-foreground">
                ภาพรวมปริมาณเรื่อง ความคืบหน้าการแก้ไข และคะแนนประเมินจากผู้แจ้งปัญหา
              </p>
            </div>
          </div>

          <dl className="grid grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
            <div className="grid gap-1.5 px-4 py-3.5">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-xs text-muted-foreground">อัตราแก้ไขเสร็จสิ้น</dt>
                <dd className="text-2xl font-semibold text-foreground tabular-nums">
                  {resolvedRate}%
                </dd>
              </div>
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-border"
              >
                <div
                  className="campus-meter h-full rounded-full bg-[var(--color-success)]"
                  style={{ width: `${resolvedRate}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">
                {stats.resolvedCount} จาก {stats.ticketCount} เรื่อง
              </p>
            </div>
            <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
              <div className="grid content-center gap-1 px-4 py-3">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock size={14} className="shrink-0" aria-hidden="true" />
                  เวลาแก้ไขเฉลี่ย
                </dt>
                <dd className="text-base font-semibold text-foreground tabular-nums">
                  {formatDuration(stats.avgResolutionTimeMs)}
                </dd>
              </div>
              <div className="grid content-center gap-1 px-4 py-3">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Star size={14} className="shrink-0" aria-hidden="true" />
                  ความพึงพอใจเฉลี่ย
                </dt>
                <dd className="text-base font-semibold text-foreground tabular-nums">
                  {satisfaction.average?.toFixed(1) ?? "—"}
                </dd>
              </div>
            </div>
          </dl>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map(({ label, value, icon: Icon }) => (
          <div key={label} className="grid content-between gap-1.5 bg-card px-4 py-3.5">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Icon size={14} className="shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </dt>
            <dd className="text-2xl font-semibold text-foreground tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="campus-panel grid min-w-0 content-start overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
            <h2 className="text-base font-semibold text-foreground">สัดส่วนสถานะและความรุนแรง</h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              ทั้งหมด {tickets.length} เรื่อง
            </span>
          </div>
          <div className="grid gap-5 p-4 sm:p-5">
            <div className="grid gap-2.5">
              <h3 className="text-xs font-medium text-muted-foreground">แยกตามสถานะเรื่อง</h3>
              {statusOrder.map(({ key, label, bar }) => {
                const count = tickets.filter((item) => item.status === key).length;
                const percent = tickets.length > 0 ? Math.round((count / ticketTotal) * 100) : 0;
                return (
                  <div key={key} className="grid gap-1 text-xs">
                    <div className="flex items-center justify-between gap-2 tabular-nums">
                      <span className="font-medium text-foreground">{label}</span>
                      <span className="text-muted-foreground">
                        {count} เรื่อง ({percent}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("campus-meter h-full rounded-full", bar)}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid gap-2.5 border-t border-border pt-4">
              <h3 className="text-xs font-medium text-muted-foreground">แยกตามระดับความรุนแรง</h3>
              {severityOrder.map(({ key, label, bar }) => {
                const count = tickets.filter((item) => item.severity === key).length;
                const percent = tickets.length > 0 ? Math.round((count / ticketTotal) * 100) : 0;
                return (
                  <div key={key} className="grid gap-1 text-xs">
                    <div className="flex items-center justify-between gap-2 tabular-nums">
                      <span className="font-medium text-foreground">{label}</span>
                      <span className="text-muted-foreground">
                        {count} เรื่อง ({percent}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("campus-meter h-full rounded-full", bar)}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="campus-panel grid min-w-0 content-start overflow-hidden">
          <div className="border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
            <h2 className="text-base font-semibold text-foreground">คะแนนประเมินแยกตามด้าน</h2>
          </div>
          <div className="grid gap-3 p-4 sm:p-5">
            <FeedbackScores summary={satisfaction} />
          </div>
        </section>
      </div>

      <section className="campus-panel min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-base font-semibold text-foreground">รายการเรื่องที่รับผิดชอบ</h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              {filteredTickets.length} / {tickets.length} เรื่อง
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="กรองรายการเรื่อง"
              className="inline-flex items-center rounded-md border border-border bg-card p-0.5"
            >
              {(
                [
                  { id: "all", label: "ทั้งหมด" },
                  { id: "active", label: "เปิดอยู่" },
                  { id: "resolved", label: "เสร็จแล้ว" },
                ] as const
              ).map((item) => (
                <Button
                  key={item.id}
                  type="button"
                  size="xs"
                  variant={scope === item.id ? "default" : "ghost"}
                  aria-pressed={scope === item.id}
                  onClick={() => setScope(item.id)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
            <div className="relative w-full min-w-[14rem] sm:w-56">
              <Search
                size={15}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                aria-label="ค้นหาเรื่องในตาราง"
                placeholder="ค้นหาเลขเรื่องหรือหัวข้อ…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 bg-card pl-8 text-xs"
              />
            </div>
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>เรื่อง</TableHead>
              <TableHead>สถานะ</TableHead>
              <TableHead>ความรุนแรง</TableHead>
              <TableHead className="text-right">รายงานที่ยืนยัน</TableHead>
              <TableHead>ยืนยันเมื่อ</TableHead>
              <TableHead>แก้ไขเสร็จเมื่อ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredTickets.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                  {tickets.length === 0 ? "ยังไม่มีเรื่องที่รับผิดชอบ" : "ไม่พบเรื่องที่ตรงกับตัวกรอง"}
                </TableCell>
              </TableRow>
            )}
            {filteredTickets.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="max-w-xs whitespace-normal">
                  <Link
                    className="inline-flex min-h-11 items-center font-medium text-foreground hover:text-primary hover:underline"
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
                <TableCell className="text-right tabular-nums">
                  {item.confirmedReportCount}
                </TableCell>
                <TableCell className="text-muted-foreground tabular-nums">
                  {formatThaiDateTime(item.confirmedAt)}
                </TableCell>
                <TableCell className="text-muted-foreground tabular-nums">
                  {item.resolvedAt ? formatThaiDateTime(item.resolvedAt) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </PageFrame>
  );
}
