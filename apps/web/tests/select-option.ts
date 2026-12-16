import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";

export async function selectOption(trigger: HTMLElement, label: string) {
  const needsScrollStub = !HTMLElement.prototype.scrollIntoView;
  if (needsScrollStub) HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: label }));
  } finally {
    if (needsScrollStub) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
}
