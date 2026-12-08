"use client";

import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";

import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { listReviewerTickets, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";

export function eligibleMoveTarget(ticket: ReviewerTicketSummary, sourceID: string) {
  return ticket.id !== sourceID && isActiveTicket(ticket.status) && !ticket.isSelfReported;
}

export function useMoveTicketSearch(
  sourceID: string,
  selected: ReviewerTicketSummary | undefined,
  onChange: (ticket: ReviewerTicketSummary) => void,
  disabled: boolean,
) {
  const listboxId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const tabbingOutRef = useRef(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(query.trim());
  const waiting = q !== query.trim();
  const load = useCallback(
    (signal: AbortSignal) => listReviewerTickets({ q, page, pageSize: 25 }, signal),
    [q, page],
  );
  const isOpen = open && !disabled;
  const resource = useApiResource(load, isOpen && !waiting);
  const valueId = `${listboxId}-value`;
  const data = resource.result.status === "ready" ? resource.result.value : undefined;
  const matches = data?.items.filter((ticket) => eligibleMoveTarget(ticket, sourceID)) ?? [];
  const value = selected?.id;

  function updateSearch(next: string) {
    setQuery(next);
    setPage(1);
    setHighlighted(undefined);
  }

  if (disabled && open) {
    setOpen(false);
    updateSearch("");
  }

  function changePage(next: number) {
    setPage(next);
    setHighlighted(undefined);
    search.current?.focus();
  }

  const activeIndex = matches.findIndex((option) => option.id === highlighted);
  const optionId = (index: number) => `${listboxId}-${matches[index].id}`;

  function changeOpen(next: boolean) {
    if (next && (disabled || isOpen)) return;
    setOpen(next);
    if (next) {
      resource.reload();
      setPortalContainer(
        trigger.current?.closest<HTMLElement>('[data-slot="dialog-content"]') ?? null,
      );
    } else {
      updateSearch("");
    }
    setHighlighted(next ? selected?.id : undefined);
  }

  function choose(next: ReviewerTicketSummary) {
    if (disabled) return;
    changeOpen(false);
    onChange(next);
  }

  function highlight(index: number) {
    setHighlighted(matches[index]?.id);
    if (matches[index]) {
      document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" });
    }
  }

  return {
    isOpen,
    changeOpen,
    trigger,
    valueId,
    listboxId,
    portalContainer,
    activeIndex,
    optionId,
    search,
    tabbingOutRef,
    query,
    updateSearch,
    handleSearchKey: (event: KeyboardEvent<HTMLInputElement>) =>
      handleMoveSearchKey(event, matches, activeIndex, highlight, choose),
    resource,
    matches,
    value,
    setHighlighted,
    choose,
    data,
    page,
    changePage,
  };
}

export type MoveTicketSearch = ReturnType<typeof useMoveTicketSearch>;

function handleMoveSearchKey(
  event: KeyboardEvent<HTMLInputElement>,
  matches: ReviewerTicketSummary[],
  activeIndex: number,
  highlight: (index: number) => void,
  choose: (option: ReviewerTicketSummary) => void,
) {
  if (event.nativeEvent.isComposing) return;
  const last = matches.length - 1;
  switch (event.key) {
    case "ArrowDown":
      if (!matches.length) return;
      highlight(Math.min(last, activeIndex + 1));
      break;
    case "ArrowUp":
      if (!matches.length) return;
      highlight(activeIndex < 0 ? last : Math.max(0, activeIndex - 1));
      break;
    case "Enter": {
      const option = matches[activeIndex] ?? (matches.length === 1 ? matches[0] : undefined);
      if (option) choose(option);
      break;
    }
    default:
      return;
  }
  event.preventDefault();
}
