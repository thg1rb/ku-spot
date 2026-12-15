import type { Campus } from "@/types/domain";

export const bangkhen: Campus = {
  id: "bkn",
  code: "BKN",
  nameTh: "วิทยาเขตบางเขน",
  nameEn: "Bangkhen",
  centerLat: 13.85,
  centerLng: 100.56,
  minLat: 13.839,
  maxLat: 13.858,
  minLng: 100.557,
  maxLng: 100.58,
  defaultZoom: 16,
  isActive: true,
};

export const sriracha: Campus = {
  ...bangkhen,
  id: "src",
  code: "SRC",
  nameTh: "วิทยาเขตศรีราชา",
  nameEn: "Sriracha",
  centerLat: 13.12,
  centerLng: 100.92,
  minLat: 13.11,
  maxLat: 13.13,
  minLng: 100.91,
  maxLng: 100.93,
};
