import { TicketWorkspaceIdentity } from "@/features/tickets/components/TicketWorkspaceIdentity";
import {
  DepartmentHeaderMetric,
  DepartmentHeaderName,
  DepartmentSummaryHeader,
} from "../components/DepartmentSummaryHeader";
import Link from "next/link";
import { CheckCircle2, Clock, ExternalLink, FileText, MapPin, Tag, Users } from "lucide-react";
import { DepartmentWorkBadge } from "../components/DepartmentWorkBadge";
import { Button } from "@/components/ui/button";
import { type DepartmentTicket } from "@/lib/api/department";
import { formatThaiDateTime } from "@/lib/format";

export function DepartmentTicketHeader({
  ticket,
  locationText,
}: {
  ticket: DepartmentTicket;
  locationText: string;
}) {
  return (
    <DepartmentSummaryHeader
      sidebar={
        <div className="flex flex-col border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <dl className="grid grid-cols-2 divide-x divide-border border-b border-border">
            <DepartmentHeaderMetric icon={FileText} label="รายงานที่ยืนยัน" valueClass="text-2xl" roomy>
              {ticket.confirmedReportCount}
            </DepartmentHeaderMetric>
            <DepartmentHeaderMetric icon={Users} label="ผู้ได้รับผลกระทบ" valueClass="text-2xl" roomy>
              {ticket.affectedCount}
            </DepartmentHeaderMetric>
          </dl>
          <div className="grid gap-2 p-4">
            <DepartmentWorkBadge
              status={ticket.status}
              completed={ticket.myAssignment.isCompleted}
            />
            <Button asChild variant="outline" className="w-full justify-center">
              <Link href={`/tickets/${ticket.ticketNumber}`}>
                เปิดรายละเอียดสาธารณะ
                <ExternalLink aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      }
    >
      <TicketWorkspaceIdentity
        ticket={ticket}
        eyebrow={<DepartmentHeaderName name={ticket.myAssignment.departmentName} />}
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 pt-3.5 text-xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <Tag size={14} className="shrink-0" aria-hidden="true" />
          {ticket.categoryName}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <MapPin size={14} className="shrink-0" aria-hidden="true" />
          {locationText}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock size={14} className="shrink-0" aria-hidden="true" />
          ยืนยันเมื่อ {formatThaiDateTime(ticket.confirmedAt)}
        </span>
        {ticket.resolvedAt && (
          <span className="inline-flex items-center gap-1.5 text-foreground">
            <CheckCircle2
              size={14}
              className="shrink-0 text-[var(--color-success)]"
              aria-hidden="true"
            />
            แก้ไขเสร็จเมื่อ {formatThaiDateTime(ticket.resolvedAt)}
          </span>
        )}
      </div>
    </DepartmentSummaryHeader>
  );
}
