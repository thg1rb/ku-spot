"use client";

import { useCallback, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  Filter,
  ImageIcon,
  Layers,
  MapPin,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Choice, labelOptions, namedOptions, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { ResultFilters } from "@/components/shared/ResultFilters";
import { SeverityBadge, severityLabels, StatusBadge } from "@/components/shared/Badges";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getPublicMasterData } from "@/lib/api/masterdata";
import {
  listDepartmentTickets,
  type DepartmentTicketCard,
  type DepartmentTickets,
} from "@/lib/api/department";
import { completedWorkLabel, DepartmentWorkBadge } from "../components/DepartmentWorkBadge";
import { useApiResource } from "@/lib/api/useApiResource";
import { PaginationBar, type PageSize } from "@/components/shared/PaginationBar";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { formatThaiDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Severity } from "@/types/domain";
import { DepartmentAccess } from "../liveDepartment";

const all = { value: "any", label: "ทั้งหมด" };
const completionFilters = [
  { value: "all", label: all.label, count: "activeCount" },
  { value: "pending", label: "รอหน่วยงานเราทำ", count: "pendingCount" },
  { value: "completed", label: completedWorkLabel, count: "waitingOthersCount" },
] as const;

function DepartmentDashboardHeader({
  summary,
  filteredTotal,
  tabs,
}: {
  summary?: DepartmentTickets["summary"];
  filteredTotal?: number;
  tabs: ReactNode;
}) {
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-between gap-4 p-5 sm:p-6">
          <div className="grid gap-1.5">
            {summary?.departmentName && (
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Building2 size={14} className="shrink-0" aria-hidden="true" />
                <span>{summary.departmentName}</span>
              </p>
            )}
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              รายการงานของหน่วยงาน
            </h1>
            <p className="text-sm text-muted-foreground">
              ติดตาม ดำเนินการ และอัปเดตผลแก้ไขเคสที่ได้รับมอบหมาย
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {tabs}
            <Button asChild variant="outline" size="sm">
              <Link href="/department/analytics">
                <BarChart3 aria-hidden="true" />
                สถิติหน่วยงาน
              </Link>
            </Button>
          </div>
        </div>
        <dl className="grid grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <div className="flex items-baseline justify-between gap-3 px-4 py-3.5 sm:grid sm:gap-1">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Layers size={14} className="shrink-0" aria-hidden="true" />
              เรื่องที่เปิดอยู่
            </dt>
            <dd className="text-3xl font-semibold leading-tight text-foreground tabular-nums">
              {summary ? summary.activeCount : <Skeleton className="h-8 w-12" />}
            </dd>
          </div>
          <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
            <div className="grid content-center gap-1 px-4 py-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 size={14} className="shrink-0" aria-hidden="true" />
                แก้ไขเสร็จแล้ว
              </dt>
              <dd className="text-xl font-semibold text-foreground tabular-nums">
                {summary ? summary.resolvedCount : <Skeleton className="h-6 w-10" />}
              </dd>
            </div>
            <div className="grid content-center gap-1 px-4 py-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Filter size={14} className="shrink-0" aria-hidden="true" />
                เรื่องตามตัวกรอง
              </dt>
              <dd className="text-xl font-semibold text-foreground tabular-nums">
                {summary ? (
                  filteredTotal !== undefined ? (
                    filteredTotal
                  ) : (
                    "—"
                  )
                ) : (
                  <Skeleton className="h-6 w-10" />
                )}
              </dd>
            </div>
          </div>
        </dl>
      </div>
    </header>
  );
}

function DepartmentListSkeleton() {
  return (
    <div role="status" aria-label="กำลังโหลดรายการงานของหน่วยงาน" className="grid gap-3">
      <span className="sr-only">กำลังโหลดรายการงานของหน่วยงาน</span>
      {Array.from({ length: 3 }, (_, index) => (
        <Skeleton key={index} className="h-36 w-full rounded-lg" />
      ))}
    </div>
  );
}

