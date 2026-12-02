"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerReport } from "./LiveReviewerReport";

export default function ReviewerReportScreen({ reportNumber }: { reportNumber: string }) {
  return (
    <ReviewerAccess path={`/reviewer/reports/${reportNumber}`}>
      {(userId) => (
        <LiveReviewerReport reportNumber={reportNumber} key={`${userId}:${reportNumber}`} />
      )}
    </ReviewerAccess>
  );
}
