"use client";

import { useCallback, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLiveSession } from "@/features/auth/LiveSession";
import { CampusMap } from "@/features/map";
import { groupMapMarkers, ticketPinPalettes } from "@/features/map/mapMarkers";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { queryString } from "@/lib/api/client";
import { getPublicMasterData, type PublicMasterData } from "@/lib/api/masterdata";
import {
  listPublicMapTickets,
  listPublicTickets,
  type PublicFilters,
  type PublicMapMarker,
} from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import type { Severity } from "@/types/domain";
import { Image as ImageIcon, Info, List, ListFilter, Map, Plus, Search } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Choice,
  labelOptions,
  loginLink,
  namedOptions,
  PageFrame,
} from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { PaginationBar, type PageSize } from "@/components/shared/PaginationBar";
import {
  SeverityBadge,
  StatusBadge,
  severityLabels,
  ticketStatusLabels,
} from "@/components/shared/Badges";
import { isExclusiveAdmin } from "@/lib/domain/permissions";
import { CategoryBadge, TicketCard, ticketGrid } from "../components/TicketCard";

const active = ["CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION"];
const blank = {
  statuses: active,
  severity: "any",
  category: "any",
  department: "any",
  location: "any",
  from: "",
  to: "",
};
type Filters = typeof blank;
const anyOption = { value: "any", label: "ทั้งหมด" };

function FilterFields({
  state,
  value,
  onChange,
}: {
  state: PublicMasterData;
  value: Filters;
  onChange: (item: Filters) => void;
}) {
  return (
    <div className="grid gap-4">
      <fieldset className="flex flex-wrap gap-x-4">
        <legend className="mb-1 text-sm font-medium">สถานะเรื่อง</legend>
        {labelOptions(ticketStatusLabels).map(({ value: id, label }) => (
          <Label key={id} className="min-h-11">
            <Checkbox
              checked={value.statuses.includes(id)}
              onCheckedChange={(checked) =>
                onChange({
                  ...value,
                  statuses: checked
                    ? [...value.statuses, id]
                    : value.statuses.filter((status) => status !== id),
                })
              }
            />
            {label}
          </Label>
        ))}
      </fieldset>
      <div className="grid gap-3 min-[600px]:grid-cols-2 lg:grid-cols-3">
        <Choice
          label="ระดับความรุนแรง"
          options={[anyOption, ...labelOptions(severityLabels)]}
          value={value.severity}
          onChange={(severity) => onChange({ ...value, severity })}
        />
        <Choice
          label="ประเภทปัญหา"
          searchable
          searchPlaceholder="ค้นหาประเภทปัญหา…"
          options={[anyOption, ...namedOptions(state.categories)]}
          value={value.category}
          onChange={(category) => onChange({ ...value, category })}
        />
        <Choice
          label="หน่วยงาน"
          searchable
          searchPlaceholder="ค้นหาหน่วยงาน…"
          options={[anyOption, ...namedOptions(state.departments)]}
          value={value.department}
          onChange={(department) => onChange({ ...value, department })}
        />
        <Choice
          label="สถานที่"
          searchable
          searchPlaceholder="ค้นหาสถานที่…"
          options={[anyOption, ...namedOptions(state.locations)]}
          value={value.location}
          onChange={(location) => onChange({ ...value, location })}
        />
        <Label className="grid gap-2">
          ตั้งแต่วันที่
          <Input
            type="date"
            value={value.from}
            onChange={(event) => onChange({ ...value, from: event.target.value })}
          />
        </Label>
        <Label className="grid gap-2">
          ถึงวันที่
          <Input
            type="date"
            value={value.to}
            onChange={(event) => onChange({ ...value, to: event.target.value })}
          />
        </Label>
      </div>
    </div>
  );
}

const emptyMaster: PublicMasterData = { categories: [], departments: [], locations: [] };
const availableStatuses = Object.keys(ticketStatusLabels);

