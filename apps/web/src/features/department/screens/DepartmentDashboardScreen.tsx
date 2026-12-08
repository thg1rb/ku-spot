"use client";

import type { Dispatch, SetStateAction } from "react";

import type { PublicMasterData } from "@/lib/api/masterdata";

import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Choice, labelOptions, namedOptions, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { ResultFilters } from "@/components/shared/ResultFilters";
import { severityLabels } from "@/components/shared/Badges";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { listDepartmentTickets } from "@/lib/api/department";
import { completedWorkLabel } from "../components/DepartmentWorkBadge";
import { useApiResource } from "@/lib/api/useApiResource";
import { PaginationBar, type PageSize } from "@/components/shared/PaginationBar";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { cn } from "@/lib/utils";
import type { Severity } from "@/types/domain";
import { DepartmentAccess } from "../liveDepartment";
import { DepartmentTicketRow } from "./DepartmentTicketRow";
import { DepartmentDashboardHeader } from "./DepartmentDashboardHeader";

const all = { value: "any", label: "ทั้งหมด" };
const completionFilters = [
  { value: "all", label: all.label, count: "activeCount" },
  { value: "pending", label: "รอหน่วยงานเราทำ", count: "pendingCount" },
  { value: "completed", label: completedWorkLabel, count: "waitingOthersCount" },
] as const;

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

export default function DepartmentDashboardScreen() {
  return (
    <DepartmentAccess path="/department">
      <Dashboard />
    </DepartmentAccess>
  );
}

function Dashboard() {
  const model = useDepartmentQueue();
  const {
    query,
    setQuery,
    severity,
    setSeverity,
    category,
    setCategory,
    location,
    setLocation,
    group,
    setGroup,
    setMyCompletion,
    completion,
    setPage,
    master,
    state,
    visible,
    summary,
    clear,
  } = model;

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

        <DepartmentQueueFilters
          query={query}
          setQuery={setQuery}
          setPage={setPage}
          clear={clear}
          severity={severity}
          setSeverity={setSeverity}
          category={category}
          setCategory={setCategory}
          state={state}
          location={location}
          setLocation={setLocation}
        />

        {master.result.status === "error" && (
          <LoadErrorState resource="filters" error={master.result.error} reload={master.reload} />
        )}

        <DepartmentQueueTab
          group={group}
          completion={completion}
          summary={summary}
          setMyCompletion={setMyCompletion}
          setPage={setPage}
          results={<DepartmentQueueResults model={model} />}
        />
      </Tabs>
    </PageFrame>
  );
}

function DepartmentQueueFilters({
  query,
  setQuery,
  setPage,
  clear,
  severity,
  setSeverity,
  category,
  setCategory,
  state,
  location,
  setLocation,
}: {
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  setPage: Dispatch<SetStateAction<number>>;
  clear: () => void;
  severity: string;
  setSeverity: Dispatch<SetStateAction<string>>;
  category: string;
  setCategory: Dispatch<SetStateAction<string>>;
  state: PublicMasterData | undefined;
  location: string;
  setLocation: Dispatch<SetStateAction<string>>;
}) {
  return (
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
  );
}

function DepartmentQueueTab({
  group,
  completion,
  summary,
  setMyCompletion,
  setPage,
  results,
}: {
  group: "active" | "resolved";
  completion: "all" | "pending" | "completed";
  summary:
    | {
        departmentId: string;
        departmentName: string;
        activeCount: number;
        pendingCount: number;
        waitingOthersCount: number;
        resolvedCount: number;
      }
    | undefined;
  setMyCompletion: Dispatch<SetStateAction<"all" | "pending" | "completed">>;
  setPage: Dispatch<SetStateAction<number>>;
  results: React.ReactNode;
}) {
  return (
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
      {results}
    </TabsContent>
  );
}

function useDepartmentQueue() {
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

  return {
    query,
    setQuery,
    severity,
    setSeverity,
    category,
    setCategory,
    location,
    setLocation,
    group,
    setGroup,
    setMyCompletion,
    completion,
    page,
    setPage,
    pageSize,
    setPageSize,
    master,
    state,
    resource,
    visible,
    summary,
    clear,
  };
}

function DepartmentQueueResults({ model }: { model: ReturnType<typeof useDepartmentQueue> }) {
  const { resource, visible, clear, page, pageSize, setPageSize, setPage } = model;
  if (resource.result.status === "error")
    return (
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
    );
  if (visible)
    return (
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
    );
  return <DepartmentListSkeleton />;
}
