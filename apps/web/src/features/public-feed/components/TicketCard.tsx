import Image from "next/image";
import Link from "next/link";
import { Image as ImageIcon, MapPin } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { formatThaiDateTime } from "@/lib/format";
import type { PublicTicketCard } from "@/lib/api/publicTickets";

export function CategoryBadge({ name }: { categoryId: string; name: string }) {
  return (
    <Badge
      variant="secondary"
      className="max-w-full rounded-sm border border-border bg-muted px-2 py-0.5 whitespace-normal text-muted-foreground"
    >
      {name}
    </Badge>
  );
}

export const ticketGrid =
  "grid grid-cols-1 gap-3 min-[600px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 lg:gap-4 xl:grid-cols-5";

export function TicketCard({
  eager = false,
  ticket,
}: {
  eager?: boolean;
  ticket: PublicTicketCard;
}) {
  return (
    <Card className="group relative min-w-0 gap-0 overflow-hidden rounded-lg border border-border bg-card py-0 transition-colors duration-150 hover:border-[var(--color-border-strong)] has-[.card-link:focus-visible]:border-ring has-[.card-link:focus-visible]:ring-2 has-[.card-link:focus-visible]:ring-ring/20">
      <div className="relative grid aspect-[16/10] place-items-center overflow-hidden border-b border-border bg-muted">
        {ticket.thumbnailUrl ? (
          <Image
            unoptimized
            src={ticket.thumbnailUrl}
            alt=""
            loading={eager ? "eager" : "lazy"}
            fill
            sizes="(min-width: 1280px) 20vw, (min-width: 600px) 33vw, 100vw"
            className="object-cover"
          />
        ) : (
          <ImageIcon size={22} className="text-muted-foreground/35" aria-hidden="true" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <CardHeader className="gap-2 px-3.5 pt-3.5">
          <CardDescription className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <span>{ticket.ticketNumber}</span>
            <StatusBadge status={ticket.status} />
          </CardDescription>
          <CardTitle>
            <Link
              href={`/tickets/${ticket.ticketNumber}`}
              className="card-link flex min-h-11 items-center text-[15px] font-semibold leading-snug text-foreground outline-none transition-colors group-hover:text-primary focus-visible:text-primary after:absolute after:inset-0"
            >
              <span className="line-clamp-2">{ticket.title}</span>
            </Link>
          </CardTitle>
        </CardHeader>
        <CardContent className="mt-auto grid gap-2.5 px-3.5 pb-3.5 pt-2 text-xs text-muted-foreground">
          <p className="flex items-start gap-1.5">
            <MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="line-clamp-1">{ticket.location.locationName}</span>
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <SeverityBadge level={ticket.severity} />
            <CategoryBadge categoryId={ticket.categoryId} name={ticket.categoryName ?? "—"} />
            {ticket.campusName && (
              <span className="rounded-md border px-1.5 py-0.5 text-xs">{ticket.campusName}</span>
            )}
          </div>
          <div className="grid gap-1 border-t border-border/70 pt-2.5 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <span>
                {ticket.reportCount} รายงาน · {ticket.affectedCount} ผู้ได้รับผลกระทบ
              </span>
              <span>{ticket.departments.length} หน่วยงาน</span>
            </div>
            <p className="text-[11px]">{formatThaiDateTime(ticket.confirmedAt)}</p>
          </div>
        </CardContent>
      </div>
    </Card>
  );
}
