"use client";

import { useCallback, useState } from "react";
import { CampusHistoryChoice } from "@/components/shared/CampusChoice";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/shared/BackButton";
import { publicFeedPath } from "@/features/auth";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageFrame } from "@/components/shared/Controls";
import { ReportPreview } from "@/features/reports";
import { ApiError, type PageSize } from "@/lib/api/client";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { getPublicUserProfile } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";

export default function PublicProfileScreen({ username }: { username: string }) {
  const [campusId, setCampusId] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const load = useCallback(
    (signal: AbortSignal) =>
      getPublicUserProfile(username, { page, pageSize, campusId: campusId || undefined }, signal),
    [username, page, pageSize, campusId],
  );
  const { result, reload, previousValue } = useApiResource(load);
  if (result.status === "loading" && !previousValue) return <ReportLoading />;
  if (result.status === "error") {
    if (!(result.error instanceof ApiError && result.error.status === 404))
      return (
        <PageFrame>
          <LoadErrorState
            resource="profile"
            error={result.error}
            reload={reload}
            header={<BackButton href={publicFeedPath} label="กลับรายการปัญหา" />}
          />
        </PageFrame>
      );
    return (
      <PageFrame>
        <BackButton href={publicFeedPath} label="กลับรายการปัญหา" />
        <EmptyState title="ไม่พบโปรไฟล์ผู้ใช้งานนี้" />
      </PageFrame>
    );
  }
  const person = result.status === "ready" ? result.value : previousValue;
  if (!person) return <ReportLoading />;
  const reports = person.items;
  return (
    <PageFrame>
      <BackButton
        href={publicFeedPath}
        label="กลับรายการปัญหา"
        breadcrumb={{ parent: "รายการปัญหา", current: `@${person.username}` }}
      />
      <PublicProfileHeader username={person.username} count={person.confirmedReportCount} />
      <section
        className="campus-panel flex flex-wrap items-end justify-between gap-3 p-4"
        aria-labelledby="confirmed-reports-heading"
      >
        <h2 id="confirmed-reports-heading" className="self-center text-lg font-semibold">
          รายงานที่ยืนยันแล้ว
        </h2>
        <div className="w-full min-w-0 sm:w-56">
          <CampusHistoryChoice
            value={campusId}
            onChange={(value) => {
              setCampusId(value);
              setPage(1);
            }}
          />
        </div>
      </section>
      {reports.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {reports.map((report) => (
            <ReportPreview report={report} username={person.username} key={report.id} />
          ))}
        </div>
      ) : (
        <EmptyState title={campusId ? "ไม่พบรายงานที่ยืนยันแล้วในวิทยาเขตนี้" : "ยังไม่มีรายงานที่ยืนยันแล้ว"}>
          {campusId && (
            <Button
              variant="outline"
              onClick={() => {
                setCampusId("");
                setPage(1);
              }}
            >
              ล้างตัวกรอง
            </Button>
          )}
        </EmptyState>
      )}
      <PaginationBar
        page={page}
        size={pageSize}
        total={person.confirmedReportCount}
        onPage={setPage}
        onSize={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />
    </PageFrame>
  );
}

function PublicProfileHeader({ username, count }: { username: string; count: number }) {
  return (
    <header className="grid overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-center gap-3 p-5 sm:p-6">
        <Avatar size="lg" aria-hidden="true">
          <AvatarFallback className="bg-primary text-primary-foreground">
            {username.slice(0, 1).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">@{username}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">โปรไฟล์ผู้ใช้งานในระบบ มก.</p>
        </div>
      </div>
      <dl className="grid content-center gap-1 border-t border-border bg-muted/35 px-5 py-4 sm:border-t-0 sm:border-l">
        <dt className="text-sm text-muted-foreground">จำนวนรายงานที่ยืนยันแล้ว</dt>
        <dd className="text-xl font-semibold tabular-nums">{count}</dd>
      </dl>
    </header>
  );
}
