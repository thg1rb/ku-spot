"use client";

import type { Dispatch, SetStateAction } from "react";

import type { AdminDepartment } from "@/lib/api/masterdata";

import type { PageResult } from "@/lib/api/client";

import type { PageSize } from "@/components/shared/PaginationBar";

import { useCallback, useState } from "react";
import { MapPin } from "lucide-react";
import { TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { AdminPageHeader } from "./AdminPageHeader";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { usePagination } from "@/hooks/usePagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useLiveSession } from "@/features/auth/LiveSession";
import { identityErrorMessage } from "@/features/auth/authErrors";
import { ApiError } from "@/lib/api/client";
import { useApiResource } from "@/lib/api/useApiResource";
import {
  createAdminCategory,
  createAdminDepartment,
  createAdminLocation,
  listAdminCategories,
  listAdminDepartmentsPage,
  listAdminLocations,
  updateAdminCategory,
  updateAdminDepartment,
  updateAdminLocation,
  getPublicMasterData,
} from "@/lib/api/masterdata";
import { AdminRequestStatus } from "./AdminRequestStatus";
import { AccountStatus, AdminCell, AdminTable, statusOptions } from "./AdminTable";
import { isExclusiveAdmin, isCampusAdmin } from "@/lib/domain/permissions";
import { Choice, labelOptions } from "@/components/shared/Controls";
import { MasterCampusFilter } from "./MasterCampusFilter";
import type { CampusLocation, CampusLocationType, Category } from "@/types/domain";
import {
  type MasterAction,
  type Collection,
  type Item,
  type SaveItem,
  nouns,
  locationTypes,
  ItemEditor,
  ToggleItem,
} from "./MasterDataDialogs";

const listItems = {
  categories: listAdminCategories,
  departments: listAdminDepartmentsPage,
  locations: listAdminLocations,
};

function masterDataError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "NAME_TAKEN":
        return "ชื่อนี้ถูกใช้แล้ว กรุณาเลือกชื่ออื่น";
      case "COORDINATES_OUT_OF_BOUNDS":
        return "กรุณาระบุพิกัดภายในวิทยาเขตบางเขน";
      case "NOT_FOUND":
        return "ไม่พบรายการนี้ กรุณาโหลดข้อมูลใหม่";
    }
  }
  return identityErrorMessage(error);
}

function changedFields<T extends object>(input: T, previous: Partial<T>): Partial<T> {
  return Object.fromEntries(
    (Object.keys(input) as (keyof T)[])
      .filter((key) => input[key] !== previous[key])
      .map((key) => [key, input[key]]),
  ) as Partial<T>;
}

function saveLive(action: MasterAction, previous?: Item, campusId?: string) {
  const { item } = action;
  const status = previous && item.isActive !== previous.isActive ? { isActive: item.isActive } : {};
  switch (action.collection) {
    case "categories": {
      const input = { name: item.name, description: action.item.description };
      if (!previous) return createAdminCategory(input);
      const patch = { ...changedFields(input, previous), ...status };
      if (Object.keys(patch).length) return updateAdminCategory(item.id, patch);
      return;
    }
    case "departments": {
      const input = { name: item.name, responsibilityScope: action.item.responsibilityScope };
      if (!previous) return createAdminDepartment({ ...input, campusId });
      const patch = { ...changedFields(input, previous), ...status };
      if (Object.keys(patch).length) return updateAdminDepartment(item.id, patch);
      return;
    }
    case "locations": {
      const { name, type, lat, lng } = action.item;
      const input = { name, type, lat, lng };
      if (!previous) return createAdminLocation({ ...input, campusId });
      const patch = { ...changedFields(input, previous), ...status };
      if (Object.keys(patch).length) return updateAdminLocation(item.id, patch);
    }
  }
}

const collectionDescriptions = {
  categories: "กำหนดประเภทปัญหาที่ใช้ในแบบฟอร์มแจ้งปัญหาและการตรวจสอบ",
  departments: "จัดการหน่วยงาน ขอบเขตงาน และดูรายชื่อเจ้าหน้าที่",
  locations: "จัดการชื่อ ประเภท และพิกัดสถานที่ภายในวิทยาเขต",
};

