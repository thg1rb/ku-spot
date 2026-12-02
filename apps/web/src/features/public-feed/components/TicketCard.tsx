import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Image as ImageIcon, MapPin } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { formatThaiDateTime } from "@/lib/format";
import type { PrototypeState } from "@/data/seed";
import type { PublicTicketCard } from "@/lib/api/publicTickets";
import type { Ticket } from "@/types/domain";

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

type CardOptions = {
  eager?: boolean;
  action?: { href: string; label: string; primary?: boolean };
  badges?: ReactNode;
  horizontal?: boolean;
};

export function TicketCard(
  props: CardOptions &
    ({ ticket: PublicTicketCard; state?: undefined } | { ticket: Ticket; state: PrototypeState }),
) {
  const { eager = false, action, badges, horizontal = false, ticket } = props;
  const live = "reportCount" in ticket;
  const reports =
    props.state?.reports.filter(
      (report) => report.ticketId === ticket.id && report.status === "CONFIRMED",
    ) ?? [];
  const thumbnailUrl = live ? ticket.thumbnailUrl : reports[0]?.images[0]?.url;
  const category = live
    ? ticket.categoryName
    : props.state?.categories.find((item) => item.id === ticket.categoryId)?.name;
  const affected = live
    ? ticket.affectedCount
    : (props.state?.affected.filter((item) => item.ticketId === ticket.id).length ?? 0);
  const reportCount = live ? ticket.reportCount : reports.length;
  return (
    <Card
      className={cn(
        "group relative min-w-0 gap-0 overflow-hidden rounded-lg border border-border bg-card py-0 transition-colors duration-150 hover:border-[var(--color-border-strong)] has-[.card-link:focus-visible]:border-ring has-[.card-link:focus-visible]:ring-2 has-[.card-link:focus-visible]:ring-ring/20",
        horizontal && "sm:grid sm:grid-cols-[minmax(10rem,1fr)_minmax(0,2fr)]",
      )}
    >
      <div
        className={cn(
          "relative grid aspect-[16/10] place-items-center overflow-hidden border-b border-border bg-muted",
          horizontal && "sm:aspect-auto sm:min-h-44 sm:border-r sm:border-b-0",
        )}
      >
        {thumbnailUrl ? (
          <Image
            unoptimized
            src={thumbnailUrl}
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
            {action ? (
              <h2 className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">
                {ticket.title}
              </h2>
            ) : (
              <Link
                href={`/tickets/${ticket.ticketNumber}`}
                className="card-link flex min-h-11 items-center text-[15px] font-semibold leading-snug text-foreground outline-none transition-colors group-hover:text-primary focus-visible:text-primary after:absolute after:inset-0"
              >
                <span className="line-clamp-2">{ticket.title}</span>
              </Link>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="mt-auto grid gap-2.5 px-3.5 pb-3.5 pt-2 text-xs text-muted-foreground">
          <p className="flex items-start gap-1.5">
            <MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="line-clamp-1">{ticket.location.locationName}</span>
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <SeverityBadge level={ticket.severity} />
            <CategoryBadge categoryId={ticket.categoryId} name={category ?? "—"} />
            {badges}
          </div>
          <div className="grid gap-1 border-t border-border/70 pt-2.5 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <span>
                {reportCount} รายงาน · {affected} ผู้ได้รับผลกระทบ
              </span>
              <span>{ticket.departments.length} หน่วยงาน</span>
            </div>
            <p className="text-[11px]">{formatThaiDateTime(ticket.confirmedAt)}</p>
          </div>
          {action && (
            <Button
              asChild
              variant={action.primary ? "default" : "outline"}
              className="justify-self-start"
            >
              <Link href={action.href}>
                {action.label}
                <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          )}
        </CardContent>
      </div>
    </Card>
  );
}
