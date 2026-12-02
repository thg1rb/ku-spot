"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerTicket } from "./LiveReviewerTicket";

export default function ReviewerTicketScreen({ ticketNumber }: { ticketNumber: string }) {
  return (
    <ReviewerAccess path={`/reviewer/tickets/${ticketNumber}`}>
      {(userId) => <LiveReviewerTicket ticketNumber={ticketNumber} key={userId} />}
    </ReviewerAccess>
  );
}
