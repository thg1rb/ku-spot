import type { Campus } from "@/types/domain";
import { inCampus } from "@/lib/domain/validation";
import type { Collection, Item } from "./MasterDataDialogs";

const nameLimits: Record<Collection, number> = {
  categories: 120,
  departments: 160,
  locations: 200,
};

export function validateCoordinates(
  lat: string,
  lng: string,
  coordinates: { lat: number; lng: number },
  campus?: Campus,
) {
  const hasCoordinates =
    lat.trim() !== "" &&
    lng.trim() !== "" &&
    Number.isFinite(coordinates.lat) &&
    Number.isFinite(coordinates.lng);
  const point = hasCoordinates && inCampus(coordinates, campus) ? coordinates : undefined;

  return { point, hasCoordinates };
}

export function itemValidationError({
  name,
  trimmedName,
  trimmedDetails,
  noun,
  collection,
  detailsLabel,
  point,
  hasCoordinates,
}: {
  name: string;
  trimmedName: string;
  trimmedDetails: string;
  noun: string;
  collection: Collection;
  detailsLabel: string;
  point?: { lat: number; lng: number };
  hasCoordinates: boolean;
}) {
  if (/\p{Cc}/u.test(name)) return "ชื่อห้ามมีอักขระควบคุม";
  if (!trimmedName) return `กรุณากรอกชื่อ${noun}`;
  if ([...trimmedName].length > nameLimits[collection]) {
    return `ชื่อ${noun}ต้องมีความยาวไม่เกิน ${nameLimits[collection]} ตัวอักษร`;
  }
  if (collection !== "locations") {
    if ([...trimmedDetails].length > 1000) {
      return `${detailsLabel}ต้องมีความยาวไม่เกิน 1,000 ตัวอักษร`;
    }
    if (trimmedDetails.includes("\0")) return `${detailsLabel}ห้ามมีอักขระ NUL`;
  }
  if (collection === "locations" && !point) {
    return hasCoordinates ? "กรุณาระบุพิกัดภายในวิทยาเขตบางเขน" : "กรุณาระบุละติจูดและลองจิจูดเป็นตัวเลข";
  }
}

export function editorDetails(item?: Item) {
  if (item && "description" in item) return item.description;
  if (item && "responsibilityScope" in item) return item.responsibilityScope;
  return "";
}
