"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerQueue } from "./LiveReviewerQueue";

export default function ReviewerQueueScreen() {
  return (
    <ReviewerAccess path="/reviewer">
      {(userId) => <LiveReviewerQueue key={userId} />}
    </ReviewerAccess>
  );
}