function DepartmentTicketRow({ ticket }: { ticket: DepartmentTicketCard }) {
  return (
    <li className="campus-panel campus-result grid min-w-0 gap-4 p-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-4 lg:grid-cols-[10rem_minmax(0,1fr)_auto] lg:items-center">
      <div className="relative grid aspect-[16/9] w-full place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground sm:aspect-[4/3]">
        {ticket.thumbnailUrl ? (
          <Image
            src={ticket.thumbnailUrl}
            alt=""
            unoptimized
            fill
            sizes="(min-width: 1024px) 160px, (min-width: 640px) 144px, 100vw"
            className="object-cover"
          />
        ) : (
          <ImageIcon size={22} className="text-muted-foreground/40" aria-hidden="true" />
        )}
      </div>

      <div className="grid min-w-0 content-start gap-2 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="font-mono text-xs font-medium text-muted-foreground tabular-nums"
            translate="no"
          >
            {ticket.ticketNumber}
          </span>
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
          <DepartmentWorkBadge status={ticket.status} completed={ticket.myDepartmentCompleted} />
        </div>

        <h2 className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground">
          {ticket.title}
        </h2>

        {ticket.summary && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{ticket.summary}</p>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>{ticket.categoryName}</span>
          <span className="inline-flex items-center gap-1">
            <MapPin size={13} className="shrink-0" aria-hidden="true" />
            {ticket.location.locationName}
          </span>
          <span className="inline-flex items-center gap-1">
            <FileText size={13} className="shrink-0" aria-hidden="true" />
            {ticket.confirmedReportCount} รายงาน
          </span>
          <span className="inline-flex items-center gap-1">
            <Users size={13} className="shrink-0" aria-hidden="true" />
            {ticket.affectedCount} ผู้ได้รับผลกระทบ
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock size={13} className="shrink-0" aria-hidden="true" />
            {formatThaiDateTime(ticket.confirmedAt)}
          </span>
        </div>

        {ticket.departments.length > 1 && (
          <ul className="flex flex-wrap gap-1.5">
            {ticket.departments.map((dept) => (
              <li key={dept.departmentId}>
                <Badge
                  variant="secondary"
                  className="rounded-sm border border-border bg-muted px-2 py-0.5 text-muted-foreground"
                >
                  {dept.departmentName}
                  {dept.isCompleted ? " · เสร็จแล้ว" : ""}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 items-center lg:justify-end">
        <Button asChild variant="outline">
          <Link href={`/department/tickets/${ticket.ticketNumber}`}>
            เปิดงาน {ticket.ticketNumber}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </li>
  );
}

export default function DepartmentDashboardScreen() {
  return (
    <DepartmentAccess path="/department">
      <Dashboard />
    </DepartmentAccess>
  );
}

function Dashboard() {
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState("any");
  const [category, setCategory] = useState("any");
  const [location, setLocation] = useState("any");
  const [group, setGroup] = useState<"active" | "resolved">("active");
  const [myCompletion, setMyCompletion] =
    useState<(typeof completionFilters)[number]["value"]>("all");
  const completion = group === "active" ? myCompletion : "all";
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const q = useDebouncedValue(query.trim());
  const master = useApiResource(getPublicMasterData);
  const state = master.result.status === "ready" ? master.result.value : undefined;
  const load = useCallback(
    async (signal: AbortSignal) => ({
      group,
      completion,
      value: await listDepartmentTickets(
        {
          group,
          myCompletion: completion === "all" ? undefined : completion,
          q,
          page,
          pageSize,
          severity: severity === "any" ? undefined : (severity as Severity),
          categoryId: category === "any" ? undefined : category,
          locationId: location === "any" ? undefined : location,
        },
        signal,
      ),
    }),
    [group, completion, q, page, pageSize, severity, category, location],
  );
  const resource = useApiResource(load);
  const data = resource.result.status === "ready" ? resource.result.value.value : undefined;
  const previous =
    resource.isRefreshing &&
    resource.previousValue?.group === group &&
    resource.previousValue.completion === completion
      ? resource.previousValue.value
      : undefined;
  const visible = data ?? previous;
  const summary = data?.summary ?? resource.previousValue?.value.summary;

  function clear() {
    setQuery("");
    setSeverity("any");
    setCategory("any");
    setLocation("any");
    setMyCompletion("all");
    setPage(1);
  }

  return (
    <PageFrame wide>
      <Tabs
        value={group}
        onValueChange={(value) => {
          setGroup(value === "resolved" ? "resolved" : "active");
          setPage(1);
        }}
        className="grid min-w-0 gap-5"
      >
        <DepartmentDashboardHeader
          summary={summary}
          filteredTotal={visible?.pagination.totalItems}
          tabs={
            <TabsList aria-label="กลุ่มสถานะเรื่อง">
              <TabsTrigger value="active" count={summary?.activeCount}>
                เรื่องที่เปิดอยู่
              </TabsTrigger>
              <TabsTrigger value="resolved" count={summary?.resolvedCount}>
                แก้ไขเสร็จแล้ว
              </TabsTrigger>
            </TabsList>
          }
        />

        <ResultFilters
          label="ค้นหางาน"
          placeholder="ค้นหาเลขเรื่อง หัวข้อ หรือสถานที่…"
          query={query}
          onQuery={(value) => {
            setQuery(value);
            setPage(1);
          }}
          onClear={clear}
        >
          <div className="w-full sm:w-40">
            <Choice
              label="ระดับความรุนแรง"
              value={severity}
              onChange={(value) => {
                setSeverity(value);
                setPage(1);
              }}
              options={[all, ...labelOptions(severityLabels)]}
            />
          </div>
          <div className="w-full sm:w-48">
            <Choice
              label="ประเภทปัญหา"
              searchable
              searchPlaceholder="ค้นหาประเภทปัญหา…"
              value={category}
              onChange={(value) => {
                setCategory(value);
                setPage(1);
              }}
              options={[all, ...namedOptions(state?.categories ?? [])]}
            />
          </div>
          <div className="w-full sm:w-48">
            <Choice
              label="สถานที่"
              searchable
              searchPlaceholder="ค้นหาสถานที่…"
              value={location}
              onChange={(value) => {
                setLocation(value);
                setPage(1);
              }}
              options={[all, ...namedOptions(state?.locations ?? [])]}
            />
          </div>
        </ResultFilters>

        {master.result.status === "error" && (
          <LoadErrorState resource="filters" error={master.result.error} reload={master.reload} />
        )}

        <TabsContent value={group} className="grid gap-4">
          {group === "active" && (
            <div
              role="group"
              aria-label="สถานะงานของหน่วยงาน"
              className="grid w-full max-w-full grid-cols-1 gap-1 rounded-lg border border-border bg-muted/70 p-1 md:inline-flex md:w-fit md:flex-nowrap md:items-center"
            >
              {completionFilters.map(({ value, label, count }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={completion === value}
                  aria-label={summary ? `${label} ${summary[count]}` : label}
                  className={cn(
                    "flex min-h-11 w-full cursor-pointer items-center justify-between gap-1.5 rounded-md border px-3.5 py-2 text-left text-sm",
                    "outline-none transition-[color,background-color,border-color] duration-150 ease-out focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 motion-reduce:transition-none",
                    "md:w-auto md:justify-center md:whitespace-nowrap",
                    completion === value
                      ? "border-[var(--color-brand-border)] bg-card font-semibold text-primary shadow-none"
                      : "border-transparent bg-transparent font-medium text-muted-foreground hover:bg-card/70 hover:text-foreground",
                  )}
                  onClick={() => {
                    setMyCompletion(value);
                    setPage(1);
                  }}
                >
                  <span className="min-w-0 leading-snug">{label}</span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                      completion === value
                        ? "bg-[var(--color-brand-soft)] text-primary"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {summary ? summary[count] : "—"}
                  </span>
                </button>
              ))}
            </div>
          )}
          {resource.result.status === "error" ? (
            <div className="grid justify-items-start gap-2">
              <LoadErrorState
                resource="department"
                error={resource.result.error}
                reload={resource.reload}
              />
              <Button variant="outline" onClick={clear}>
                ล้างตัวกรอง
              </Button>
            </div>
          ) : visible ? (
            <>
              {visible.items.length ? (
                <ul className="grid gap-3">
                  {visible.items.map((ticket) => (
                    <DepartmentTicketRow key={ticket.id} ticket={ticket} />
                  ))}
                </ul>
              ) : (
                <EmptyState title="ไม่พบงานที่ตรงกับเงื่อนไข" />
              )}
              <PaginationBar
                page={page}
                size={pageSize}
                total={visible.pagination.totalItems}
                onPage={setPage}
                onSize={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
              />
            </>
          ) : (
            <DepartmentListSkeleton />
          )}
        </TabsContent>
      </Tabs>
    </PageFrame>
  );
}