export function MasterDataScreen({ collection }: { collection: Collection }) {
  const { authorized, global, campuses, campusId, setCampusId, filterCampus } =
    useMasterCampus(collection);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const debouncedQuery = useDebouncedValue(query.trim());
  const pager = usePagination(
    JSON.stringify([collection, debouncedQuery, status, type, filterCampus]),
  );
  const { requestedPage, size, setPage } = pager;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const result = await listItems[collection](
        {
          campusId: filterCampus,
          page: requestedPage,
          pageSize: size,
          q: debouncedQuery,
          isActive: status === "all" ? undefined : status === "active",
          type:
            collection === "locations" && type !== "all" ? (type as CampusLocationType) : undefined,
        },
        signal,
      );
      if (!signal.aborted && requestedPage > 1 && result.items.length === 0) {
        setPage(Math.max(1, Math.min(requestedPage - 1, result.pagination.totalPages)));
      }
      return result;
    },
    [collection, debouncedQuery, requestedPage, size, status, type, setPage, filterCampus],
  );
  const request = useApiResource(load, authorized);
  const noun = nouns[collection];
  if (!authorized) return null;
  const remote = request.result;
  const remotePage = remote.status === "ready" ? remote.value : request.previousValue;
  const stale = remote.status !== "ready";
  const page = remotePage
    ? {
        items: remotePage.items,
        controls: pager.controls(remotePage.pagination.totalItems, remotePage.pagination.page),
      }
    : undefined;

  const saveItem: SaveItem = async (action, previous) => {
    try {
      const mutation = saveLive(action, previous, filterCampus);
      if (!mutation) return { ok: true };
      await mutation;
      request.reload();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: masterDataError(error) };
    }
  };

  return (
    <>
      <AdminPageHeader
        title={`จัดการ${noun}`}
        description={collectionDescriptions[collection]}
        total={page?.controls.total}
      >
        <ItemEditor
          campus={
            campuses.find((record) => record.id === filterCampus) ??
            campuses.find((record) => record.code === "BKN")
          }
          collection={collection}
          saveItem={saveItem}
          disabled={stale}
        />
      </AdminPageHeader>
      <MasterDataFilters
        noun={noun}
        query={query}
        setQuery={setQuery}
        setStatus={setStatus}
        setType={setType}
        status={status}
        collection={collection}
        type={type}
      />
      <MasterCampusFilter {...{ global, campuses, campusId, setCampusId }} />
      <AdminRequestStatus request={remote} retry={request.reload} hasData={!!page} />
      {page && (
        <MasterDataTable
          request={request}
          campuses={campuses}
          noun={noun}
          page={page}
          collection={collection}
          saveItem={saveItem}
          stale={stale}
        />
      )}
    </>
  );
}

function useMasterCampus(collection: Collection) {
  const { session } = useLiveSession();
  const admin = session.user;
  const global = isExclusiveAdmin(admin);
  const scoped = isCampusAdmin(admin) && collection !== "categories";
  const authorized = session.status === "authenticated" && (global || scoped);
  const [campusId, setCampusId] = useState("");
  const campusData = useApiResource(getPublicMasterData, authorized && collection !== "categories");
  const campuses =
    campusData.result.status === "ready" ? (campusData.result.value.campuses ?? []) : [];
  const filterCampus = scoped ? (admin?.adminCampusId ?? undefined) : campusId || undefined;
  return { authorized, global, campuses, campusId, setCampusId, filterCampus };
}

function MasterDataFilters({
  noun,
  query,
  setQuery,
  setStatus,
  setType,
  status,
  collection,
  type,
}: {
  noun: string;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  setStatus: Dispatch<SetStateAction<string>>;
  setType: Dispatch<SetStateAction<string>>;
  status: string;
  collection: "categories" | "departments" | "locations";
  type: string;
}) {
  return (
    <ResultFilters
      label={`ค้นหา${noun}`}
      placeholder={`ค้นหาชื่อ${noun}…`}
      query={query}
      onQuery={(value) => {
        setQuery(value);
      }}
      onClear={() => {
        setQuery("");
        setStatus("all");
        setType("all");
      }}
    >
      <div className="w-full lg:w-48">
        <Choice
          label="สถานะการใช้งาน"
          value={status}
          options={statusOptions}
          onChange={(value) => {
            setStatus(value);
          }}
        />
      </div>
      {collection === "locations" && (
        <div className="w-full lg:w-48">
          <Choice
            label="ประเภทสถานที่"
            value={type}
            options={[allResults, ...labelOptions(locationTypes)]}
            onChange={(value) => {
              setType(value);
            }}
          />
        </div>
      )}
    </ResultFilters>
  );
}

