"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Choice, labelOptions, namedOptions, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { ResultFilters } from "@/components/shared/ResultFilters";
import { SeverityBadge, severityLabels, StatusBadge } from "@/components/shared/Badges";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { listDepartmentTickets, type DepartmentTicketCard } from "@/lib/api/department";
import { useApiResource } from "@/lib/api/useApiResource";
import { PaginationBar, type PageSize } from "@/components/shared/PaginationBar";
import { ReportLoading, ReportLoadError } from "@/features/reports/components/ReporterAccess";
import type { Severity } from "@/types/domain";
import { DepartmentAccess } from "../liveDepartment";

const all = { value: "any", label: "ทั้งหมด" };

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
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const q = useDebouncedValue(query.trim());
  const master = useApiResource(getPublicMasterData);
  const state = master.result.status === "ready" ? master.result.value : undefined;
  const load = useCallback(
    (signal: AbortSignal) =>
      listDepartmentTickets(
        {
          group,
          q,
          page,
          pageSize,
          severity: severity === "any" ? undefined : (severity as Severity),
          categoryId: category === "any" ? undefined : category,
          locationId: location === "any" ? undefined : location,
        },
        signal,
      ),
    [group, q, page, pageSize, severity, category, location],
  );
  const resource = useApiResource(load);
  const data = resource.result.status === "ready" ? resource.result.value : undefined;
  const summary = data?.summary ?? resource.previousValue?.summary;

  function list(items: DepartmentTicketCard[]) {
    return items.length ? (
      <ul className="grid gap-3">
        {items.map((ticket) => (
          <li key={ticket.id} className="campus-panel grid gap-2 p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {ticket.ticketNumber}
              <StatusBadge status={ticket.status} />
              <SeverityBadge level={ticket.severity} />
              {ticket.isSelfReported && (
                <Badge variant="secondary">
                  <LockKeyhole aria-hidden="true" /> คุณเป็นผู้แจ้งเรื่องนี้
                </Badge>
              )}
            </div>
            <h2>{ticket.title}</h2>
            {ticket.myDepartmentCompleted && (
              <Badge variant="secondary">หน่วยงานของคุณดำเนินการเสร็จแล้ว</Badge>
            )}
            <p className="text-sm text-muted-foreground">{ticket.location.locationName}</p>
            <Button asChild variant="outline" className="justify-self-start">
              <Link href={`/department/tickets/${ticket.ticketNumber}`}>
                เปิดงาน {ticket.ticketNumber}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    ) : (
      <EmptyState title="ไม่พบงานที่ตรงกับเงื่อนไข" />
    );
  }

  return (
    <PageFrame>
      <CampusHeading
        title="รายการงานของหน่วยงาน"
        context={summary?.departmentName}
        stats={
          summary
            ? [
                { label: "เรื่องที่เปิดอยู่", value: summary.activeCount },
                { label: "แก้ไขเสร็จแล้ว", value: summary.resolvedCount },
                { label: "เรื่องตามตัวกรอง", value: data?.pagination.totalItems ?? 0 },
              ]
            : undefined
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
        onClear={() => {
          setQuery("");
          setSeverity("any");
          setCategory("any");
          setLocation("any");
          setPage(1);
        }}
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
        <ReportLoadError error={master.result.error} reload={master.reload} />
      )}
      <Tabs
        value={group}
        onValueChange={(value) => {
          setGroup(value === "resolved" ? "resolved" : "active");
          setPage(1);
        }}
      >
        <TabsList aria-label="กลุ่มสถานะเรื่อง">
          <TabsTrigger value="active" count={summary?.activeCount}>
            เรื่องที่เปิดอยู่
          </TabsTrigger>
          <TabsTrigger value="resolved" count={summary?.resolvedCount}>
            แก้ไขเสร็จแล้ว
          </TabsTrigger>
        </TabsList>
        <TabsContent value={group}>
          {resource.result.status === "loading" ? (
            <ReportLoading />
          ) : resource.result.status === "error" ? (
            <ReportLoadError error={resource.result.error} reload={resource.reload} />
          ) : (
            <>
              {list(resource.result.value.items)}
              <PaginationBar
                page={page}
                size={pageSize}
                total={resource.result.value.pagination.totalItems}
                onPage={setPage}
                onSize={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
              />
            </>
          )}
        </TabsContent>
      </Tabs>
    </PageFrame>
  );
}
