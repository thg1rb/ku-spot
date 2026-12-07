"use client";

import { trimUnicodeWhitespace } from "@/lib/domain/text";
import { useCallback, useState } from "react";
import { Ban, CheckCircle2, MapPin, Pencil, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
} from "@/lib/api/masterdata";
import { AdminRequestStatus } from "./AdminRequestStatus";
import { AccountStatus, AdminCell, AdminTable, statusOptions } from "./AdminTable";
import { Choice, ErrorNotice, labelOptions } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { CampusMap } from "@/features/map";
import { inCampus } from "@/lib/domain/validation";
import type { CampusLocation, CampusLocationType, Category, Department } from "@/types/domain";

type MasterAction =
  | { collection: "categories"; item: Category }
  | { collection: "departments"; item: Department }
  | { collection: "locations"; item: CampusLocation };
type Collection = MasterAction["collection"];
type Item = Category | (Department & { staffUsernames?: string[] }) | CampusLocation;
type SaveResult = { ok: true } | { ok: false; message: string };
type SaveItem = (action: MasterAction, previous?: Item) => Promise<SaveResult>;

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

function saveLive(action: MasterAction, previous?: Item) {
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
      if (!previous) return createAdminDepartment(input);
      const patch = { ...changedFields(input, previous), ...status };
      if (Object.keys(patch).length) return updateAdminDepartment(item.id, patch);
      return;
    }
    case "locations": {
      const { name, type, lat, lng } = action.item;
      const input = { name, type, lat, lng };
      if (!previous) return createAdminLocation(input);
      const patch = { ...changedFields(input, previous), ...status };
      if (Object.keys(patch).length) return updateAdminLocation(item.id, patch);
    }
  }
}

const nouns: Record<Collection, string> = {
  categories: "ประเภทปัญหา",
  departments: "หน่วยงาน",
  locations: "สถานที่",
};
const nameLimits: Record<Collection, number> = {
  categories: 120,
  departments: 160,
  locations: 200,
};

const locationTypes: Record<CampusLocationType, string> = {
  BUILDING: "อาคาร",
  COMMON_AREA: "พื้นที่ส่วนกลาง",
  ROAD: "ถนน",
  ACTIVITY_PLAZA: "ลานกิจกรรม",
  SERVICE_POINT: "จุดบริการ",
  LANDMARK: "จุดสังเกต",
};

function masterAction(collection: Collection, item: Item): MasterAction {
  if (collection === "categories" && "description" in item) return { collection, item };
  if (collection === "departments" && "responsibilityScope" in item) return { collection, item };
  if (collection === "locations" && "lat" in item) return { collection, item };
  throw new Error("Unexpected master data collection");
}

