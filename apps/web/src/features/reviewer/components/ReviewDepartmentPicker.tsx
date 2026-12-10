import { useId, useRef, useState } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import type { Department } from "@/types/domain";

export function ReviewDepartmentPicker({
  options,
  selected,
  onChange,
  disabled,
  label = "หน่วยงานที่แนะนำ",
}: {
  options: Department[];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
  label?: string;
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const matches = options.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const chosen = options.filter((item) => selected.includes(item.id));

  function remove(departmentId: string) {
    onChange(selected.filter((id) => id !== departmentId));
  }

  return (
    <Field className="min-w-0" data-disabled={disabled}>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FieldLabel>
      <Popover
        onOpenChange={(open) => {
          if (!open) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-labelledby={`${id}-label ${id}-count`}
            className="w-full min-w-0 justify-between text-start"
          >
            <span id={`${id}-count`}>
              {chosen.length ? `เลือกแล้ว ${chosen.length} หน่วยงาน` : "เลือกหน่วยงาน"}
            </span>
            <ChevronsUpDown data-icon="inline-end" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          aria-labelledby={`${id}-title`}
          className="w-(--radix-popover-trigger-width) max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) overflow-y-auto"
        >
          <PopoverTitle id={`${id}-title`}>เลือกหน่วยงาน</PopoverTitle>
          <Field>
            <FieldLabel htmlFor={`${id}-search`}>ค้นหาหน่วยงาน</FieldLabel>
            <Input
              id={`${id}-search`}
              type="search"
              name="department-search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="เช่น กองอาคารสถานที่…"
            />
          </Field>
          <DepartmentMatches
            {...{ matches, selected }}
            onToggle={(id, checked) => (checked ? onChange([...selected, id]) : remove(id))}
          />
        </PopoverContent>
      </Popover>
      {chosen.length > 0 && (
        <SelectedDepartments
          chosen={chosen}
          disabled={disabled}
          onRemove={(id) => {
            remove(id);
            triggerRef.current?.focus();
          }}
        />
      )}
    </Field>
  );
}

function SelectedDepartments({
  chosen,
  disabled,
  onRemove,
}: {
  chosen: Department[];
  disabled: boolean;
  onRemove: (id: string) => void;
}) {
  return (
    <ul aria-label="หน่วยงานที่เลือก" className="flex min-w-0 flex-wrap gap-1.5 pt-0.5">
      {chosen.map((item) => (
        <li className="min-w-0 max-w-full" key={item.id}>
          <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-(--color-brand-border) bg-(--color-brand-soft)/60 py-1 pl-2.5 pr-1 text-xs font-medium text-foreground">
            <span className="min-w-0 leading-snug wrap-anywhere">{item.name}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={`นำ ${item.name} ออก`}
              onClick={() => onRemove(item.id)}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-background/80 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

function DepartmentMatches({
  matches,
  selected,
  onToggle,
}: {
  matches: Department[];
  selected: string[];
  onToggle: (id: string, checked: boolean) => void;
}) {
  return (
    <div className="grid min-w-0 gap-2">
      {matches.map((item) => (
        <Label
          key={item.id}
          className="min-h-11 cursor-pointer rounded-lg border bg-card px-3 py-2 wrap-anywhere"
        >
          <Checkbox
            checked={selected.includes(item.id)}
            onCheckedChange={(checked) => onToggle(item.id, Boolean(checked))}
          />
          {item.name}
        </Label>
      ))}
      {matches.length === 0 && (
        <p role="status" className="text-muted-foreground">
          ไม่พบหน่วยงาน ลองใช้คำค้นอื่น
        </p>
      )}
    </div>
  );
}
