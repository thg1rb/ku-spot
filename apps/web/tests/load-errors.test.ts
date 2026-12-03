import { expect, it } from "vitest";
import { ApiError } from "@/lib/api/client";
import { loadErrorMessage } from "@/lib/api/errors";

it.each([
  [500, "INTERNAL_ERROR", "ระบบไม่พร้อมใช้งานชั่วคราว"],
  [502, "HTTP_ERROR", "ระบบไม่พร้อมใช้งานชั่วคราว"],
  [503, "SERVICE_UNAVAILABLE", "ระบบไม่พร้อมใช้งานชั่วคราว"],
  [503, "HTTP_ERROR", "ระบบไม่พร้อมใช้งานชั่วคราว"],
  [504, "HTTP_ERROR", "ระบบไม่พร้อมใช้งานชั่วคราว"],
  [401, "UNAUTHENTICATED", "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"],
  [403, "FORBIDDEN", "คุณไม่มีสิทธิ์เข้าถึงรายละเอียดเรื่อง"],
  [403, "ADMIN_NON_OPERATIONAL", "คุณไม่มีสิทธิ์เข้าถึงรายละเอียดเรื่อง"],
  [403, "SEPARATION_OF_DUTIES_VIOLATION", "คุณไม่มีสิทธิ์เข้าถึงรายละเอียดเรื่อง"],
])("formats %s %s as a Ticket load error", (status, code, text) => {
  const error = new ApiError(status, {
    code,
    message: "raw message",
    details: {},
    requestId: null,
  });
  const message = loadErrorMessage(error, "ticket");
  expect(message).toContain(text);
  expect(message).not.toMatch(/รายงาน|raw message/);
});

it("names the resource when the network fails or the error is unknown", () => {
  expect(loadErrorMessage(new TypeError("Failed to fetch"), "ticket")).toBe(
    "ไม่สามารถโหลดรายละเอียดเรื่องได้ กรุณาลองอีกครั้ง",
  );
  expect(loadErrorMessage(null, "report")).toBe("ไม่สามารถโหลดรายงานได้ กรุณาลองอีกครั้ง");
});
