// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Choice } from "@/components/shared/Controls";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

afterEach(cleanup);

const options = [
  { value: "building", label: "อาคารศูนย์เรียนรวม 3 (ศร.3)" },
  { value: "engineering", label: "วิศวกรรม Engineering" },
  { value: "gate", label: "Campus Gate" },
];

it("filters bilingual labels and selects a sole match before restoring focus", async () => {
  const onChange = vi.fn();
  render(
    <Choice
      label="สถานที่"
      value=""
      options={options}
      onChange={onChange}
      searchable
      error="เลือกสถานที่"
    />,
  );
  const trigger = screen.getByRole("button", { name: "สถานที่" });
  expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(trigger.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(trigger.getAttribute("aria-describedby")!)?.textContent).toBe(
    "เลือกสถานที่",
  );
  fireEvent.click(trigger);
  const input = screen.getByRole("combobox", { name: "ค้นหาตัวเลือก…" });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("combobox")).toEqual([input]);
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: " ศร.3 " } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("option").textContent).toContain("ศร.3");
  fireEvent.change(input, { target: { value: "  ENGINEERING " } });
  expect(screen.getByRole("option").textContent).toBe("วิศวกรรม Engineering");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("engineering");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(trigger);
  expect(screen.getByRole<HTMLInputElement>("combobox", { name: "ค้นหาตัวเลือก…" }).value).toBe("");
});

it("tracks the active option, shows an empty result and closes on Escape", async () => {
  const onChange = vi.fn();
  render(<Choice label="สถานที่" value="" options={options} onChange={onChange} searchable />);
  const trigger = screen.getByRole("button", { name: "สถานที่" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const search = screen.getByRole("combobox", { name: "ค้นหาตัวเลือก…" });
  const key = (value: string) => fireEvent.keyDown(search, { key: value });
  const active = () =>
    document.getElementById(search.getAttribute("aria-activedescendant") ?? "")?.textContent;
  expect(active()).toBe(options[0].label);
  key("ArrowDown");
  expect(active()).toBe(options[1].label);
  key("End");
  expect(active()).toBe(options[2].label);
  key("ArrowUp");
  expect(active()).toBe(options[1].label);
  key("Home");
  expect(active()).toBe(options[0].label);
  fireEvent.change(search, { target: { value: "???" } });
  expect(screen.getByRole("status").textContent).toBe("ไม่พบตัวเลือกที่ตรงกับคำค้น");
  key("Escape");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("uses the threshold or explicit override and keeps modal options in the dialog", () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ value: String(i), label: `Option ${i}` }));
  render(
    <>
      <Choice label="เล็ก" value="" options={options} onChange={vi.fn()} />
      <Choice label="ปิดการค้นหา" value="" options={many} onChange={vi.fn()} searchable={false} />
      <Dialog open>
        <DialogContent>
          <DialogTitle>แก้ไขสิทธิ์</DialogTitle>
          <Choice label="ใหญ่" value="" options={many} onChange={vi.fn()} />
        </DialogContent>
      </Dialog>
    </>,
  );
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "ใหญ่" }));
  expect(within(dialog).getAllByRole("option")).toHaveLength(8);
  expect(screen.getByLabelText("เล็ก").getAttribute("data-slot")).toBe("select-trigger");
  expect(screen.getByLabelText("ปิดการค้นหา").getAttribute("data-slot")).toBe("select-trigger");
});
