import type { Campus, Report, ReportImage, ReportLocation } from "../../types/domain";

export function sameDepartmentSelection(first: readonly string[], second: readonly string[]) {
  const ids = new Set(first);
  const otherIds = new Set(second);
  return ids.size === otherIds.size && [...ids].every((id) => otherIds.has(id));
}

export const campusBounds = { south: 13.839, north: 13.858, west: 100.557, east: 100.58 };

export function boundsForCampus(campus?: Campus) {
  return campus
    ? { south: campus.minLat, north: campus.maxLat, west: campus.minLng, east: campus.maxLng }
    : campusBounds;
}

export function inCampus(point: { lat: number; lng: number }, campus?: Campus) {
  const campusBounds = boundsForCampus(campus);
  return (
    point.lat >= campusBounds.south &&
    point.lat <= campusBounds.north &&
    point.lng >= campusBounds.west &&
    point.lng <= campusBounds.east
  );
}

export function validLocation(
  location: ReportLocation | null,
  campus?: Campus,
): location is ReportLocation {
  return !!location?.locationName.trim() && inCampus(location, campus);
}

export function inferImageMimeType(fileName: string): ReportImage["mimeType"] | null {
  if (/\.png$/i.test(fileName)) return "image/png";
  if (/\.jpe?g$/i.test(fileName)) return "image/jpeg";
  return null;
}

export function imageError(
  image: Pick<ReportImage, "fileName" | "sizeBytes"> & { mimeType: string | null },
) {
  const mime = inferImageMimeType(image.fileName);
  if (!mime || image.mimeType !== mime) return "รองรับเฉพาะไฟล์ .png, .jpg และ .jpeg";
  if (
    !Number.isFinite(image.sizeBytes) ||
    image.sizeBytes <= 0 ||
    image.sizeBytes > 10 * 1024 * 1024
  ) {
    return "รูปภาพต้องมีขนาดไม่เกิน 10 MB ต่อไฟล์";
  }
}

export type ReportFields = Pick<Report, "title" | "description" | "images" | "location">;

export function reportErrors(
  { title, description, images, location }: ReportFields,
  draft = false,
  campus?: Campus,
) {
  const trimmedTitle = title.trim();
  function titleError() {
    if ([...trimmedTitle].length > 200) return "หัวข้อรายงานต้องไม่เกิน 200 ตัวอักษร";
    if (!draft && !trimmedTitle) return "กรุณากรอกหัวข้อรายงาน";
    return undefined;
  }

  return {
    title: titleError(),
    description: !draft && !description.trim() ? "กรุณากรอกรายละเอียดปัญหา" : undefined,
    images:
      images.length > 5 || (!draft && images.length === 0)
        ? "กรุณาแนบรูปภาพ 1–5 ภาพ"
        : images.map(imageError).find(Boolean),
    location:
      !draft && !validLocation(location, campus)
        ? `กรุณาระบุสถานที่และปักหมุดภายใน${campus?.nameTh ?? "วิทยาเขตบางเขน"}`
        : undefined,
  };
}

export function usernameError(username: string) {
  if (!/^\w{3,30}$/.test(username)) return "ใช้ตัวอักษรอังกฤษ ตัวเลข หรือขีดล่าง 3–30 ตัว";
}

export const maxThreadImagesPerMessage = 5;
const maxThreadImageBytes = 5 * 1024 * 1024;

const fileExtension = /\.[^./\\]+$/;

function resolveThreadImageMimeType(
  file: Pick<File, "name" | "type">,
): ReportImage["mimeType"] | null {
  const name = file.name.trim();
  if (fileExtension.test(name)) {
    const mime = inferImageMimeType(name);
    return !file.type || file.type === mime ? mime : null;
  }
  return file.type === "image/png" || file.type === "image/jpeg" ? file.type : null;
}

export function normalizeThreadImageFile(file: File): File {
  const name = file.name.trim();
  const mime = resolveThreadImageMimeType(file);
  if (!mime) return file;

  const baseName = !name || name === "blob" ? "pasted-image" : name;
  const filename = fileExtension.test(name)
    ? name
    : `${baseName}.${(function imageExtension() {
        if (mime === "image/png") return "png";
        return "jpg";
      })()}`;
  if (filename === file.name) return file;
  return new File([file], filename, { type: mime, lastModified: file.lastModified });
}

export function threadImageError(file: Pick<File, "name" | "size" | "type">) {
  if (!resolveThreadImageMimeType(file)) return "รองรับเฉพาะไฟล์ .png, .jpg และ .jpeg";
  if (file.size <= 0 || file.size > maxThreadImageBytes) return "รูปภาพต้องมีขนาดไม่เกิน 5 MB ต่อไฟล์";
}

export async function threadImageContentError(file: File, url: string) {
  const mime = resolveThreadImageMimeType(file);
  if (!mime) return "ไฟล์รูปภาพไม่ถูกต้อง";
  const signature = mime === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  try {
    const bytes = new Uint8Array(await file.slice(0, signature.length).arrayBuffer());
    if (!signature.every((byte, index) => byte === bytes[index])) return "ไฟล์รูปภาพไม่ถูกต้อง";
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width > 10000 || height > 10000 || width * height > 40000000)
      return "ความละเอียดของรูปภาพเกินขนาดที่รองรับ";
  } catch {
    return "ไม่สามารถอ่านไฟล์รูปภาพได้";
  }
}
