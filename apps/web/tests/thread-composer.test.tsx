// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThreadComposer } from "@/features/tickets/components/ThreadComposer";
import { threadImageError } from "@/lib/domain/validation";

vi.mock("@/lib/domain/validation", async (load) => ({
  ...(await load<typeof import("@/lib/domain/validation")>()),
  threadImageContentError: vi.fn(async () => undefined),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("validates the 5 MiB boundary and supported extensions", () => {
  expect(
    threadImageError({ name: "file.JPG", size: 5 * 1024 ** 2, type: "image/jpeg" }),
  ).toBeUndefined();
  expect(
    threadImageError({ name: "file.jpg", size: 5 * 1024 ** 2 + 1, type: "image/jpeg" }),
  ).toMatch(/5 MB/);
  expect(threadImageError({ name: "file.gif", size: 1, type: "image/gif" })).toMatch(/jpeg/);
});

it("stages at most five files, removes previews, and sends image-only and mixed messages", async () => {
  let index = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => `blob:test/${++index}`,
      revokeObjectURL: vi.fn(),
    }),
  );
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const file = (options.body as FormData).get("file") as File;
    return Response.json({ imageId: file.name }, { status: 201 });
  });
  vi.stubGlobal("fetch", fetch);
  const onSend = vi.fn(async () => undefined);
  render(<ThreadComposer ticketId="ticket" onSend={onSend} />);
  const fileInput = screen.getByLabelText("เลือกรูปภาพ");
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "ส่ง" });
  const files = Array.from(
    { length: 6 },
    (_, index) => new File(["png"], `${index}.png`, { type: "image/png" }),
  );
  fireEvent.change(fileInput, { target: { files } });
  expect(await screen.findByText("แนบได้สูงสุด 5 รูปต่อข้อความ")).toBeTruthy();
  await waitFor(() => expect(submit.disabled).toBe(false));
  expect(fetch).toHaveBeenCalledTimes(5);
  fireEvent.click(screen.getByRole("button", { name: "นำ 0.png ออก" }));
  expect(screen.queryByAltText("0.png")).toBeNull();
  fireEvent.click(submit);
  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith({
      body: "",
      imageIds: ["1.png", "2.png", "3.png", "4.png"],
    }),
  );
  await waitFor(() => expect(screen.queryByRole("list", { name: "รูปภาพที่แนบ" })).toBeNull());

  fireEvent.change(fileInput, { target: { files: [files[0]] } });
  fireEvent.change(screen.getByLabelText("ข้อความตอบกลับ"), { target: { value: "Context" } });
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  await waitFor(() =>
    expect(onSend).toHaveBeenLastCalledWith({ body: "Context", imageIds: ["0.png"] }),
  );
});
