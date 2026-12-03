// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThreadComposer } from "@/features/tickets/components/ThreadComposer";
import { threadImageContentError, threadImageError } from "@/lib/domain/validation";

const pngSignature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function stubImageDecoder() {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1;
      naturalHeight = 1;
      decode = vi.fn(async () => undefined);
    },
  );
}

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

it.each([
  ["", "image/png"],
  ["blob", "image/jpeg"],
  ["image", "image/png"],
])("accepts an extensionless %j file with MIME type %s", (name, type) => {
  expect(threadImageError(new File(["image"], name, { type }))).toBeUndefined();
});

it.each([
  ["blob", "image/gif"],
  ["blob", "image/webp"],
  ["", ""],
  ["anim.gif", "image/png"],
  ["photo.png", "image/jpeg"],
])("rejects a %j file with MIME type %j", (name, type) => {
  expect(threadImageError(new File(["image"], name, { type }))).toMatch(/jpeg/);
});

it("checks the PNG signature on an extensionless PNG", async () => {
  stubImageDecoder();
  const png = new File([pngSignature], "blob", { type: "image/png" });
  const jpeg = new File([Uint8Array.of(255, 216, 255)], "blob", { type: "image/png" });
  expect(await threadImageContentError(png, "blob:test")).toBeUndefined();
  expect(await threadImageContentError(jpeg, "blob:test")).toBe("ไฟล์รูปภาพไม่ถูกต้อง");
});

it("pastes an extensionless PNG with a valid multipart filename", async () => {
  stubImageDecoder();
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:pasted",
      revokeObjectURL: vi.fn(),
    }),
  );
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    const file = (options.body as FormData).get("file") as File;
    expect(file.name).toBe("pasted-image.png");
    expect(file.type).toBe("image/png");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(pngSignature);
    return Response.json({ imageId: "pasted" }, { status: 201 });
  });
  vi.stubGlobal("fetch", fetch);
  render(<ThreadComposer ticketId="ticket" onSend={vi.fn()} />);

  fireEvent.paste(screen.getByLabelText("ข้อความตอบกลับ"), {
    clipboardData: {
      files: [new File([pngSignature], "blob", { type: "image/png" })],
      getData: () => "",
    },
  });
  expect(screen.getByAltText("pasted-image.png")).toBeTruthy();
  expect(screen.getByRole("button", { name: "นำ pasted-image.png ออก" })).toBeTruthy();
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "ส่ง" });
  await waitFor(() => expect(submit.disabled).toBe(false));
  expect(fetch).toHaveBeenCalledOnce();
});

it("stages at most five files, removes previews, and sends image-only and mixed messages", async () => {
  stubImageDecoder();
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
    (_, index) => new File([pngSignature], `${index}.png`, { type: "image/png" }),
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
