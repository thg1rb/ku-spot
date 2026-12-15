import { editorDetails, itemValidationError, validateCoordinates } from "./masterDataFields";
import type { Dispatch, SetStateAction } from "react";
import { trimUnicodeWhitespace } from "@/lib/domain/text";
import { useState } from "react";
import { Ban, CheckCircle2, Pencil, PlusCircle } from "lucide-react";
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
import { Choice, ErrorNotice, labelOptions } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { CampusMap } from "@/features/map";
import type {
  Campus,
  CampusLocation,
  CampusLocationType,
  Category,
  Department,
} from "@/types/domain";

export type MasterAction =
  | { collection: "categories"; item: Category }
  | { collection: "departments"; item: Department }
  | { collection: "locations"; item: CampusLocation };

export type Collection = MasterAction["collection"];

export type Item = Category | (Department & { staffUsernames?: string[] }) | CampusLocation;

type SaveResult = { ok: true } | { ok: false; message: string };

export type SaveItem = (action: MasterAction, previous?: Item) => Promise<SaveResult>;

export const nouns: Record<Collection, string> = {
  categories: "ประเภทปัญหา",
  departments: "หน่วยงาน",
  locations: "สถานที่",
};

export const locationTypes: Record<CampusLocationType, string> = {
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

export function ItemEditor({
  campus,
  collection,
  item,
  saveItem,
  disabled,
}: {
  campus?: Campus;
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
  const { point, hasCoordinates } = validateCoordinates(lat, lng, coordinates, campus);

  function save() {
    const trimmedName = trimUnicodeWhitespace(name);
    const trimmedDetails = trimUnicodeWhitespace(details);
    const message = itemValidationError({
      name,
      trimmedName,
      trimmedDetails,
      noun,
      collection,
      detailsLabel,
      point,
      hasCoordinates,
    });
    if (message) return setError(message);
    const base = { id: item?.id ?? "", name: trimmedName, isActive: item?.isActive ?? true };
    const next = itemPayload(collection, base, trimmedDetails, { type, ...coordinates });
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
          setDetails(editorDetails(item));
          setType(item && "type" in item ? item.type : "BUILDING");
          setLat(item && "lat" in item ? String(item.lat) : "");
          setLng(item && "lng" in item ? String(item.lng) : "");
        }
        setOpen(value);
        setError("");
      }}
    >
      <ItemEditorTrigger item={item} disabled={disabled} heading={heading} />
      <ItemEditorContent
        campus={campus}
        heading={heading}
        item={item}
        noun={noun}
        save={save}
        name={name}
        setName={setName}
        collection={collection}
        type={type}
        setType={setType}
        lat={lat}
        setLat={setLat}
        lng={lng}
        setLng={setLng}
        point={point}
        detailsLabel={detailsLabel}
        details={details}
        setDetails={setDetails}
        error={error}
        action={action}
      />
    </Dialog>
  );
}

function itemPayload(
  collection: Collection,
  base: Pick<Item, "id" | "name" | "isActive">,
  details: string,
  location: Pick<CampusLocation, "type" | "lat" | "lng">,
) {
  if (collection === "locations") return { ...base, ...location };
  if (collection === "categories") return { ...base, description: details };
  return { ...base, responsibilityScope: details };
}

type ItemEditorContentProps = {
  campus?: Campus;
  heading: string;
  item: Item | undefined;
  noun: string;
  save: () => void;
  name: string;
  setName: Dispatch<SetStateAction<string>>;
  collection: "categories" | "departments" | "locations";
  type: CampusLocationType;
  setType: Dispatch<SetStateAction<CampusLocationType>>;
  lat: string;
  setLat: Dispatch<SetStateAction<string>>;
  lng: string;
  setLng: Dispatch<SetStateAction<string>>;
  point: { lat: number; lng: number } | undefined;
  detailsLabel: "คำอธิบาย" | "ขอบเขตความรับผิดชอบ";
  details: string;
  setDetails: Dispatch<SetStateAction<string>>;
  error: string;
  action: {
    pending: boolean;
    run: <T>(
      action: () => T | Promise<T>,
      finish: (result: T) => void,
      announce?: boolean,
    ) => Promise<void>;
  };
};

function ItemEditorContent({
  campus,
  heading,
  item,
  noun,
  save,
  name,
  setName,
  collection,
  type,
  setType,
  lat,
  setLat,
  lng,
  setLng,
  point,
  detailsLabel,
  details,
  setDetails,
  error,
  action,
}: ItemEditorContentProps) {
  return (
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription>
          {item ? item.name : `บันทึก${noun}สำหรับการทำงานในวิทยาเขต`}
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
              <TextField label="ละติจูด" value={lat} onChange={setLat} inputMode="decimal" required />
              <TextField
                label="ลองจิจูด"
                value={lng}
                onChange={setLng}
                inputMode="decimal"
                required
              />
            </div>
            <CampusMap
              campus={campus}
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
  );
}

export function ToggleItem({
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
          className="min-w-0 w-full whitespace-nowrap! max-md:gap-1 max-md:px-2 md:w-auto"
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

function ItemEditorTrigger({
  item,
  disabled,
  heading,
}: {
  item?: Item;
  disabled?: boolean;
  heading: string;
}) {
  return (
    <DialogTrigger asChild>
      <Button
        variant={item ? "outline" : "default"}
        className={
          item
            ? "min-w-0 w-full whitespace-nowrap! max-md:gap-1 max-md:px-2 md:w-auto"
            : "w-full sm:w-auto"
        }
        disabled={disabled}
        aria-label={item ? `แก้ไข ${item.name}` : heading}
      >
        {item ? <Pencil aria-hidden="true" /> : <PlusCircle aria-hidden="true" />}
        {item ? "แก้ไข" : heading}
      </Button>
    </DialogTrigger>
  );
}
