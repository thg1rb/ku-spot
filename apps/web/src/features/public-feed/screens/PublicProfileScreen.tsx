"use client";

import { useCallback, useState } from "react";
import { CampusHistoryFilter } from "@/features/reports/components/CampusHistoryFilter";
import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { UserRound } from "lucide-react";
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
      <CampusHeading title={`@${person.username}`} context="โปรไฟล์ผู้ใช้งาน" icon={UserRound} />
      <CampusHistoryFilter
        value={campusId}
        onChange={(value) => {
          setCampusId(value);
          setPage(1);
        }}
      />
      <h2>รายงานที่ยืนยันแล้ว ({person.confirmedReportCount})</h2>
      {reports.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {reports.map((report) => (
            <ReportPreview report={report} username={person.username} key={report.id} />
          ))}
        </div>
      ) : (
        <EmptyState title="ยังไม่มีรายงานที่ยืนยันแล้ว" />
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
