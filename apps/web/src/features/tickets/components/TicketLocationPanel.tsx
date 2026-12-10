import type { ComponentProps } from "react";
import { MapPin } from "lucide-react";
import { CampusMap } from "@/features/map";
import { cn } from "@/lib/utils";

export function TicketLocationPanel({
  position,
  mapPoint,
  locationText,
  summary,
  wrapLocation,
}: {
  position: { lat: number; lng: number };
  mapPoint: ComponentProps<typeof CampusMap>["point"];
  locationText: string;
  summary: string;
  wrapLocation?: boolean;
}) {
  return (
    <section className="campus-panel grid min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold text-foreground">รายละเอียดปัญหาและพิกัด</h2>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
        </span>
      </div>
      <div className="grid gap-4 p-4 sm:p-5">
        {summary && (
          <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
            {summary}
          </p>
        )}
        <div className={cn("grid gap-2.5", summary && "border-t border-border pt-4")}>
          <p
            className={cn(
              "flex items-start gap-1.5 text-sm font-medium text-foreground",
              wrapLocation && "[overflow-wrap:anywhere]",
            )}
          >
            <MapPin
              size={15}
              className="mt-0.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span>{locationText}</span>
          </p>
          <CampusMap point={mapPoint} />
        </div>
      </div>
    </section>
  );
}
