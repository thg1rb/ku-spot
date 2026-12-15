"use client";

import { useCallback, useMemo, useState } from "react";
import { Clock, ThumbsUp } from "lucide-react";
import { LiveAuditLogTable } from "../components/LiveAuditLogTable";
import { AdminHeading, adminHeaderClass } from "../components/AdminPageHeader";
import { useLiveSession } from "@/features/auth/LiveSession";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Choice } from "@/components/shared/Controls";
import { Skeleton } from "@/components/ui/skeleton";
import { formatSatisfactionSample } from "@/lib/domain/analytics";
import { formatDuration } from "@/lib/format";
import { getAdminAnalytics, type AdminAnalytics, type AnalyticsPeriod } from "@/lib/api/analytics";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useApiResource } from "@/lib/api/useApiResource";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { isAnyAdmin, isExclusiveAdmin } from "@/lib/domain/permissions";
import { volumeGrid, AnalyticsOverview } from "./AdminAnalyticsBreakdown";

export default function AdminAnalyticsScreen() {
  const { session } = useLiveSession();
  if (session.status === "authenticated" && isAnyAdmin(session.user)) {
    return <LiveAnalytics key={session.user.id} global={isExclusiveAdmin(session.user)} />;
  }
  return null;
}

const periods: { value: AnalyticsPeriod; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "7d", label: "7 วันที่ผ่านมา" },
  { value: "30d", label: "30 วันที่ผ่านมา" },
];

function LiveAnalytics({ global }: { global: boolean }) {
  const [campusId, setCampusId] = useState("");
  const master = useApiResource(getPublicMasterData, global);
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
      data: await getAdminAnalytics(
        { period, departmentQ: query, campusId: campusId || undefined },
        signal,
      ),
    }),
    [period, query, visit, campusId],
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
      <AnalyticsHeader
        overview={overview}
        data={data}
        loading={result.status === "loading"}
        period={period}
        setPeriod={setPeriod}
      />
      <AnalyticsCampusFilter master={master} campusId={campusId} select={setCampusId} />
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
          <>
            <AnalyticsOverview
              data={data}
              departmentQ={departmentQ}
              onDepartmentQ={setDepartmentQ}
            />
            <CampusComparison global={global} campusId={campusId} rows={data.campuses} />
          </>
        )}
      </TabsContent>
      <TabsContent value="audit" className="min-w-0 space-y-4">
        <LiveAuditLogTable campusId={campusId || undefined} />
      </TabsContent>
    </Tabs>
  );
}

function AnalyticsHeader({
  overview,
  data,
  loading,
  period,
  setPeriod,
}: {
  overview: boolean;
  data?: AdminAnalytics;
  loading: boolean;
  period: AnalyticsPeriod;
  setPeriod: (period: AnalyticsPeriod) => void;
}) {
  return (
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
        {overview && <AnalyticsSummary data={data} loading={loading} />}
      </div>
    </header>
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

function AnalyticsCampusFilter({
  master,
  campusId,
  select,
}: {
  master: ReturnType<typeof useApiResource<Awaited<ReturnType<typeof getPublicMasterData>>>>;
  campusId: string;
  select: (id: string) => void;
}) {
  if (master.result.status !== "ready" || !master.result.value.campuses?.length) return null;
  return (
    <Choice
      label="วิทยาเขต"
      value={campusId || "all"}
      onChange={(id) => select(id === "all" ? "" : id)}
      options={[
        { value: "all", label: "ทุกวิทยาเขต" },
        ...master.result.value.campuses.map((campus) => ({
          value: campus.id,
          label: campus.nameTh,
        })),
      ]}
    />
  );
}

function CampusComparison({
  global,
  campusId,
  rows,
}: {
  global: boolean;
  campusId: string;
  rows: AdminAnalytics["campuses"];
}) {
  if (!global || campusId || !rows?.length) return null;
  return (
    <section className="campus-panel grid gap-3 p-4">
      <h2 className="font-semibold">เปรียบเทียบรายวิทยาเขต</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">วิทยาเขต</th>
              <th className="p-2">เรื่อง</th>
              <th className="p-2">รายงาน</th>
              <th className="p-2">ผู้ได้รับผลกระทบ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.campusId} className="border-b">
                <th className="p-2 text-left">{row.name}</th>
                <td className="p-2 tabular-nums">{row.ticketCount}</td>
                <td className="p-2 tabular-nums">{row.reportCount}</td>
                <td className="p-2 tabular-nums">{row.affectedUserCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