function MasterDataTable({
  campuses,
  request,
  noun,
  page,
  collection,
  saveItem,
  stale,
}: {
  campuses: ReturnType<typeof useMasterCampus>["campuses"];
  request: ReturnType<
    typeof useApiResource<
      PageResult<Category> | PageResult<AdminDepartment> | PageResult<CampusLocation>
    >
  >;
  noun: string;
  page: {
    items: CampusLocation[] | AdminDepartment[] | Category[];
    controls: {
      page: number;
      size: PageSize;
      total: number;
      onPage: (page: number) => void;
      onSize: (nextSize: PageSize) => void;
    };
  };
  collection: "categories" | "departments" | "locations";
  saveItem: SaveItem;
  stale: boolean;
}) {
  return (
    <div
      className="grid min-w-0 gap-4 motion-safe:transition-opacity aria-busy:opacity-80"
      aria-busy={request.isRefreshing}
    >
      <AdminTable
        label={noun}
        headings={[noun, "รายละเอียด", "สถานะ", "จัดการ"]}
        empty={!page.items.length ? `ไม่พบ${noun}ที่ตรงกับตัวกรอง` : undefined}
      >
        {page.items.map((item: Item) => {
          return (
            <TableRow key={item.id} role="row">
              <AdminCell label={noun} className="font-medium">
                {item.name}
              </AdminCell>
              <AdminCell label="รายละเอียด">
                <MasterDataItemDetails item={item} />
              </AdminCell>
              <AdminCell
                label="สถานะ"
                className="md:w-px md:whitespace-nowrap md:[overflow-wrap:normal]"
              >
                <AccountStatus active={item.isActive} />
              </AdminCell>
              <AdminCell
                label="จัดการ"
                className="md:w-px md:whitespace-nowrap md:[overflow-wrap:normal]"
              >
                <div className="grid grid-cols-2 gap-2 md:inline-flex md:items-center">
                  <ItemEditor
                    campus={campuses.find(
                      (campus) => "campusId" in item && item.campusId === campus.id,
                    )}
                    collection={collection}
                    item={item}
                    saveItem={saveItem}
                    disabled={stale}
                  />
                  <ToggleItem
                    collection={collection}
                    item={item}
                    saveItem={saveItem}
                    disabled={stale}
                  />
                </div>
              </AdminCell>
            </TableRow>
          );
        })}
      </AdminTable>
      <PaginationBar {...page.controls} disabled={stale} />
    </div>
  );
}

function MasterDataItemDetails({ item }: { item: Item }) {
  const staffNames = "responsibilityScope" in item ? (item.staffUsernames ?? []) : [];
  if ("description" in item)
    return (
      <p className="min-w-0 text-sm leading-relaxed whitespace-normal [overflow-wrap:anywhere] text-foreground/90">
        {item.description || <span className="text-muted-foreground">—</span>}
      </p>
    );
  if ("responsibilityScope" in item)
    return (
      <div className="grid min-w-0 gap-1.5">
        <p className="min-w-0 text-sm leading-relaxed whitespace-normal [overflow-wrap:anywhere]">
          {item.responsibilityScope}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>เจ้าหน้าที่:</span>
          {staffNames.map((name) => (
            <Badge
              key={name}
              variant="outline"
              data-tone="teal"
              className="max-w-full whitespace-normal"
            >
              @{name}
            </Badge>
          ))}
          {!staffNames.length && <span>—</span>}
        </div>
      </div>
    );
  return (
    <div className="grid gap-1.5">
      <Badge variant="outline" data-tone="info" className="w-fit justify-self-start">
        {locationTypes[item.type]}
      </Badge>
      <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-muted-foreground">
        <MapPin size={14} className="shrink-0" aria-hidden="true" />
        {item.lat.toFixed(6)}, {item.lng.toFixed(6)}
      </span>
    </div>
  );
}
