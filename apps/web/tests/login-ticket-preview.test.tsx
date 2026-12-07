// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LoginTicketPreview } from "@/features/auth/components/LoginTicketPreview";
import { loginPreviewMocks } from "@/features/auth/data/loginPreviewMocks";

function renderPreview(reducedMotion = false) {
  vi.stubGlobal("matchMedia", () => ({
    matches: reducedMotion,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const { container } = render(<LoginTicketPreview />);
  return {
    region: screen.getByRole("region"),
    announcement: container.querySelector("[aria-live=polite]"),
    deck: container.querySelector<HTMLElement>(".campus-preview-deck")!,
  };
}

function expectActive(index: number) {
  const card = screen.getByRole("article");
  const example = loginPreviewMocks[index];
  expect(within(card).getByText(example.title)).toBeTruthy();
  expect(within(card).getByText(example.category).dataset.tone).toBe(example.categoryTone);
  return card;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("selects slides with controls and the keyboard, announces changes, and clears faded cards", () => {
  const { region, announcement } = renderPreview();
  const first = expectActive(0);
  expect(announcement?.textContent).toBe("");

  fireEvent.click(screen.getByRole("button", { name: "ตัวอย่างถัดไป" }));
  expectActive(1);
  expect(first.dataset.outgoing).toBe("true");
  expect(first.getAttribute("aria-hidden")).toBe("true");
  expect(announcement?.textContent).toContain(loginPreviewMocks[1].title);

  const fade = new Event("transitionend", { bubbles: true });
  Object.defineProperty(fade, "propertyName", { value: "opacity" });
  fireEvent(first, fade);
  expect(first.dataset.outgoing).toBeUndefined();

  fireEvent.keyDown(region, { key: "ArrowLeft" });
  expectActive(0);
  fireEvent.click(screen.getByRole("button", { name: "ตัวอย่างก่อนหน้า" }));
  expectActive(loginPreviewMocks.length - 1);
  const firstDot = screen.getByRole("button", { name: "แสดงตัวอย่างที่ 1" });
  fireEvent.click(firstDot);
  fireEvent.click(firstDot);
  expect(firstDot.getAttribute("aria-current")).toBe("true");
  expectActive(0);
});

it("advances on a timer and leaves the announcement empty for automatic changes", () => {
  vi.useFakeTimers();
  const { announcement } = renderPreview();
  expectActive(0);
  act(() => vi.advanceTimersByTime(4_500));
  expectActive(1);
  expect(announcement?.textContent).toBe("");
});

it("holds auto-advance while swiping and ignores vertical or cancelled gestures", () => {
  vi.useFakeTimers();
  const { deck } = renderPreview();
  const capture = vi.fn();
  deck.setPointerCapture = capture;
  const touch = { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 100, clientY: 20 };
  fireEvent.pointerDown(deck, touch);
  expect(capture).toHaveBeenCalledWith(1);
  expect(deck.dataset.held).toBe("true");
  act(() => vi.advanceTimersByTime(4_500));
  expectActive(0);
  fireEvent.pointerMove(deck, { ...touch, clientX: 20 });
  expect(deck.style.getPropertyValue("--preview-drag")).not.toBe("");
  fireEvent.pointerUp(deck, { ...touch, clientX: 20 });
  expectActive(1);
  expect(deck.dataset.held).toBeUndefined();
  expect(deck.style.getPropertyValue("--preview-drag")).toBe("");

  fireEvent.pointerDown(deck, touch);
  fireEvent.pointerMove(deck, { ...touch, clientY: 100 });
  fireEvent.pointerUp(deck, { ...touch, clientY: 100 });
  fireEvent.pointerDown(deck, touch);
  fireEvent.pointerMove(deck, { ...touch, clientX: 20 });
  fireEvent.pointerCancel(deck, { ...touch, clientX: 20 });
  expectActive(1);
});

it("keeps manual navigation available with reduced motion", () => {
  vi.useFakeTimers();
  const { region } = renderPreview(true);
  act(() => vi.advanceTimersByTime(9_000));
  expectActive(0);
  fireEvent.keyDown(region, { key: "ArrowRight" });
  expectActive(1);
});
