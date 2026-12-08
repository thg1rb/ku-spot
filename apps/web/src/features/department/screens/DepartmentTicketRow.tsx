import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Clock, FileText, ImageIcon, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { type DepartmentTicketCard } from "@/lib/api/department";
import { DepartmentWorkBadge } from "../components/DepartmentWorkBadge";
import { formatThaiDateTime } from "@/lib/format";

export function DepartmentTicketRow({ ticket }: { ticket: DepartmentTicketCard }) {
  return (
    <li className="campus-panel campus-result grid min-w-0 gap-4 p-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-4 lg:grid-cols-[10rem_minmax(0,1fr)_auto] lg:items-center">
      <div className="relative grid aspect-[16/9] w-full place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground sm:aspect-[4/3]">
        {ticket.thumbnailUrl ? (
          <Image
            src={ticket.thumbnailUrl}
            alt=""
            unoptimized
            fill
            sizes="(min-width: 1024px) 160px, (min-width: 640px) 144px, 100vw"
            className="object-cover"
          />
        ) : (
          <ImageIcon size={22} className="text-muted-foreground/40" aria-hidden="true" />
        )}
      </div>

      <div className="grid min-w-0 content-start gap-2 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="font-mono text-xs font-medium text-muted-foreground tabular-nums"
            translate="no"
          >
            {ticket.ticketNumber}
          </span>
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
          <DepartmentWorkBadge status={ticket.status} completed={ticket.myDepartmentCompleted} />
        </div>

        <h2 className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground">
          {ticket.title}
        </h2>

        {ticket.summary && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{ticket.summary}</p>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>{ticket.categoryName}</span>
          <span className="inline-flex items-center gap-1">
            <MapPin size={13} className="shrink-0" aria-hidden="true" />
            {ticket.location.locationName}
          </span>
          <span className="inline-flex items-center gap-1">
            <FileText size={13} className="shrink-0" aria-hidden="true" />
            {ticket.confirmedReportCount} รายงาน
          </span>
          <span className="inline-flex items-center gap-1">
            <Users size={13} className="shrink-0" aria-hidden="true" />
            {ticket.affectedCount} ผู้ได้รับผลกระทบ
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock size={13} className="shrink-0" aria-hidden="true" />
            {formatThaiDateTime(ticket.confirmedAt)}
          </span>
        </div>

        {ticket.departments.length > 1 && (
          <ul className="flex flex-wrap gap-1.5">
            {ticket.departments.map((dept) => (
              <li key={dept.departmentId}>
                <Badge
                  variant="secondary"
                  className="rounded-sm border border-border bg-muted px-2 py-0.5 text-muted-foreground"
                >
                  {dept.departmentName}
                  {dept.isCompleted ? " · เสร็จแล้ว" : ""}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 items-center lg:justify-end">
        <Button asChild variant="outline">
          <Link href={`/department/tickets/${ticket.ticketNumber}`}>
            เปิดงาน {ticket.ticketNumber}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </li>
  );
}
