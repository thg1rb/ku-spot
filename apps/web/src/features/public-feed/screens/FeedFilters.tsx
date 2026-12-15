import type { ReactNode } from "react";
import { type PublicMasterData } from "@/lib/api/masterdata";
import { ListFilter, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Choice, labelOptions, namedOptions } from "@/components/shared/Controls";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { type Filters, type useFeedFilters } from "./useFeedFilters";

const anyOption = { value: "any", label: "ทั้งหมด" };

function FilterFields({
  campusControl,
  state,
  value,
  onChange,
}: {
  campusControl: ReactNode;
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
        {campusControl}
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

export function FeedFilterBar({
  campusControl,
  query,
  setQuery,
  setSelectedKey,
  setPage,
  desktopFilters,
  setDesktopFilters,
  count,
  state,
  filters,
  update,
  clear,
}: Pick<
  ReturnType<typeof useFeedFilters>,
  | "query"
  | "setQuery"
  | "setSelectedKey"
  | "setPage"
  | "desktopFilters"
  | "setDesktopFilters"
  | "count"
  | "state"
  | "filters"
  | "update"
  | "clear"
> & { campusControl: ReactNode }) {
  return (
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
              <FilterFields
                campusControl={campusControl}
                state={state}
                value={filters}
                onChange={update}
              />
              <Button variant="outline" className="w-full" onClick={clear}>
                ล้างตัวกรอง
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </div>
      {desktopFilters && (
        <div className="hidden gap-4 border-t border-border pt-4 md:grid">
          <FilterFields
            campusControl={campusControl}
            state={state}
            value={filters}
            onChange={update}
          />
          <Button variant="outline" className="justify-self-start" onClick={clear}>
            ล้างตัวกรอง
          </Button>
        </div>
      )}
    </section>
  );
}
