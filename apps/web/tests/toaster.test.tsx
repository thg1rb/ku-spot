// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";

afterEach(() => {
  cleanup();
  toast.dismiss();
});

it("renders light mode and semantic toast icons without a theme provider", async () => {
  const { container } = render(<Toaster />);
  let loading: ReturnType<typeof toast.loading>;
  act(() => {
    toast.success("บันทึกแล้ว");
    toast.error("บันทึกไม่สำเร็จ");
    toast.warning("ตรวจสอบข้อมูล");
    toast.info("ข้อมูลเพิ่มเติม");
    loading = toast.loading("กำลังบันทึก…");
  });
  const toaster = await waitFor(() => {
    const element = container.querySelector<HTMLElement>("[data-sonner-toaster]");
    expect(element).toBeTruthy();
    return element!;
  });
  expect(toaster.dataset.sonnerTheme).toBe("light");
  expect(toaster.dataset.xPosition).toBe("right");
  expect(toaster.style.getPropertyValue("--offset-top")).toBe("76px");
  for (const [title, type] of [
    ["บันทึกแล้ว", "success"],
    ["บันทึกไม่สำเร็จ", "error"],
    ["ตรวจสอบข้อมูล", "warning"],
    ["ข้อมูลเพิ่มเติม", "info"],
    ["กำลังบันทึก…", "loading"],
  ]) {
    const card = (await screen.findByText(title)).closest<HTMLElement>("[data-sonner-toast]");
    expect(card?.dataset.type).toBe(type);
    expect(card?.classList.contains("campus-toast")).toBe(true);
    expect(card?.querySelector(".campus-toast-icon svg")).toBeTruthy();
  }
  expect(toaster.querySelector('button[aria-label="ปิดการแจ้งเตือน"]')).toBeTruthy();
  act(() => {
    toast.dismiss(loading);
  });
  await waitFor(() => expect(screen.queryByText("กำลังบันทึก…")).toBeNull());
});
