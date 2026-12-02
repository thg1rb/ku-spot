// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ImageUploader } from "@/features/reports/components/ImageUploader";
import type { ReportImage } from "@/types/domain";

afterEach(cleanup);

const png = new File(["png"], "photo.png", { type: "image/png" });
const jpeg = new File(["jpg"], "photo.jpg", { type: "image/jpeg" });
const image = {
  id: "one",
  url: "/one",
  fileName: "one.png",
  alt: "one",
  mimeType: "image/png",
  sizeBytes: 3,
} satisfies ReportImage;
const result = {
  imageId: "new",
  previewUrl: "/new",
  fileName: png.name,
  mimeType: "image/png",
  sizeBytes: png.size,
  expiresAt: "2026-12-03T00:00:00Z",
} as const;

function setup(images: ReportImage[] = [], disabled = false) {
  const upload = vi.fn().mockResolvedValue(result);
  const onChange = vi.fn();
  const onBusyChange = vi.fn();
  const view = render(<ImageUploader {...{ images, disabled, upload, onChange, onBusyChange }} />);
  const zone = view.container.querySelector('[data-slot="image-dropzone"]')!;
  const drop = (files: File[]) =>
    fireEvent.drop(zone, { dataTransfer: { files, types: ["Files"] } });
  return { ...view, zone, drop, upload, onChange, onBusyChange };
}

it("keeps the highlight across child boundaries and uploads a multi-image drop in order", async () => {
  const { zone, drop, upload, onChange, onBusyChange } = setup([image]);
  upload.mockResolvedValueOnce(result).mockResolvedValueOnce({
    ...result,
    imageId: "jpg",
    fileName: jpeg.name,
    mimeType: "image/jpeg",
  });
  const types = { dataTransfer: { types: ["Files"] } };
  fireEvent.dragEnter(zone, types);
  expect(zone.getAttribute("data-dragging")).toBe("true");
  const button = screen.getByRole("button", { name: "เลือกรูปภาพ" });
  fireEvent.dragEnter(button, types);
  fireEvent.dragLeave(zone, types);
  expect(zone.getAttribute("data-dragging")).toBe("true");
  expect(drop([png, jpeg])).toBe(false);
  expect(zone.getAttribute("data-dragging")).toBe("false");
  await waitFor(() =>
    expect(onChange.mock.lastCall?.[0].map((item: ReportImage) => item.id)).toEqual([
      "one",
      "new",
      "jpg",
    ]),
  );
  expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
});

it("uploads PNG and JPEG drops when the source omits the MIME type", async () => {
  const { drop, upload, onChange } = setup();
  const files = ["photo.PNG", "photo.jpg", "photo.JPEG"].map(
    (name) => new File(["image"], name, { type: "" }),
  );
  drop(files);
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(upload.mock.calls.map(([file]) => file)).toEqual(files);
});

it.each([
  [new File(["gif"], "image.gif", { type: "image/gif" }), "รองรับเฉพาะไฟล์ .png, .jpg และ .jpeg"],
  [new File(["gif"], "image.gif", { type: "" }), "รองรับเฉพาะไฟล์ .png, .jpg และ .jpeg"],
  [new File(["gif"], "fake.png", { type: "image/gif" }), "รองรับเฉพาะไฟล์ .png, .jpg และ .jpeg"],
  [
    new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.png", { type: "image/png" }),
    "รูปภาพต้องมีขนาดไม่เกิน 10 MB ต่อไฟล์",
  ],
])("rejects an entire drop containing an invalid file", (file, error) => {
  const { drop, upload, onChange } = setup();
  drop([png, file]);
  expect(screen.getByText(error).getAttribute("aria-live")).toBe("polite");
  expect(upload).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

it("rejects over-limit drops and ignores drops in full, disabled or non-file states", () => {
  const { drop, upload, rerender, onChange, zone } = setup(
    Array(4)
      .fill(image)
      .map((item, index) => ({ ...item, id: String(index) })),
  );
  drop([png, jpeg]);
  expect(screen.getByText("แนบรูปภาพได้สูงสุด 5 ภาพ (เพิ่มได้อีก 1 ภาพ)")).toBeTruthy();
  rerender(
    <ImageUploader
      images={Array.from({ length: 5 }, (_, i) => ({ ...image, id: String(i) }))}
      {...{ upload, onChange }}
    />,
  );
  drop([png]);
  expect(screen.getByText("แนบรูปภาพครบสูงสุด 5 ภาพแล้ว")).toBeTruthy();
  rerender(<ImageUploader images={[]} disabled {...{ upload, onChange }} />);
  drop([png]);
  fireEvent.dragEnter(zone, { dataTransfer: { types: ["text/plain"] } });
  expect(zone.getAttribute("data-dragging")).toBe("false");
  drop([]);
  expect(upload).not.toHaveBeenCalled();
});

it("blocks concurrent intake, reports partial failure and aborts a later upload on unmount", async () => {
  const { drop, upload, onChange, unmount } = setup();
  const pending = Promise.withResolvers<typeof result>();
  upload.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error());
  drop([png, jpeg]);
  drop([png]);
  expect(upload).toHaveBeenCalledTimes(2);
  pending.resolve(result);
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  expect(
    screen
      .getAllByRole("status")
      .some((status) => status.getAttribute("data-slot") === "field-error"),
  ).toBe(true);
  upload.mockReturnValueOnce(new Promise(() => {}));
  drop([png]);
  const signal: AbortSignal = upload.mock.lastCall?.[1];
  unmount();
  expect(signal.aborted).toBe(true);
});
