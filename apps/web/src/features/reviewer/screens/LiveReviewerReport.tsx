"use client";

import { useCallback } from "react";
import { BackButton } from "@/components/shared/BackButton";
import { PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { getPublicMasterData, type PublicMasterData } from "@/lib/api/masterdata";
import { listReviewerQueue, type ReviewerQueueItem } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { ReviewerReportHeader } from "../components/ReviewDecisionPrimitives";
import {
  ReviewerError,
  ReviewerSelfReportedAccessDenied,
  reviewerErrorIs,
  ReviewerNotFound,
  validReviewerNumber,
  reviewerErrorMessage,
} from "../liveReviewer";

import { ReportEvidencePanel } from "./ReportEvidencePanel";

import { LiveReviewWorkspace } from "./LiveReviewWorkspace";

function ReviewerReportLoading() {
  return (
    <PageFrame wide>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายงาน…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-36 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
          <Skeleton className="h-96 w-full rounded-lg" />
          <Skeleton className="h-96 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

export function LiveReviewerReport({ reportNumber }: { reportNumber: string }) {
  if (!validReviewerNumber(reportNumber, "RPT")) return <ReviewerNotFound record="report" />;
  return <ReviewerReportResource reportNumber={reportNumber} />;
}

function ReviewerReportResource({ reportNumber }: { reportNumber: string }) {
  const resource = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listReviewerQueue({ reportNumber }, signal).then(({ items }) => items[0]),
      [reportNumber],
    ),
  );
  function currentReport() {
    if (resource.result.status === "ready") return resource.result.value;
    if (resource.isRefreshing) return resource.previousValue;
    return undefined;
  }

  const report = currentReport();
  const campusId = report?.campusId;
  const loadMaster = useCallback(
    (signal: AbortSignal) => getPublicMasterData(signal, campusId),
    [campusId],
  );
  const master = useApiResource(loadMaster, !!report);
  if (
    resource.result.status === "error" &&
    reviewerErrorIs(resource.result.error, "SEPARATION_OF_DUTIES_VIOLATION")
  ) {
    return <ReviewerSelfReportedAccessDenied />;
  }
  if (resource.result.status === "loading" && !resource.isRefreshing)
    return <ReviewerReportLoading />;
  function renderReviewerReport() {
    if (resource.result.status === "error")
      return (
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      );
    if (report)
      return (
        <ReportReview
          report={report}
          master={master}
          reload={resource.reload}
          refreshing={resource.isRefreshing}
        />
      );
    return <EmptyState title="ไม่พบรายงานรอตรวจสอบ" />;
  }

  return (
    <PageFrame wide>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: reportNumber }}
      />
      {renderReviewerReport()}
    </PageFrame>
  );
}

function ReportReview({
  report,
  master,
  reload,
  refreshing,
}: {
  report: ReviewerQueueItem;
  master: ReturnType<typeof useApiResource<PublicMasterData>>;
  reload: () => void;
  refreshing: boolean;
}) {
  const masterData = master.result.status === "ready" ? master.result.value : master.previousValue;
  return (
    <>
      <ReviewerReportHeader
        reportNumber={report.reportNumber}
        status="PENDING_REVIEW"
        version={report.version}
        title={report.title}
        reporterUsername={report.reporterUsername}
        submittedAt={report.submittedAt}
        imageCount={report.images.length}
        locationName={report.location.locationName}
      />
      {masterData ? (
        <LiveReviewWorkspace
          key={`${report.id}:${report.version}`}
          report={report}
          data={masterData}
          reload={reload}
          refreshing={refreshing}
        />
      ) : (
        <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
          <ReportEvidencePanel report={report} />
          {master.result.status === "error" ? (
            <ReviewerError
              message={reviewerErrorMessage(master.result.error)}
              retry={master.reload}
            />
          ) : (
            <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-44" />
          )}
        </div>
      )}
    </>
  );
}
