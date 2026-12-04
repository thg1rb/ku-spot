"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerSplit } from "./LiveReviewerSplit";

export default function ReviewerSplitScreen({ ticketNumber }: { ticketNumber: string }) {
  return (
    <ReviewerAccess path={`/reviewer/tickets/${ticketNumber}/split`}>
      {(userId) => (
        <LiveReviewerSplit key={`${userId}:${ticketNumber}`} ticketNumber={ticketNumber} />
      )}
    </ReviewerAccess>
  );
}
