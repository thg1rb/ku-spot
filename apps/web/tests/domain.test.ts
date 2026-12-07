import { expect, it } from "vitest";
import { publicActivityTypes } from "@/types/domain";
import { feedbackDimensions, feedbackKeys, normalizeFeedback } from "@/lib/domain/analytics";
import { isActiveTicket, isExclusiveAdmin } from "@/lib/domain/permissions";
import {
  campusBounds,
  imageError,
  inCampus,
  isSeverity,
  reportErrors,
  sameDepartmentSelection,
  usernameError,
  validLocation,
} from "@/lib/domain/validation";

it("recognizes active tickets and the exclusive administrator role", () => {
  for (const status of ["CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION"]) {
    expect(isActiveTicket(status)).toBe(true);
  }
  expect(isActiveTicket("RESOLVED")).toBe(false);
  expect(isActiveTicket(null)).toBe(false);
  expect(isExclusiveAdmin({ roles: ["ADMINISTRATOR"] })).toBe(true);
  expect(isExclusiveAdmin({ roles: ["REVIEWER"] })).toBe(false);
  expect(isExclusiveAdmin(null)).toBe(false);
});

it("recognizes severities and compares department selections by membership", () => {
  for (const severity of ["CRITICAL", "HIGH", "MEDIUM", "LOW"]) {
    expect(isSeverity(severity)).toBe(true);
  }
  expect(isSeverity("unknown")).toBe(false);
  expect(sameDepartmentSelection(["a", "b"], ["b", "a"])).toBe(true);
  expect(sameDepartmentSelection(["a"], ["b"])).toBe(false);
});

const campusPoint = { lat: campusBounds.south, lng: campusBounds.west };
const location = { ...campusPoint, locationId: null, locationName: "Campus Gate" };
const image = {
  id: "image",
  url: "/evidence.png",
  alt: "Evidence",
  fileName: "evidence.PNG",
  mimeType: "image/png" as const,
  sizeBytes: 10 * 1024 * 1024,
};

it("validates campus coordinates and requires a location name", () => {
  expect(inCampus(campusPoint)).toBe(true);
  expect(inCampus({ ...campusPoint, lng: campusBounds.west - 0.001 })).toBe(false);
  expect(validLocation(location)).toBe(true);
  expect(validLocation({ ...location, locationName: " " })).toBe(false);
  expect(validLocation(null)).toBe(false);
});

it("validates image format, MIME type, and size", () => {
  expect(imageError(image)).toBeUndefined();
  expect(imageError({ ...image, fileName: "photo.jpeg", mimeType: "image/jpeg" })).toBeUndefined();
  expect(imageError({ ...image, mimeType: "image/jpeg" })).toBeTruthy();
  expect(imageError({ ...image, sizeBytes: image.sizeBytes + 1 })).toBeTruthy();
  expect(imageError({ ...image, sizeBytes: 0 })).toBeTruthy();
});

it("allows incomplete drafts and requires valid submission fields", () => {
  const empty = { title: "", description: "", images: [], location: null };
  expect(Object.values(reportErrors(empty, true)).every((error) => !error)).toBe(true);
  expect(Object.values(reportErrors(empty)).every(Boolean)).toBe(true);
  const complete = { title: "Lamp", description: "Lamp is out", images: [image], location };
  expect(Object.values(reportErrors(complete)).every((error) => !error)).toBe(true);
  expect(reportErrors({ ...complete, title: "ก".repeat(201) }).title).toBeTruthy();
  expect(reportErrors({ ...complete, images: Array(6).fill(image) }).images).toBeTruthy();
});

it("validates username shape and exposes the four feedback dimensions", () => {
  expect(usernameError("abc_123")).toBeUndefined();
  for (const username of ["ab", "a".repeat(31), "bad name", "ชื่อผู้ใช้"]) {
    expect(usernameError(username)).toBeTruthy();
  }
  expect(feedbackKeys).toEqual(["speed", "quality", "communication", "overall"]);
  expect(feedbackKeys.every((key) => feedbackDimensions[key].length > 0)).toBe(true);
});

it("validates and normalizes verdict reasons and counts Unicode code points", () => {
  const ratings = {
    speed: "DISSATISFIED",
    quality: "SATISFIED",
    communication: "SATISFIED",
    overall: "SATISFIED",
  } as const;
  expect(normalizeFeedback(ratings)).toBeNull();
  expect(normalizeFeedback(ratings, { speed: ["OTHER"], quality: ["OTHER"] })).toBeNull();
  expect(
    normalizeFeedback(ratings, { speed: ["OTHER", "SLOW_START", "OTHER"] }, " \u0085 "),
  ).toEqual({
    ratings,
    reasons: { speed: ["SLOW_START", "OTHER"], quality: [], communication: [] },
    comment: null,
  });
  expect(normalizeFeedback(ratings, { speed: ["OTHER"] }, "🙂".repeat(2000))).not.toBeNull();
  expect(normalizeFeedback(ratings, { speed: ["OTHER"] }, "🙂".repeat(2001))).toBeNull();
  expect(normalizeFeedback(ratings, { speed: ["OTHER"] }, "comment\0")).toBeNull();
  const padding = "\u0085".repeat(10_000);
  expect(
    normalizeFeedback(ratings, { speed: ["OTHER"] }, `${padding}\uFEFFa${padding}b${padding}`),
  ).toBeNull();
  expect(
    normalizeFeedback(ratings, { speed: ["OTHER"] }, `${padding}\uFEFFa${padding}`)?.comment,
  ).toBe("\uFEFFa");
});

it("recognizes Department completion undo as a public activity type", () => {
  expect(publicActivityTypes).toContain("DEPARTMENT_COMPLETION_REVERTED");
});
