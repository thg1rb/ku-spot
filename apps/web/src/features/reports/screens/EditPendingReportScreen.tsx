"use client";

import { useCallback, useState } from "react";
import { BackButton } from "@/components/shared/BackButton";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { ApiError } from "@/lib/api/client";
import { getReport, listMyReports } from "@/lib/api/reports";
import { useApiResource } from "@/lib/api/useApiResource";
import { usePrototype } from "@/lib/store/PrototypeStore";
import type { Report } from "@/types/domain";
import { ReportForm } from "../components/ReportForm";
import { ReporterAccess, ReportLoadError } from "../components/ReporterAccess";
import { asReport } from "../liveReport";

function EditReportLoading() {
  return (
    <PageFrame>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดข้อมูลรายงาน…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
          <div className="grid gap-2">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-80" />
          </div>
          <Skeleton className="h-6 w-40 rounded-full" />
        </div>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Skeleton className="h-[28rem] w-full rounded-lg" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

function EditForm({ original, live }: { original?: Report; live?: boolean }) {
  if (!original)
    return (
      <PageFrame>
        <BackButton href="/my-reports" label="กลับรายงานของฉัน" />
        <EmptyState title="ไม่พบรายงานที่รอการตรวจสอบและแก้ไขได้" />
      </PageFrame>
    );
  return (
    <PageFrame>
      <BackButton
        href="/my-reports"
        label="กลับรายงานของฉัน"
        breadcrumb={{ parent: "รายงานของฉัน", current: `แก้ไข ${original.reportNumber}` }}
      />
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
            แก้ไขรายงานที่รอตรวจสอบ
          </h1>
          <p className="text-sm text-muted-foreground">
            {live
              ? "ผู้ตรวจสอบจะเห็นข้อมูลรายงานเวอร์ชันล่าสุด"
              : "หลังบันทึก ระบบ AI จะวิเคราะห์ข้อมูลล่าสุดและส่งผลให้ผู้ตรวจสอบพิจารณาอีกครั้ง"}
          </p>
        </div>
        <Badge variant="outline" data-tone="info" className="tabular-nums">
          {original.reportNumber} · เวอร์ชัน {original.version}
        </Badge>
      </header>
      <ReportForm existing={original} edit live={live} />
    </PageFrame>
  );
}

function DemoEditForm({ reportNumber }: { reportNumber: string }) {
  const { state, user } = usePrototype();
  const [original] = useState(() =>
    state?.reports.find(
      (item) =>
        item.reportNumber === reportNumber &&
        item.reporterId === user?.id &&
        item.status === "PENDING_REVIEW",
    ),
  );
  return <EditForm original={original} />;
}

function LiveEditForm({ reportNumber, userId }: { reportNumber: string; userId: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const page = await listMyReports({ reportNumber }, signal);
      const match = page.items.find(
        (report) => report.reportNumber === reportNumber && report.status === "PENDING_REVIEW",
      );
      return match ? getReport(match.id, signal) : null;
    },
    [reportNumber],
  );
  const { result, reload } = useApiResource(load);
  if (result.status === "loading") return <EditReportLoading />;
  if (result.status === "error") {
    if (result.error instanceof ApiError && result.error.status === 404) return <EditForm />;
    return <ReportLoadError error={result.error} reload={reload} />;
  }
  const report = result.value;
  return (
    <EditForm
      live
      original={
        report?.status === "PENDING_REVIEW" && report.reporterId === userId
          ? asReport(report)
          : undefined
      }
    />
  );
}

export default function EditPendingReportScreen({ reportNumber }: { reportNumber: string }) {
  return (
    <ReporterAccess write path={`/my-reports/${encodeURIComponent(reportNumber)}/edit`}>
      {({ live, userId }) =>
        live ? (
          <LiveEditForm
            key={`${userId}:${reportNumber}`}
            reportNumber={reportNumber}
            userId={userId}
          />
        ) : (
          <DemoEditForm key={`${userId}:${reportNumber}`} reportNumber={reportNumber} />
        )
      }
    </ReporterAccess>
  );
}
