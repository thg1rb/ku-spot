// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AdminCampusesScreen from "@/features/admin/screens/AdminCampusesScreen";
import { bangkhen, sriracha } from "./campus-fixtures";
import { selectOption } from "./select-option";

const map = vi.hoisted(() => vi.fn(() => null));
vi.mock("@/features/map", () => ({ CampusMap: map }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("filters the campus table, validates and previews edits, creates campuses, and confirms disabling", async () => {
  let records = [bangkhen, { ...sriracha, isActive: false }];
  const writes = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit) => {
      const base = "/api/v1/admin/campuses";
      if (options.method === "POST" || options.method === "PATCH") {
        const patch = JSON.parse(String(options.body));
        writes(options.method, patch);
        const id = options.method === "POST" ? "new" : path.slice(base.length + 1);
        const item = {
          ...records.find((record) => record.id === id),
          id,
          isActive: true,
          ...patch,
        };
        records = [...records.filter((record) => record.id !== id), item];
        return Response.json(item);
      }
      expect(path).toBe(base + "?page=1&pageSize=100");
      return Response.json({ items: records, pagination: { totalPages: 1 } });
    }),
  );
  render(<AdminCampusesScreen />);
  const table = within(await screen.findByRole("table", { name: "วิทยาเขต" }));
  const search = screen.getByRole("searchbox", { name: "ค้นหาวิทยาเขต" });
  for (const text of ["src", sriracha.nameEn, sriracha.nameTh]) {
    fireEvent.change(search, { target: { value: text } });
    expect(table.queryByText(bangkhen.nameTh)).toBeNull();
    expect(table.getByText(sriracha.nameTh)).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button", { name: "ล้างตัวกรอง" }));
  await selectOption(screen.getByRole("combobox", { name: "สถานะการใช้งาน" }), "ปิดใช้งาน");
  expect(table.queryByText(bangkhen.nameTh)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ล้างตัวกรอง" }));
  fireEvent.click(table.getByRole("button", { name: `แก้ไข ${bangkhen.nameTh}` }));
  const editor = within(screen.getByRole("dialog"));
  const zoom = editor.getByRole("textbox", { name: "ระดับซูมเริ่มต้น" });
  fireEvent.change(zoom, { target: { value: "23" } });
  fireEvent.click(editor.getByRole("button", { name: "บันทึกวิทยาเขต" }));
  expect(editor.getByText("กรอกจำนวนเต็มระหว่าง 1 ถึง 22")).toBeTruthy();
  expect(writes).not.toHaveBeenCalled();
  fireEvent.change(zoom, { target: { value: "18" } });
  await editor.findByRole("region", { name: "ตัวอย่างแผนที่วิทยาเขต" });
  fireEvent.click(editor.getByRole("button", { name: "บันทึกวิทยาเขต" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(writes).toHaveBeenCalledWith("PATCH", expect.objectContaining({ defaultZoom: 18 }));

  const add = screen.getByRole<HTMLButtonElement>("button", { name: "เพิ่มวิทยาเขต" });
  await waitFor(() => expect(add.disabled).toBe(false));
  fireEvent.click(add);
  const dialog = within(screen.getByRole("dialog"));
  const values = { ...bangkhen, code: " NEW ", nameTh: "วิทยาเขตใหม่", nameEn: "New campus" };
  for (const input of dialog.getAllByRole<HTMLInputElement>("textbox")) {
    fireEvent.change(input, { target: { value: values[input.name as keyof typeof values] } });
  }
  fireEvent.click(dialog.getByRole("button", { name: "บันทึกวิทยาเขต" }));
  await screen.findByText("วิทยาเขตใหม่");
  expect(writes).toHaveBeenCalledWith("POST", expect.objectContaining({ code: "NEW" }));

  fireEvent.click(await screen.findByRole("button", { name: `ปิดใช้งาน ${bangkhen.nameTh}` }));
  expect(writes).toHaveBeenCalledTimes(2);
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "ยืนยันปิดใช้งาน" }),
  );
  await screen.findByRole("button", { name: `เปิดใช้งาน ${bangkhen.nameTh}` });
  expect(writes).toHaveBeenCalledWith("PATCH", { isActive: false });
});
