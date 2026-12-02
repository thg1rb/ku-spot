"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerMerge } from "./LiveReviewerMerge";

export default function ReviewerMergeScreen({
  initialSource,
  initialTarget,
}: {
  initialSource?: string;
  initialTarget?: string;
}) {
  return (
    <ReviewerAccess path="/reviewer/tickets/merge">
      {(userId) => (
        <LiveReviewerMerge
          key={`${userId}:${initialSource ?? ""}:${initialTarget ?? ""}`}
          initialSource={initialSource}
          initialTarget={initialTarget}
        />
      )}
    </ReviewerAccess>
  );
}
