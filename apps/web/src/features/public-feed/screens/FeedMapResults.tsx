import type { Campus } from "@/types/domain";
import Image from "next/image";
import Link from "next/link";
import { CampusMap } from "@/features/map";
import { groupMapMarkers, ticketPinPalettes } from "@/features/map/mapMarkers";
import { type PublicMapMarker } from "@/lib/api/publicTickets";
import { Image as ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeverityBadge, StatusBadge, ticketStatusLabels } from "@/components/shared/Badges";
import { CategoryBadge } from "../components/TicketCard";

const mapLegendItems = [
  { label: ticketStatusLabels.CONFIRMED, palette: ticketPinPalettes.CONFIRMED },
  { label: ticketStatusLabels.IN_PROGRESS, palette: ticketPinPalettes.IN_PROGRESS },
  { label: `${ticketStatusLabels.RESOLVED} (ทั้งหมด)`, palette: ticketPinPalettes.RESOLVED },
];

function MapTicketPreviewCard({ ticket }: { ticket: PublicMapMarker }) {
  const titleId = `map-ticket-title-${ticket.ticketNumber}`;
  return (
    <section
      className="grid gap-4 rounded-md border border-border bg-muted/40 p-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-start"
      aria-labelledby={titleId}
    >
      <div className="relative grid aspect-[16/10] w-full place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground sm:aspect-[4/3]">
        {ticket.thumbnailUrl ? (
          <Image
            unoptimized
            src={ticket.thumbnailUrl}
            alt={`ภาพประกอบ ${ticket.title}`}
            fill
            sizes="(min-width: 640px) 192px, 100vw"
            className="object-cover"
          />
        ) : (
          <ImageIcon size={22} className="text-muted-foreground/40" aria-hidden="true" />
        )}
      </div>
      <div className="grid min-w-0 gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">{ticket.ticketNumber}</span>
        <h3 id={titleId} className="font-semibold">
          {ticket.title}
        </h3>
        <div className="flex flex-wrap gap-2">
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
          <CategoryBadge categoryId={ticket.categoryId} name={ticket.categoryName} />
        </div>
        <p className="text-sm">{ticket.locationName}</p>
        <p className="text-sm text-muted-foreground">
          {ticket.reportCount} รายงาน · {ticket.affectedCount} ผู้ได้รับผลกระทบ
        </p>
        <Button asChild variant="outline" className="justify-self-start">
          <Link href={`/tickets/${encodeURIComponent(ticket.ticketNumber)}`}>ดูรายละเอียดเรื่อง</Link>
        </Button>
      </div>
    </section>
  );
}

export function FeedMapResults({
  campus,
  mapPins,
  setSelectedKey,
  selectedGroup,
}: {
  campus?: Campus;
  mapPins: {
    id: string;
    lat: number;
    lng: number;
    label: string;
    color: string;
    stroke: string;
    textColor: string;
    count: number;
    selected: boolean;
  }[];
  setSelectedKey: (key: string | undefined) => void;
  selectedGroup: ReturnType<typeof groupMapMarkers>[number] | undefined;
}) {
  return (
    <section className="campus-panel grid gap-3 p-3">
      <CampusMap campus={campus} pins={mapPins} onSelect={setSelectedKey} />
      <ul
        aria-label="คำอธิบายสีหมุดบนแผนที่"
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
      >
        {mapLegendItems.map((item) => (
          <li key={item.label} className="inline-flex items-center gap-1.5">
            <span
              className="size-2.5 shrink-0 rounded-full border"
              style={{
                backgroundColor: item.palette.color,
                borderColor: item.palette.stroke,
              }}
              aria-hidden="true"
            />
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
      <div aria-live="polite">
        {selectedGroup &&
          (selectedGroup.tickets.length === 1 ? (
            <MapTicketPreviewCard ticket={selectedGroup.tickets[0]} />
          ) : (
            <section className="grid gap-3" aria-labelledby="map-location-title">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-3">
                <h3 id="map-location-title" className="text-sm font-semibold text-foreground">
                  {selectedGroup.locationName}{" "}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    ({selectedGroup.tickets.length} เรื่อง)
                  </span>
                </h3>
              </div>
              <div className="grid gap-3">
                {selectedGroup.tickets.map((item) => (
                  <MapTicketPreviewCard key={item.id} ticket={item} />
                ))}
              </div>
            </section>
          ))}
      </div>
    </section>
  );
}