function FeedLoading({ map }: { map: boolean }) {
  if (map) {
    return (
      <div role="status" className="campus-panel p-3">
        <span className="sr-only">กำลังโหลดแผนที่ปัญหา…</span>
        <Skeleton className="h-[420px] w-full rounded-md" />
      </div>
    );
  }
  return (
    <div role="status" className={ticketGrid}>
      <span className="sr-only">กำลังโหลดรายการปัญหา…</span>
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className="grid overflow-hidden rounded-lg border border-border bg-card">
          <Skeleton className="aspect-[16/10] w-full rounded-none" />
          <div className="grid gap-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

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

export default function PublicFeedScreen({ mode = "feed" }: { mode?: "feed" | "map" }) {
  const map = mode === "map";
  const [selectedKey, setSelectedKey] = useState<string>();
  const params = useSearchParams();
  const { session } = useLiveSession();
  const user = session.user;
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const [filters, setFilters] = useState<Filters>(() => {
    const statuses = params
      .get("status")
      ?.split(",")
      .filter((status) => availableStatuses.includes(status));
    const severity = params.get("severity") ?? "";
    return {
      statuses: statuses?.length ? statuses : active,
      severity: severity in severityLabels ? severity : "any",
      category: params.get("categoryId") || "any",
      department: params.get("departmentId") || "any",
      location: params.get("locationId") || "any",
      from: params.get("dateFrom") || "",
      to: params.get("dateTo") || "",
    };
  });
  const [desktopFilters, setDesktopFilters] = useState(false);
  const [size, setSize] = useState<PageSize>(25);
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(query.trim());
  const master = useApiResource(getPublicMasterData);
  const state = master.result.status === "ready" ? master.result.value : emptyMaster;
  const filterQuery = useMemo<PublicFilters>(
    () => ({
      q: search,
      status: filters.statuses.join(","),
      severity: filters.severity === "any" ? undefined : (filters.severity as Severity),
      categoryId: filters.category === "any" ? undefined : filters.category,
      departmentId: filters.department === "any" ? undefined : filters.department,
      locationId: filters.location === "any" ? undefined : filters.location,
      dateFrom: filters.from,
      dateTo: filters.to,
    }),
    [filters, search],
  );
  const load = useCallback(
    (signal: AbortSignal) => listPublicTickets({ ...filterQuery, page, pageSize: size }, signal),
    [filterQuery, page, size],
  );
  const loadMap = useCallback(
    (signal: AbortSignal) => listPublicMapTickets(filterQuery, signal),
    [filterQuery],
  );
  const validRange = !filters.from || !filters.to || filters.from <= filters.to;
  const enabled = filters.statuses.length > 0 && validRange;
  const feed = useApiResource(load, enabled && !map);
  const markers = useApiResource(loadMap, enabled && map);
  const result = map ? markers.result : feed.result;
  const reload = map ? markers.reload : feed.reload;
  const feedPage = feed.result.status === "ready" ? feed.result.value : feed.previousValue;
  const mapResult =
    markers.result.status === "ready" ? markers.result.value : markers.previousValue;
  const pins = useMemo(() => mapResult?.items ?? [], [mapResult]);
  const mapGroups = useMemo(() => groupMapMarkers(pins), [pins]);
  const mapPins = useMemo(
    () =>
      mapGroups.map((group) => ({
        id: group.key,
        lat: group.lat,
        lng: group.lng,
        label: group.label,
        color: group.palette.color,
        stroke: group.palette.stroke,
        textColor: group.palette.textColor,
        count: group.tickets.length,
        selected: group.key === selectedKey,
      })),
    [mapGroups, selectedKey],
  );
  const selectedGroup = mapGroups.find((group) => group.key === selectedKey);
  const total = map
    ? (mapResult?.totalItems ?? pins.length)
    : (feedPage?.pagination.totalItems ?? 0);
  const mapTruncated = map && Boolean(mapResult?.truncated);
  const count =
    [filters.severity, filters.category, filters.department, filters.location].filter(
      (item) => item !== "any",
    ).length +
    Number(!!filters.from || !!filters.to) +
    Number(
      filters.statuses.length !== active.length ||
        !active.every((item) => filters.statuses.includes(item)),
    );
  function update(value: Filters) {
    setFilters(value);
    setSelectedKey(undefined);
    setPage(1);
  }
  function clear() {
    setQuery("");
    update(blank);
  }

  function renderFeed() {
    if (!validRange)
      return (
        <EmptyState title="วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด">
          <Button variant="outline" onClick={clear}>
            ล้างตัวกรอง
          </Button>
        </EmptyState>
      );
    const previousResult = map ? markers.previousValue : feed.previousValue;
    if (enabled && result.status === "loading" && !previousResult) return <FeedLoading map={map} />;
    if (enabled && result.status === "error")
      return (
        <div className="grid justify-items-start gap-2">
          <LoadErrorState resource="feed" error={result.error} reload={reload} />
          <Button variant="outline" onClick={clear}>
            ล้างตัวกรอง
          </Button>
        </div>
      );
    if (map && pins.length)
      return (
        <section className="campus-panel grid gap-3 p-3">
          <CampusMap pins={mapPins} onSelect={setSelectedKey} />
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
    if (feedPage?.items.length)
      return (
        <div className={ticketGrid}>
          {feedPage.items.map((ticket, index) => (
            <TicketCard key={ticket.id} ticket={ticket} eager={index < 5} />
          ))}
        </div>
      );
    return (
      <EmptyState title="ไม่พบรายการที่ตรงกับเงื่อนไข">
        <Button variant="outline" onClick={clear}>
          ล้างตัวกรอง
        </Button>
      </EmptyState>
    );
  }

  return (
    <PageFrame wide>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
            {map ? "แผนที่ปัญหาวิทยาเขตบางเขน" : "รายการปัญหาในมหาวิทยาลัย"}
          </h1>
          <p className="text-sm text-muted-foreground">มหาวิทยาลัยเกษตรศาสตร์ วิทยาเขตบางเขน</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" asChild>
            <Link
              href={(map ? "/feed" : "/map") + queryString({ ...filterQuery, q: query.trim() })}
            >
              {map ? <List aria-hidden="true" /> : <Map aria-hidden="true" />}
              {map ? "รายการปัญหา" : "แผนที่ปัญหา"}
            </Link>
          </Button>
          {!isExclusiveAdmin(user) && (
            <Button asChild>
              <Link href={user ? "/reports/new" : loginLink("/reports/new")}>
                <Plus aria-hidden="true" /> แจ้งปัญหา
              </Link>
            </Button>
          )}
        </div>
      </header>
      <section className="campus-panel grid gap-4 p-3 sm:p-4" aria-label="ค้นหาและกรองรายการ">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative w-full min-w-0 sm:flex-1">
            <Search
              size={18}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="ค้นหาปัญหา"
              placeholder="ค้นหาเลขเรื่อง หัวข้อ หรือสถานที่…"
              className="pl-10"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelectedKey(undefined);
                setPage(1);
              }}
            />
          </div>
          <Button
            variant="outline"
            className="hidden md:inline-flex"
            aria-expanded={desktopFilters}
            onClick={() => setDesktopFilters(!desktopFilters)}
          >
            <ListFilter aria-hidden="true" /> ตัวกรอง{count ? ` (${count})` : ""}
          </Button>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" className="w-full sm:w-auto md:hidden">
                <ListFilter aria-hidden="true" /> ตัวกรอง{count ? ` (${count})` : ""}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
              <SheetHeader>
                <SheetTitle>ตัวกรองรายการปัญหา</SheetTitle>
                <SheetDescription>รายการอัปเดตตามตัวกรองที่เลือก</SheetDescription>
              </SheetHeader>
              <div className="grid gap-4 px-4 pb-4">
                <FilterFields state={state} value={filters} onChange={update} />
                <Button variant="outline" className="w-full" onClick={clear}>
                  ล้างตัวกรอง
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
        {desktopFilters && (
          <div className="hidden gap-4 border-t border-border pt-4 md:grid">
            <FilterFields state={state} value={filters} onChange={update} />
            <Button variant="outline" className="justify-self-start" onClick={clear}>
              ล้างตัวกรอง
            </Button>
          </div>
        )}
      </section>
      {master.result.status === "error" && (
        <LoadErrorState resource="filters" error={master.result.error} reload={master.reload} />
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          {count || query ? "ผลการค้นหา" : "เรื่องที่เปิดอยู่"}{" "}
          <span className="text-sm font-normal text-muted-foreground tabular-nums">({total})</span>
        </h2>
        <p className="text-xs text-muted-foreground">เรียงตามเวลาที่ยืนยันล่าสุด</p>
      </div>
      {mapTruncated && (
        <Alert>
          <Info aria-hidden="true" />
          <AlertDescription>
            แสดงหมุดล่าสุด {pins.length} จากทั้งหมด {total} เรื่อง
            ใช้ตัวกรองหรือสลับไปดูรายการปัญหาเพื่อดูเรื่องที่เก่ากว่า
          </AlertDescription>
        </Alert>
      )}
      {renderFeed()}
      {!map && enabled && feedPage && (
        <PaginationBar
          page={page}
          size={size}
          total={total}
          onPage={setPage}
          onSize={(value) => {
            setSize(value);
            setPage(1);
          }}
        />
      )}
    </PageFrame>
  );
}
