"use client";

import { type ReviewerQueueItem } from "@/lib/api/reviewer";
import { ReportEvidenceDossier } from "../components/ReviewDecisionPrimitives";
import { reviewerImages, reviewerLocation } from "../liveReviewer";

export function ReportEvidencePanel({ report }: { report: ReviewerQueueItem }) {
  return (
    <ReportEvidenceDossier
      title={report.title}
      reporterUsername={report.reporterUsername}
      submittedAt={report.submittedAt}
      updatedAt={report.updatedAt}
      requestedTargetTicketNumber={report.requestedTargetTicketNumber}
      description={report.description}
      images={reviewerImages(report.images)}
      campusId={report.campusId}
      location={reviewerLocation(report.location)}
    />
  );
}
