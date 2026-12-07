"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronsUpDown, Search, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type SearchableSelectProps = {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  placeholder: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
};

export function SearchableSelect({
  id,
  label,
  value,
  options,
  onChange,
  disabled,
  invalid,
  describedBy,
  placeholder,
  searchPlaceholder = "ค้นหาตัวเลือก…",
  emptyMessage = "ไม่พบตัวเลือกที่ตรงกับคำค้น",
}: SearchableSelectProps) {
  const {
    listboxId,
    trigger,
    search,
    focusSearch,
    restoreFocus,
    handlePopoverKey,
    portalContainer,
    open,
    query,
    setQuery,
    setHighlighted,
    selected,
    matches,
    activeIndex,
    optionId,
    changeOpen,
    choose,
    handleSearchKey,
  } = useSearchableOptions({ options, value, onChange });
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        ref={trigger}
        id={id}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        disabled={disabled}
        data-placeholder={!selected || undefined}
        className="campus-control-surface flex min-h-11 w-full min-w-0 items-center justify-between gap-1.5 px-3 text-sm outline-none enabled:hover:bg-muted/40 aria-expanded:enabled:border-foreground/55 aria-expanded:enabled:bg-muted/50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 aria-invalid:enabled:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/15 disabled:cursor-not-allowed data-placeholder:text-muted-foreground"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          changeOpen(true);
          if (!selected) setHighlighted(options.at(event.key === "ArrowUp" ? -1 : 0)?.value);
        }}
      >
        <span className="truncate leading-relaxed">{selected?.label ?? placeholder}</span>
        <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      {open && (
        <PopoverContent
          role="presentation"
          portalContainer={portalContainer}
          align="start"
          className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-[min(14rem,var(--radix-popover-content-available-width))] max-w-(--radix-popover-content-available-width) gap-0 border border-border bg-card p-0 shadow-md ring-0 motion-reduce:animate-none"
          onOpenAutoFocus={focusSearch}
          onCloseAutoFocus={restoreFocus}
          onKeyDownCapture={handlePopoverKey}
        >
          <OptionSearch
            search={search}
            searchPlaceholder={searchPlaceholder}
            listboxId={listboxId}
            activeId={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            query={query}
            setQuery={setQuery}
            setHighlighted={setHighlighted}
            handleSearchKey={handleSearchKey}
          />
          <SearchableOptions
            listboxId={listboxId}
            label={label}
            matches={matches}
            optionId={optionId}
            value={value}
            activeIndex={activeIndex}
            setHighlighted={setHighlighted}
            choose={choose}
          />
          {!matches.length && (
            <p role="status" className="px-3 pb-3 text-sm leading-relaxed text-muted-foreground">
              {emptyMessage}
            </p>
          )}
        </PopoverContent>
      )}
    </Popover>
  );
}
function nextOptionIndex(key: string, current: number, last: number) {
  switch (key) {
    case "ArrowDown":
      return Math.min(last, current + 1);
    case "ArrowUp":
      return current < 0 ? last : Math.max(0, current - 1);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return undefined;
  }
}

function useSearchableOptions({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const listboxId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const tabbingOutRef = useRef(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const selected = options.find((option) => option.value === value);
  const normalizedQuery = query.trim().toLowerCase();
  const matches = options.filter((option) => option.label.toLowerCase().includes(normalizedQuery));
  const activeIndex = matches.findIndex((option) => option.value === highlighted);
  const optionId = (index: number) => `${listboxId}-${index}`;

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) {
      setPortalContainer(
        trigger.current?.closest<HTMLElement>('[data-slot="dialog-content"]') ?? null,
      );
    } else {
      setQuery("");
    }
    setHighlighted(next ? selected?.value : undefined);
  }

  function choose(next: string) {
    changeOpen(false);
    if (next !== value) onChange(next);
  }

  function highlight(index: number) {
    setHighlighted(matches[index]?.value);
    if (matches[index]) {
      document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" });
    }
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      const option = matches[activeIndex] ?? (matches.length === 1 ? matches[0] : undefined);
      if (option) choose(option.value);
    } else {
      const index = nextOptionIndex(event.key, activeIndex, matches.length - 1);
      if (index === undefined) return;
      highlight(index);
    }
    event.preventDefault();
  }

  function focusSearch(event: Event) {
    event.preventDefault();
    search.current?.focus();
    if (activeIndex >= 0) {
      document.getElementById(optionId(activeIndex))?.scrollIntoView?.({ block: "nearest" });
    }
  }
  function restoreFocus(event: Event) {
    if (tabbingOutRef.current) event.preventDefault();
    tabbingOutRef.current = false;
  }
  function handlePopoverKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const fromSearch = event.target === search.current;
    if (fromSearch ? !event.shiftKey && !!query : event.shiftKey) return;
    // Let native Tab continue from the trigger instead of looping within the popover.
    event.stopPropagation();
    tabbingOutRef.current = true;
    trigger.current?.focus();
    changeOpen(false);
  }

  return {
    listboxId,
    trigger,
    search,
    focusSearch,
    restoreFocus,
    handlePopoverKey,
    portalContainer,
    open,
    query,
    setQuery,
    setHighlighted,
    selected,
    matches,
    activeIndex,
    optionId,
    changeOpen,
    choose,
    handleSearchKey,
  };
}

function SearchableOptions({
  listboxId,
  label,
  matches,
  optionId,
  value,
  activeIndex,
  setHighlighted,
  choose,
}: {
  listboxId: string;
  label: string;
  matches: { value: string; label: string }[];
  optionId: (index: number) => string;
  value: string;
  activeIndex: number;
  setHighlighted: (value: string) => void;
  choose: (value: string) => void;
}) {
  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label={label}
      className="min-h-0 max-h-64 overflow-y-auto p-1"
    >
      {matches.map((option, index) => (
        <div
          id={optionId(index)}
          key={option.value}
          role="option"
          tabIndex={-1}
          aria-selected={option.value === value}
          className={cn(
            "flex min-h-11 cursor-default items-center justify-between gap-2 rounded-md px-2 py-1 leading-relaxed wrap-anywhere",
            index === activeIndex && "bg-accent text-accent-foreground",
          )}
          onPointerMove={(event) => {
            if (event.pointerType === "mouse") setHighlighted(option.value);
          }}
          onClick={() => choose(option.value)}
        >
          {option.label}
          {option.value === value && <Check aria-hidden="true" className="size-4 shrink-0" />}
        </div>
      ))}
    </div>
  );
}

function OptionSearch({
  search,
  searchPlaceholder,
  listboxId,
  activeId,
  query,
  setQuery,
  setHighlighted,
  handleSearchKey,
}: {
  search: React.RefObject<HTMLInputElement | null>;
  searchPlaceholder: string;
  listboxId: string;
  activeId?: string;
  query: string;
  setQuery: (query: string) => void;
  setHighlighted: (value: string | undefined) => void;
  handleSearchKey: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="relative flex shrink-0 items-center gap-1 border-b border-border p-1.5">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-4 size-4 text-muted-foreground"
      />
      <Input
        ref={search}
        role="combobox"
        aria-label={searchPlaceholder}
        aria-expanded="true"
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        className="pl-8"
        placeholder={searchPlaceholder}
        autoComplete="off"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlighted(undefined);
        }}
        onKeyDown={handleSearchKey}
      />
      {query && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0"
          aria-label="ล้างคำค้น"
          onClick={() => {
            setQuery("");
            setHighlighted(undefined);
            search.current?.focus();
          }}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
