import Image from "next/image";
import Link from "next/link";
import { CheckCircle2, ExternalLink, ImageIcon, MapPin } from "lucide-react";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ReportImage, Ticket } from "@/types/domain";

export function SimilarTicketCard({
  ticket,
  ranking,
  hinted = false,
  photo,
  category,
  reportCount,
  selected,
  disabled,
  onSelect,
  href = `/tickets/${ticket.ticketNumber}`,
}: {
  ticket: Pick<Ticket, "ticketNumber" | "status" | "severity" | "title" | "location">;
  href?: string;
  hinted?: boolean;
  ranking?: { rank: number; similarity: number };
  photo?: Pick<ReportImage, "url" | "alt">;
  category: string;
  reportCount: number;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const score = Math.round(ranking?.similarity ?? 0);
  function matchTone() {
    if (score >= 65) return "success";
    if (score >= 40) return "warning";
    return "neutral";
  }

  const tone = matchTone();

  return (
    <li
      data-selected={selected}
      className="campus-panel grid min-w-0 gap-2.5 p-3 transition-colors data-[selected=true]:border-primary! data-[selected=true]:border-l-4! data-[selected=true]:bg-(--color-brand-soft)/45!"
    >
      {(hinted || ranking) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {hinted && <Badge variant="outline">เรื่องที่ผู้แจ้งระบุ · คำแนะนำเบื้องต้น</Badge>}
          {ranking && (
            <Badge
              variant="outline"
              data-tone={tone}
              className="max-w-full whitespace-normal tabular-nums"
            >
              อันดับ {ranking.rank} · ความคล้าย {score}%
            </Badge>
          )}
        </div>
      )}
      <div className="grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-3">
        <div className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground">
          {photo ? (
            <Image
              unoptimized
              src={photo.url}
              alt={photo.alt}
              fill
              sizes="56px"
              className="object-cover"
            />
          ) : (
            <ImageIcon size={18} aria-hidden="true" />
          )}
        </div>
        <div className="grid min-w-0 gap-1 wrap-anywhere">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground tabular-nums" translate="no">
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
          </div>
          <h4 className="line-clamp-2 text-sm font-semibold leading-snug">{ticket.title}</h4>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <MapPin size={13} className="shrink-0" aria-hidden="true" />
              {ticket.location.locationName}
            </span>
            <span>·</span>
            <span>{category}</span>
            <span>·</span>
            <span className="tabular-nums">{reportCount} รายงาน</span>
          </p>
        </div>
      </div>
      <SimilarTicketActions
        {...{ selected, disabled, onSelect, href }}
        ticketNumber={ticket.ticketNumber}
      />
    </li>
  );
}

function SimilarTicketActions({
  selected,
  disabled,
  onSelect,
  href,
  ticketNumber,
}: {
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  href: string;
  ticketNumber: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
      <Button
        type="button"
        size="sm"
        variant={selected ? "default" : "outline"}
        className="min-h-11 transition-[scale]"
        aria-pressed={selected}
        disabled={disabled}
        onClick={onSelect}
      >
        <CheckCircle2 aria-hidden="true" />
        {selected ? "เลือกแล้ว" : "เลือกเรื่องนี้"}
        <span className="sr-only"> {ticketNumber}</span>
      </Button>
      <Link
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-[1.5px] focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        ดูรายละเอียดเรื่อง <ExternalLink size={14} className="shrink-0" aria-hidden="true" />
        <span className="sr-only">เปิดในแท็บใหม่</span>
      </Link>
    </div>
  );
}
