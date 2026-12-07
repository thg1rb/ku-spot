"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { loginPreviewMocks } from "../data/loginPreviewMocks";

const interval = 4_500;
const swipeThreshold = 56;
const maxDrag = 22;
const cardCount = loginPreviewMocks.length;
const motionQuery = "(prefers-reduced-motion: reduce)";

type Direction = 1 | -1;
type Deck = { index: number; outgoing: number | null; direction: Direction; announcement: string };
type Gesture = { id: number; x: number; y: number; axis?: "horizontal" | "vertical" };

function subscribeToMotionPreference(callback: () => void) {
  const query = window.matchMedia(motionQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function readReducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

function selectCard(deck: Deck, offset: number, manual: boolean): Deck {
  const index = (deck.index + offset + cardCount) % cardCount;
  if (index === deck.index) return deck;

  return {
    index,
    outgoing: deck.index,
    direction: offset < 0 ? -1 : 1,
    announcement: manual
      ? `ตัวอย่างที่ ${index + 1} จาก ${cardCount} · ${loginPreviewMocks[index].title}`
      : "",
  };
}

function useLoginPreviewDeck() {
  const [deck, setDeck] = useState<Deck>({
    index: 0,
    outgoing: null,
    direction: 1,
    announcement: "",
  });
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [held, setHeld] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const reducedMotion = useSyncExternalStore(
    subscribeToMotionPreference,
    readReducedMotion,
    () => true,
  );
  const autoAdvance = !reducedMotion && !hovered && !focused && !held;

  useEffect(() => {
    if (!autoAdvance) return;
    const timer = window.setTimeout(() => {
      if (!gesture.current) setDeck((current) => selectCard(current, 1, false));
    }, interval);
    return () => window.clearTimeout(timer);
  }, [autoAdvance, deck.index]);

  function hold(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    if (event.pointerType === "mouse") event.preventDefault();
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    setHeld(true);
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 6) {
      start.axis = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
    }
    if (start.axis !== "horizontal" || reducedMotion) return;

    const travel = maxDrag * Math.tanh(dx / (maxDrag * 2));
    event.currentTarget.style.setProperty("--preview-drag", `${travel}px`);
  }

  function release(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || event.pointerId !== start.id) return;
    gesture.current = null;
    const dx = event.clientX - start.x;
    if (
      event.type === "pointerup" &&
      start.axis === "horizontal" &&
      Math.abs(dx) >= swipeThreshold
    ) {
      const direction = dx < 0 ? 1 : -1;
      setDeck((current) => selectCard(current, direction, true));
    }
    setHeld(false);
    event.currentTarget.style.removeProperty("--preview-drag");
  }

  return { deck, setDeck, held, setHovered, setFocused, hold, drag, release };
}

export function LoginTicketPreview() {
  const hintId = useId();
  const { deck, setDeck, held, setHovered, setFocused, hold, drag, release } =
    useLoginPreviewDeck();
  return (
    <section
      aria-label="ตัวอย่างรายงานปัญหาในวิทยาเขต · ข้อมูลจำลอง"
      aria-describedby={hintId}
      className="campus-panel grid min-w-0 overflow-hidden"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setHovered(false);
      }}
      onFocusCapture={(event) => {
        setFocused(event.target.matches(":focus-visible"));
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        setDeck((current) => selectCard(current, direction, true));
      }}
    >
      <PreviewControls
        index={deck.index}
        move={(direction) => setDeck((current) => selectCard(current, direction, true))}
      />

      <div
        className="campus-preview-deck grid min-w-0 touch-pan-y cursor-grab overflow-hidden select-none active:cursor-grabbing"
        data-direction={deck.direction}
        data-held={held || undefined}
        onPointerDown={hold}
        onPointerMove={drag}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        {loginPreviewMocks.map((example, index) => {
          const active = index === deck.index;
          return (
            <PreviewCard
              key={example.id}
              example={example}
              index={index}
              active={active}
              outgoing={deck.outgoing === index}
              onFadeComplete={() =>
                setDeck((current) =>
                  current.outgoing === index ? { ...current, outgoing: null } : current,
                )
              }
            />
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-4 py-1.5">
        <div className="flex items-center" role="group" aria-label="เลือกตัวอย่างรายงาน">
          {loginPreviewMocks.map((example, index) => (
            <Button
              key={example.id}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`แสดงตัวอย่างที่ ${index + 1}`}
              aria-current={deck.index === index ? "true" : undefined}
              className="campus-preview-dot hover:bg-transparent"
              onClick={() => setDeck((current) => selectCard(current, index - current.index, true))}
            >
              <span aria-hidden="true" className="rounded-full" />
            </Button>
          ))}
        </div>
        <p id={hintId} className="text-xs text-muted-foreground">
          ลากซ้าย-ขวาหรือใช้ปุ่มเพื่อดูตัวอย่างอื่น
          <span className="sr-only"> ใช้แป้นลูกศรซ้ายหรือขวาเพื่อเปลี่ยนตัวอย่าง</span>
        </p>
      </div>
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {deck.announcement}
      </p>
    </section>
  );
}

function PreviewCard({
  example,
  index,
  active,
  outgoing,
  onFadeComplete,
}: {
  example: (typeof loginPreviewMocks)[number];
  index: number;
  active: boolean;
  outgoing: boolean;
  onFadeComplete: () => void;
}) {
  return (
    <article
      data-active={active || undefined}
      data-outgoing={outgoing || undefined}
      aria-hidden={!active || undefined}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === "opacity")
          onFadeComplete();
      }}
      className="campus-preview-card grid min-w-0 bg-card text-foreground sm:grid-cols-[13rem_minmax(0,1fr)]"
    >
      <div className="relative aspect-[16/10] border-b border-border bg-muted sm:aspect-auto sm:min-h-40 sm:border-r sm:border-b-0">
        <Image
          src={example.image}
          fill
          unoptimized
          draggable={false}
          alt={example.alt}
          sizes="(min-width: 640px) 208px, 100vw"
          loading={index === 0 ? "eager" : "lazy"}
          className="object-cover"
        />
      </div>
      <div className="flex min-w-0 flex-col justify-between gap-2.5 p-4">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="outline"
              data-tone={example.categoryTone}
              className="max-w-full whitespace-normal"
            >
              {example.category}
            </Badge>
          </div>
          <p className="text-sm leading-snug font-semibold text-foreground sm:text-base">
            {example.title}
          </p>
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {example.description}
          </p>
        </div>
        <p className="flex items-start gap-1.5 border-t border-border/70 pt-2 text-xs font-medium text-muted-foreground">
          <MapPin size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
          <span>{example.location}</span>
        </p>
      </div>
    </article>
  );
}

function PreviewControls({ index, move }: { index: number; move: (direction: Direction) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
      <div className="flex items-center gap-2">
        <h2 className="text-xs font-semibold text-foreground">ตัวอย่างรายงานในวิทยาเขต</h2>
        <span className="text-xs text-muted-foreground">· ข้อมูลจำลอง</span>
      </div>
      <div className="flex items-center gap-1">
        <span className="mr-1 font-mono text-xs text-muted-foreground tabular-nums">
          {index + 1} / {cardCount}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="ตัวอย่างก่อนหน้า"
          onClick={() => move(-1)}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="ตัวอย่างถัดไป"
          onClick={() => move(1)}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