function ItemEditor({
  collection,
  item,
  saveItem,
  disabled,
}: {
  collection: Collection;
  item?: Item;
  saveItem: SaveItem;
  disabled?: boolean;
}) {
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const [type, setType] = useState<CampusLocationType>("BUILDING");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [error, setError] = useState("");
  const noun = nouns[collection];
  const heading = item ? `แก้ไข${noun}` : `เพิ่ม${noun}`;
  const detailsLabel = collection === "categories" ? "คำอธิบาย" : "ขอบเขตความรับผิดชอบ";
  const coordinates = { lat: Number(lat), lng: Number(lng) };
  const hasCoordinates =
    lat.trim() !== "" &&
    lng.trim() !== "" &&
    Number.isFinite(coordinates.lat) &&
    Number.isFinite(coordinates.lng);
  const point = hasCoordinates && inCampus(coordinates) ? coordinates : undefined;

  function save() {
    const trimmedName = trimUnicodeWhitespace(name);
    const trimmedDetails = trimUnicodeWhitespace(details);
    if (/\p{Cc}/u.test(name)) return setError("ชื่อห้ามมีอักขระควบคุม");
    if (!trimmedName) return setError(`กรุณากรอกชื่อ${noun}`);
    if ([...trimmedName].length > nameLimits[collection]) {
      return setError(`ชื่อ${noun}ต้องมีความยาวไม่เกิน ${nameLimits[collection]} ตัวอักษร`);
    }
    if (collection !== "locations") {
      if ([...trimmedDetails].length > 1000) {
        return setError(`${detailsLabel}ต้องมีความยาวไม่เกิน 1,000 ตัวอักษร`);
      }
      if (trimmedDetails.includes("\0")) return setError(`${detailsLabel}ห้ามมีอักขระ NUL`);
    }
    if (collection === "locations" && !point) {
      return setError(
        hasCoordinates ? "กรุณาระบุพิกัดภายในวิทยาเขตบางเขน" : "กรุณาระบุละติจูดและลองจิจูดเป็นตัวเลข",
      );
    }
    const base = { id: item?.id ?? "", name: trimmedName, isActive: item?.isActive ?? true };
    function buildPayload() {
      if (collection === "locations") return { ...base, type, ...coordinates };
      if (collection === "categories") return { ...base, description: trimmedDetails };
      return { ...base, responsibilityScope: trimmedDetails };
    }

    const next = buildPayload();
    void action.run(
      () => saveItem(masterAction(collection, next), item),
      (result) => {
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setOpen(false);
        setError("");
        toast.success(`บันทึก${noun}แล้ว`);
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (action.pending) return;
        if (value) {
          setName(item?.name ?? "");
          function editDetails() {
            if (item && "description" in item) return item.description;
            if (item && "responsibilityScope" in item) return item.responsibilityScope;
            return "";
          }

          setDetails(editDetails());
          setType(item && "type" in item ? item.type : "BUILDING");
          setLat(item && "lat" in item ? String(item.lat) : "");
          setLng(item && "lng" in item ? String(item.lng) : "");
        }
        setOpen(value);
        setError("");
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={item ? "outline" : "default"}
          className={
            item ? "min-w-0 w-full max-md:gap-1 max-md:px-2 md:w-auto" : "w-full sm:w-auto"
          }
          disabled={disabled}
          aria-label={item ? `แก้ไข ${item.name}` : heading}
        >
          {item ? <Pencil aria-hidden="true" /> : <PlusCircle aria-hidden="true" />}
          {item ? "แก้ไข" : heading}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>
            {item ? item.name : `บันทึก${noun}สำหรับการทำงานในวิทยาเขตบางเขน`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <TextField label={`ชื่อ${noun}`} value={name} onChange={setName} required />
          {collection === "locations" ? (
            <>
              <Choice
                label="ประเภทสถานที่"
                value={type}
                onChange={(value) => setType(value as CampusLocationType)}
                options={labelOptions(locationTypes)}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField
                  label="ละติจูด"
                  value={lat}
                  onChange={setLat}
                  inputMode="decimal"
                  required
                />
                <TextField
                  label="ลองจิจูด"
                  value={lng}
                  onChange={setLng}
                  inputMode="decimal"
                  required
                />
              </div>
              <CampusMap
                point={point}
                onPoint={(point) => {
                  setLat(point.lat.toFixed(6));
                  setLng(point.lng.toFixed(6));
                }}
              />
            </>
          ) : (
            <TextField label={detailsLabel} value={details} onChange={setDetails} multiline />
          )}
          {error && <ErrorNotice message={error} />}
          <DialogFooter>
            <Button type="submit" disabled={action.pending}>
              <ActionLabel pending={action.pending}>บันทึก{noun}</ActionLabel>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ToggleItem({
  item,
  collection,
  saveItem,
  disabled,
}: {
  item: Item;
  collection: Collection;
  saveItem: SaveItem;
  disabled: boolean;
}) {
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const label = item.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน";
  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (action.pending) return;
        setError("");
        setOpen(value);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant={item.isActive ? "destructive" : "outline"}
          className="min-w-0 w-full max-md:gap-1 max-md:px-2 md:w-auto"
          disabled={disabled}
          aria-label={`${label} ${item.name}`}
        >
          {item.isActive ? <Ban aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {label}
            {nouns[collection]}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {item.name} · ประวัติที่อ้างถึงรายการนี้จะยังแสดงได้
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <ErrorNotice message={error} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.pending}>กลับ</AlertDialogCancel>
          <AlertDialogAction
            disabled={action.pending}
            onClick={(event) => {
              event.preventDefault();
              setError("");
              void action.run(
                () =>
                  saveItem(masterAction(collection, { ...item, isActive: !item.isActive }), item),
                (result) => {
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  setOpen(false);
                  toast.success(`${label}แล้ว`);
                },
              );
            }}
          >
            <ActionLabel pending={action.pending}>ยืนยัน{label}</ActionLabel>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const collectionDescriptions = {
  categories: "กำหนดประเภทปัญหาที่ใช้ในแบบฟอร์มแจ้งปัญหาและการตรวจสอบ",
  departments: "จัดการหน่วยงาน ขอบเขตงาน และดูรายชื่อเจ้าหน้าที่",
  locations: "จัดการชื่อ ประเภท และพิกัดสถานที่ภายในวิทยาเขต",
};

export function MasterDataScreen({ collection }: { collection: Collection }) {
  const { session } = useLiveSession();
  const admin = session.user;
  const authorized =
    session.status === "authenticated" &&
    admin !== null &&
    admin.isActive &&
    admin.departmentId === null &&
    admin.roles.length === 1 &&
    admin.roles[0] === "ADMINISTRATOR";
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const debouncedQuery = useDebouncedValue(query.trim());
  const pager = usePagination(JSON.stringify([collection, debouncedQuery, status, type]));
  const { requestedPage, size, setPage } = pager;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const result = await listItems[collection](
        {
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
    [collection, debouncedQuery, requestedPage, size, status, type, setPage],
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
      const mutation = saveLive(action, previous);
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
        <ItemEditor collection={collection} saveItem={saveItem} disabled={stale} />
      </AdminPageHeader>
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
      <AdminRequestStatus request={remote} retry={request.reload} hasData={!!page} />
      {page && (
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
              const staffNames = "responsibilityScope" in item ? (item.staffUsernames ?? []) : [];
              function renderItemDetails() {
                if ("description" in item)
                  return (
                    <p className="text-sm leading-relaxed text-foreground/90">
                      {item.description || <span className="text-muted-foreground">—</span>}
                    </p>
                  );
                if ("responsibilityScope" in item)
                  return (
                    <div className="grid gap-1.5">
                      <p className="text-sm leading-relaxed">{item.responsibilityScope}</p>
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

              return (
                <TableRow key={item.id} role="row">
                  <AdminCell label={noun} className="font-medium md:w-1/4">
                    {item.name}
                  </AdminCell>
                  <AdminCell label="รายละเอียด">{renderItemDetails()}</AdminCell>
                  <AdminCell label="สถานะ" className="md:w-px">
                    <AccountStatus active={item.isActive} />
                  </AdminCell>
                  <AdminCell label="จัดการ" className="md:w-px">
                    <div className="grid grid-cols-2 gap-2 md:flex md:items-center">
                      <ItemEditor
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
      )}
    </>
  );
}
