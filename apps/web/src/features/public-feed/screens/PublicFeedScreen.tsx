"use client";

import type { PublicMapMarker } from "@/lib/api/publicTickets";

import { useCallback, useMemo } from "react";
import Link from "next/link";
import { useLiveSession } from "@/features/auth/LiveSession";
import { groupMapMarkers } from "@/features/map/mapMarkers";
import { queryString } from "@/lib/api/client";
import {
  listPublicMapTickets,
  listPublicTickets,
  type PublicFilters,
} from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { Info, List, Map, Plus } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { PaginationBar, type PageSize } from "@/components/shared/PaginationBar";
import { isAnyAdmin } from "@/lib/domain/permissions";
import { TicketCard, ticketGrid } from "../components/TicketCard";
import { FeedMapResults } from "./FeedMapResults";
import { type Filters, useFeedFilters } from "./useFeedFilters";
import { FeedFilterBar } from "./FeedFilters";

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

export default function PublicFeedScreen({ mode = "feed" }: { mode?: "feed" | "map" }) {
  const map = mode === "map";
  const { session } = useLiveSession();
  const user = session.user;
  const filtersModel = useFeedFilters(map, user?.campusId);
  const {
    query,
    setQuery,
    filters,
    desktopFilters,
    setDesktopFilters,
    size,
    setSize,
    page,
    setPage,
    master,
    state,
    filterQuery,
    count,
    update,
    clear,
  } = filtersModel;
  const data = useFeedData(map, filterQuery, page, size, filters, filtersModel.selectedKey);
  const { enabled, feedPage, pins, total, mapTruncated } = data;
  const { setSelectedKey, campuses, selectedCampus, selectCampus } = filtersModel;
  return (
    <PageFrame wide>
      <FeedHeader map={map} query={query} filterQuery={filterQuery} user={user} />
      <FeedCampusSelector
        map={map}
        campuses={campuses}
        selectedCampus={selectedCampus}
        selectCampus={selectCampus}
      />
      <FeedFilterBar
        query={query}
        setQuery={setQuery}
        setSelectedKey={setSelectedKey}
        setPage={setPage}
        desktopFilters={desktopFilters}
        setDesktopFilters={setDesktopFilters}
        count={count}
        state={state}
        filters={filters}
        update={update}
        clear={clear}
      />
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
      <FeedResults
        campus={selectedCampus}
        map={map}
        data={data}
        clear={clear}
        setSelectedKey={setSelectedKey}
      />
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

function FeedCampusSelector({
  map,
  campuses,
  selectedCampus,
  selectCampus,
}: Pick<ReturnType<typeof useFeedFilters>, "campuses" | "selectedCampus" | "selectCampus"> & {
  map: boolean;
}) {
  if (!campuses.length) return null;
  const fallback = map ? "" : "all";
  return (
    <label className="grid max-w-sm gap-1.5 text-sm font-medium">
      วิทยาเขต
      <select
        className="min-h-11 rounded-md border bg-background px-3"
        value={selectedCampus?.id ?? fallback}
        onChange={(event) => selectCampus(event.target.value)}
      >
        <option value={fallback} disabled={map}>
          {map ? "เลือกวิทยาเขต" : "ทุกวิทยาเขต"}
        </option>
        {campuses.map((campus) => (
          <option key={campus.id} value={campus.id}>
            {campus.nameTh}
          </option>
        ))}
      </select>
    </label>
  );
}

function useFeedData(
  map: boolean,
  filterQuery: PublicFilters,
  page: number,
  size: PageSize,
  filters: Filters,
  selectedKey?: string,
) {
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
  const current = map ? markers : feed;
  const feedPage = visibleFeedPage(feed);
  const mapResult = visibleFeedPage(markers);
  const scopedMarkers = useMemo(
    () =>
      filterQuery.campusId
        ? mapResult?.items.filter((marker) => marker.campusId === filterQuery.campusId)
        : mapResult?.items,
    [filterQuery.campusId, mapResult],
  );
  const { pins, mapPins, selectedGroup } = useMapPins(scopedMarkers, selectedKey);
  const { total, mapTruncated } = feedTotals(map, mapResult, feedPage, pins.length);
  return {
    validRange,
    enabled,
    feed,
    markers,
    result: current.result,
    reload: current.reload,
    feedPage,
    pins,
    mapPins,
    selectedGroup,
    total,
    mapTruncated,
  };
}

function hasMapContent(
  campus: ReturnType<typeof useFeedFilters>["selectedCampus"],
  pins: PublicMapMarker[],
) {
  return Boolean(campus || pins.length);
}

function FeedResults({
  campus,
  map,
  data,
  clear,
  setSelectedKey,
}: {
  map: boolean;
  data: ReturnType<typeof useFeedData>;
  campus: ReturnType<typeof useFeedFilters>["selectedCampus"];
  clear: () => void;
  setSelectedKey: (key: string | undefined) => void;
}) {
  const {
    validRange,
    enabled,
    feed,
    markers,
    result,
    reload,
    feedPage,
    pins,
    mapPins,
    selectedGroup,
  } = data;
  if (!validRange)
    return (
      <EmptyState title="วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด">
        <Button variant="outline" onClick={clear}>
          ล้างตัวกรอง
        </Button>
      </EmptyState>
    );
  const previousResult = (map ? markers : feed).previousValue;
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
  if (map && hasMapContent(campus, pins))
    return (
      <FeedMapResults
        campus={campus}
        mapPins={mapPins}
        setSelectedKey={setSelectedKey}
        selectedGroup={selectedGroup}
      />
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

function useMapPins(items: PublicMapMarker[] | undefined, selectedKey?: string) {
  const pins = useMemo(() => items ?? [], [items]);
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
  return { pins, mapPins, selectedGroup };
}

function FeedHeader({
  map,
  query,
  filterQuery,
  user,
}: {
  map: boolean;
  query: string;
  filterQuery: PublicFilters;
  user: ReturnType<typeof useLiveSession>["session"]["user"];
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
          {map ? "แผนที่ปัญหาในวิทยาเขต" : "รายการปัญหาในมหาวิทยาลัย"}
        </h1>
        <p className="text-sm text-muted-foreground">มหาวิทยาลัยเกษตรศาสตร์</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" asChild>
          <Link href={(map ? "/feed" : "/map") + queryString({ ...filterQuery, q: query.trim() })}>
            {map ? <List aria-hidden="true" /> : <Map aria-hidden="true" />}
            {map ? "รายการปัญหา" : "แผนที่ปัญหา"}
          </Link>
        </Button>
        {!isAnyAdmin(user) && (
          <Button asChild>
            <Link href={"/reports/new"}>
              <Plus aria-hidden="true" /> แจ้งปัญหา
            </Link>
          </Button>
        )}
      </div>
    </header>
  );
}

function visibleFeedPage<T>(resource: ReturnType<typeof useApiResource<T>>) {
  return resource.result.status === "ready" ? resource.result.value : resource.previousValue;
}

function feedTotals(
  map: boolean,
  mapResult: Awaited<ReturnType<typeof listPublicMapTickets>> | undefined,
  feedPage: Awaited<ReturnType<typeof listPublicTickets>> | undefined,
  pinCount: number,
) {
  if (map)
    return {
      total: mapResult?.totalItems ?? pinCount,
      mapTruncated: Boolean(mapResult?.truncated),
    };
  return { total: feedPage?.pagination.totalItems ?? 0, mapTruncated: false };
}
